/* Constrói um site ESTÁTICO (sem backend) em `dist/` para GitHub Pages.

   O app VFP normalmente precisa do servidor local (`node server/server.js`,
   http://localhost:3130) e do banco do OpenCode nesta máquina. No GitHub
   Pages não há backend; publicamos o SHELL do app + `.nojekyll`, e o app.js
   tem modo "offline" (renderOffline) que mantém o site visível e aponta para
   a versão local. Não incluímos `data/`, segredos, `opencode.db`, `_Bak` etc.

   Saída `dist/`, como o projeto Motos02 (`out/` + `.nojekyll` + `404.html`). */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'public');
const OUT = path.join(ROOT, 'dist');

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
copyDir(SRC, OUT);

// SPA fallback + sem Jekyll (mesmo truque do Motos02)
const index = path.join(OUT, 'index.html');
if (fs.existsSync(index)) fs.copyFileSync(index, path.join(OUT, '404.html'));
fs.writeFileSync(path.join(OUT, '.nojekyll'), '');

console.log('dist/ pronto em', OUT);
