/* Servidor HTTP do VFP. */
const http = require('http');
const fs = require('fs');
const path = require('path');
const db = require('./db');
const api = require('./api');
const opencode = require('./opencode');

const ROOT = path.join(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');

/* CORS: permite que o site publicado no GitHub Pages (shell estático) fale com
   este backend local, MANTENDO o banco do OpenCode nesta máquina. Só reflete
   Origin na allowlist; sem Origin (curl/local) passa. Ações perigosas continuam
   só neste servidor local; nada é exposto para fora de 127.0.0.1 quando bound assim. */
const CORS_ALLOW = (process.env.VFP_CORS_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean)
  .concat(['https://linkportal.github.io', 'http://localhost:3130', 'http://127.0.0.1:3130', 'http://localhost:' + (process.env.PORT || 3130)]);
function originAllowed(origin) { return !!origin && CORS_ALLOW.some(o => origin === o || origin.endsWith('.github.io')); }
function applyCors(req, res) {
  const origin = req.headers.origin || '';
  if (originAllowed(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Max-Age', '600');
  }
}
const PORT = Number(process.env.PORT) || 3130;
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

let timer = null;

async function runSync() {
  try {
    const r = await opencode.sync();
    console.log('[VFP] sincronizado:', JSON.stringify(r));
  } catch (e) {
    console.error('[VFP] falha na sincronização:', e.message);
  }
}

async function schedule() {
  const seconds = Math.max(15, Number(await db.getConfig('syncInterval', 60)) || 60);
  if (timer) clearInterval(timer);
  timer = setInterval(runSync, seconds * 1000);
  console.log('[VFP] sincronização automática a cada ' + seconds + 's');
}

api.setSyncCallback(schedule);

function serveStatic(res, pathname) {
  let rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  if (!rel) rel = 'index.html';
  if (/^(data|server)(\/|\\)/.test(rel)) {
    res.writeHead(403); return res.end('Acesso negado');
  }
  const full = path.resolve(PUBLIC, rel);
  if (!full.startsWith(PUBLIC + path.sep)) {
    res.writeHead(403); return res.end('Acesso negado');
  }
  fs.readFile(full, (err, content) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Não encontrado');
    }
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(full).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache'
    });
    res.end(content);
  });
}

const server = http.createServer((req, res) => {
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); }
  catch (e) { res.writeHead(400); return res.end('URL inválida'); }
  if (pathname.startsWith('/api/')) {
    applyCors(req, res);
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    return api.handle(req, res, pathname);
  }
  return serveStatic(res, pathname);
});

async function start() {
  try { await require('./db').ensureSchema(); } catch (e) { console.error('[VFP] schema:', e.message); }
  await runSync();
  await schedule();
  server.listen(PORT, () => console.log('[VFP] disponível em http://localhost:' + PORT + ' (site público: https://linkportal.github.io/VFP/)'));
}
start();
