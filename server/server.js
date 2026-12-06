/* Servidor HTTP do VFP. */
const http = require('http');
const fs = require('fs');
const path = require('path');
const db = require('./db');
const api = require('./api');
const opencode = require('./opencode');

const ROOT = path.join(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');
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

function runSync() {
  try {
    const r = opencode.sync();
    console.log('[VFP] sincronizado:', JSON.stringify(r));
  } catch (e) {
    console.error('[VFP] falha na sincronização:', e.message);
  }
}

function schedule() {
  const seconds = Math.max(15, Number(db.getConfig('syncInterval', 60)) || 60);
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
  if (pathname.startsWith('/api/')) return api.handle(req, res, pathname);
  return serveStatic(res, pathname);
});

runSync();
schedule();
server.listen(PORT, () => console.log('[VFP] disponível em http://localhost:' + PORT));
