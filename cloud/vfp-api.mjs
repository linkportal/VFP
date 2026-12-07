/* Neon Functions backend for VFP (cloud-only shell on GitHub Pages).
   Adapter Node `server/api.js` (CJS, `handle(req,res,pathname)`) → web-standard `fetch`.

   Auth: rota `GET /api/bootstrap` é LEITURA pública (cloud); TODAS as mutações,
   Admin, OpenCode/MS, sync, fs e demais `/api/*` exigem `x-vfp-token` == env VFP_API_TOKEN.
   Sem token configurado para rotas protegidas, FAIL CLOSED.
   CORS: Origin allowlist `https://linkportal.github.io` (+ VFP_CORS_ORIGINS) + `Content-Type`,`X-Vfp-Token`.
   `/health` público.

   NÃO exponha secrets; `VFP_API_TOKEN` só no Neon env / arquivo local seguro. */
import { Readable } from 'node:stream';
import { Buffer } from 'node:buffer';
import api from '../server/api.js';

const ALLOWED_ORIGINS = (process.env.VFP_CORS_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean)
  .concat(['https://linkportal.github.io']);

function corsHeaders(request) {
  const origin = request.headers.get('origin') || '';
  let localOrigin = false;
  try {
    const u = new URL(origin);
    // teste/dev + rede local + LAN (NÃO usado pelo shell Pages; só permite CORS)
    localOrigin = (u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '0.0.0.0' ||
      u.hostname === '192.168.15.10' || u.hostname.startsWith('192.168.') || u.hostname.startsWith('10.') ||
      u.hostname.startsWith('172.')) && (u.protocol === 'http:' || u.protocol === 'https:');
  } catch (e) { /* noop */ }
  const ok = origin && (ALLOWED_ORIGINS.includes(origin) || origin.endsWith('.github.io') || localOrigin);
  const h = {
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Vfp-Token',
    'Access-Control-Max-Age': '600',
    'Vary': 'Origin'
  };
  if (ok) h['Access-Control-Allow-Origin'] = origin;
  return h;
}

function jsonResponse(status, obj, request, extra = {}) {
  const body = JSON.stringify(obj);
  return new Response(body, { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...corsHeaders(request), ...extra } });
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a || '')); const y = Buffer.from(String(b || ''));
  if (x.length !== y.length) return false;
  let d = 0; for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i]; return d === 0;
}

function authorized(request) {
  const required = process.env.VFP_API_TOKEN;
  if (!required) return { ok: false, status: 503, error: 'VFP_API_TOKEN não configurado no backend (fail closed).' };
  const sent = request.headers.get('x-vfp-token') || request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') || '';
  if (!safeEqual(sent, required)) return { ok: false, status: 401, error: 'Autorização inválida.' };
  return { ok: true };
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    let pathname = url.pathname;
    // remover prefixo /vfpapi ou /vfp-api se a plataforma preservar slug
    for (const p of ['/vfpapi', '/vfp-api']) { if (pathname.startsWith(p + '/')) { pathname = pathname.slice(p.length); break; } }

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(request) });
    if (pathname === '/health' || pathname === '/api/health') return jsonResponse(200, { ok: true }, request);

    if (!pathname.startsWith('/api/')) return jsonResponse(404, { error: 'Rota não encontrada.' }, request);

    // Leitura inicial pública somente; produção/admin/mutações exigem X-Vfp-Token.
    const isPublicRead = request.method === 'GET' && pathname === '/api/bootstrap';
    if (!isPublicRead) {
      const auth = authorized(request);
      if (!auth.ok) return jsonResponse(auth.status, { error: auth.error }, request);
    }

    const rawBody = request.method === 'GET' || request.method === 'HEAD' ? '' : await request.text();
    const reqStream = Readable.from(rawBody ? [rawBody] : []);
    reqStream.method = request.method;
    reqStream.url = request.url;
    reqStream.headers = Object.fromEntries(request.headers.entries());
    // Node api lê `headers.origin`, `x-*`, `content-type` minúsculos; Fetch já normaliza
    if (originFrom(request)) reqStream.headers.origin = originFrom(request);

    let statusCode = 200;
    const headersOut = {};
    let body = Buffer.alloc(0);
    const res = {
      writeHead(status, h) { statusCode = status; Object.assign(headersOut, h || {}); return res; },
      setHeader(k, v) { headersOut[k] = v; return res; },
      end(chunk) { if (chunk != null) body = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)); },
      get statusCode() { return statusCode; }
    };

    try { await api.handle(reqStream, res, pathname); }
    catch (e) { return jsonResponse(500, { error: e.message || 'erro interno' }, request); }

    // não enviar Content-Length (byte count local pode conflitar); Response recalcula
    const outHeaders = { ...corsHeaders(request), ...headersOut };
    delete outHeaders['Content-Length']; delete outHeaders['content-length'];
    return new Response(body, { status: statusCode, headers: outHeaders });
  }
};

function originFrom(request) { try { return request.headers.get('origin') || ''; } catch { return ''; } }
