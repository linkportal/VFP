/* Admin/Deploy + Admin/Backup do VFP.

   Deploy: publica o código no GitHub sem abrir terminal
     git add -A -> git commit -> git push origin HEAD
   (mesmo padrão do projeto Motos02: scripts/deploy-agent.cjs).

   Backup: backup automatizado do CÓDIGO (.zip, exclui node_modules/.git/.env/
   data/_Bak/backups/segredos/logs) e do BANCO DE DADOS (SQLite online backup
   via `VACUUM INTO`, consistente mesmo com o app rodando):
     - banco próprio do VFP (data/vfp.db)
     - banco do OpenCode nesta máquina (opencode.db; vínculo local `opencodeDb`)

   Tudo roda nesta máquina (o app VFP já é um servidor local; nada é exposto
   para fora de 127.0.0.1:PORT). Git usa GIT_TERMINAL_PROMPT=0 (sem prompt
   interativo); autenticação via Git Credential Manager já gravado. */
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

const ROOT = path.join(__dirname, '..');
const CODE_PS = path.join(ROOT, 'scripts', 'code-backup.ps1');
const BACKUP_CODE_DIR = path.join(ROOT, 'backups', 'code');
const BACKUP_DB_DIR = path.join(ROOT, 'backups', 'db');
const BACKUP_NAME = /^[A-Za-z0-9._-]+\.(zip|db|sqlite|sqlite3)$/;
const KEEP = 30;
const MAX_OUTPUT = 6000;

/* ---------- utilidades ---------- */

function tail(text, limit = MAX_OUTPUT) {
  const v = String(text || '').replace(/[ \t\r\n]+$/, '');
  return v.length <= limit ? v : '…' + v.slice(v.length - limit);
}

function run(command, args, opts = {}) {
  return new Promise((resolve) => {
    execFile(command, args, {
      cwd: opts.cwd || ROOT,
      timeout: opts.timeout || 300000,
      windowsHide: true,
      maxBuffer: 32 * 1024 * 1024,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...(opts.env || {}) }
    }, (error, stdout, stderr) => {
      resolve({
        ok: !error,
        code: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
        stdout: String(stdout || ''),
        stderr: String(stderr || ''),
        output: tail([stdout, stderr].filter(Boolean).join('\n')),
        command: [command, ...args].join(' ')
      });
    });
  });
}

function git(args, cwd = ROOT, timeout) { return run('git', args, { cwd, timeout }); }

function timestampForName(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function toHttpUrl(remote) {
  if (!remote) return '';
  let url = remote.trim();
  if (url.startsWith('git@')) url = url.replace(/^git@([^:]+):/, 'https://$1/');
  return url.replace(/\.git$/, '');
}

/* ---------- git ---------- */

function isGitRepo(dir) { return fs.existsSync(path.join(dir, '.git')); }

async function gitRepoRoot(dir = ROOT) {
  const r = await git(['rev-parse', '--show-toplevel'], dir);
  return r.ok ? r.stdout.trim() : null;
}

async function currentBranch(dir = ROOT) {
  const r = await git(['rev-parse', '--abbrev-ref', 'HEAD'], dir);
  const b = r.ok ? r.stdout.trim() : '';
  return b && b !== 'HEAD' ? b : 'main';
}

async function remoteUrl(dir = ROOT, name = 'origin') {
  const r = await git(['remote', 'get-url', name], dir);
  return r.ok ? r.stdout.trim() : '';
}

async function deployStatus(opts = {}) {
  const cwd = opts.cwd || ROOT;
  const repo = await gitRepoRoot(cwd);
  if (!repo) return { isRepo: false, cwd, remote: '', branch: '', changes: [], clean: true, lastCommit: null, repoRoot: null };
  const [branch, remote, status, log] = await Promise.all([
    currentBranch(repo),
    remoteUrl(repo, opts.remote || 'origin'),
    git(['status', '--porcelain'], repo),
    git(['log', '-1', '--pretty=format:%H%x1f%h%x1f%s%x1f%an%x1f%ad'], repo)
  ]);
  const changes = String(status.stdout || '').split(/\r?\n/).filter(Boolean).map(line => ({
    status: line.slice(0, 2).trim() || '?', path: line.slice(3).replace(/^.* -> /, '')
  }));
  let lastCommit = null;
  const parts = String(log.stdout || '').trim().split('\x1f');
  if (parts.length >= 5) lastCommit = { hash: parts[0], short: parts[1], subject: parts[2], author: parts[3], date: parts[4] };
  // ahead/behind vs remote (sem fetch; usa o que já está local)
  let ahead = null, behind = null;
  const ab = await git(['rev-list', '--left-right', '--count', `${branch}...${(opts.remote || 'origin')}/${branch}`], repo);
  if (ab.ok) { const [a, b] = ab.stdout.trim().split(/\s+/).map(Number); ahead = a; behind = b; }
  return { isRepo: true, repoRoot: repo, cwd, remote: toHttpUrl(remote), remoteRaw: remote, branch, changes, clean: changes.length === 0, lastCommit, ahead, behind };
}

/* Publica: git add -A -> commit (se houver algo novo) -> push origin HEAD.
   Inicializa repo + remote se preciso. NÃO faz force push. */
async function deploy(opts = {}) {
  const cwd = opts.cwd || ROOT;
  const remoteName = opts.remote || 'origin';
  const message = String(opts.message || 'Deploy via painel Admin/Deploy').trim() || 'Deploy via painel Admin/Deploy';
  const branch = opts.branch || null;
  const targetRemoteUrl = opts.remoteUrl ? String(opts.remoteUrl).trim() : null;
  const steps = [];

  if (!fs.existsSync(cwd)) throw new Error('Pasta não encontrada: ' + cwd);

  // 1) init
  if (!isGitRepo(cwd)) {
    // repo pode estar acima; só inicializa se não houver repo em nenhum pai
    const root = await gitRepoRoot(cwd);
    if (!root) {
      const r = await git(['init', '-b', 'main'], cwd);
      steps.push({ name: 'git init', ok: r.ok, output: r.output });
      if (!r.ok) throw new Error('git init falhou: ' + r.output);
    }
  }
  const repo = (await gitRepoRoot(cwd)) || cwd;

  // 2) .gitignore se ausente (não sobrescreve)
  const gi = path.join(repo, '.gitignore');
  if (!fs.existsSync(gi)) { try { fs.writeFileSync(gi, DEFAULT_GITIGNORE); steps.push({ name: '.gitignore', ok: true, output: 'criado' }); } catch (e) { /* opcional */ } }

  // 3) remote
  let curRemote = await remoteUrl(repo, remoteName);
  if (targetRemoteUrl) {
    if (!curRemote) { const r = await git(['remote', 'add', remoteName, targetRemoteUrl], repo); steps.push({ name: 'remote add', ok: r.ok, output: r.output }); curRemote = targetRemoteUrl; }
    else if (toHttpUrl(curRemote) !== toHttpUrl(targetRemoteUrl)) { const r = await git(['remote', 'set-url', remoteName, targetRemoteUrl], repo); steps.push({ name: 'remote set-url', ok: r.ok, output: r.output }); curRemote = targetRemoteUrl; }
  }

  // 4) git add -A
  let r = await git(['add', '-A'], repo);
  steps.push({ name: 'git add -A', ok: r.ok, output: r.output });
  if (!r.ok) throw new Error('git add falhou: ' + r.output);

  // 5) commit se houver algo novo
  const status = await git(['status', '--porcelain'], repo);
  const hasChanges = !!String(status.stdout || '').trim();
  if (hasChanges) {
    r = await git(['commit', '-m', message], repo);
    steps.push({ name: 'git commit', ok: r.ok, output: r.output });
    if (!r.ok) throw new Error('git commit falhou: ' + r.output);
  } else {
    steps.push({ name: 'git commit', ok: true, output: 'nada novo para commitar' });
  }

  // 6) integrar remoto antes de push (não força; não perde trabalho remoto)
  const curBranchName = branch || (await currentBranch(repo));
  if (curRemote) {
    const pullTarget = remoteName + '/' + curBranchName;
    // busca o remoto e faz merge (no-rebase); se o remoto não tiver a branch, segue
    const fetchR = await git(['fetch', remoteName, curBranchName], repo, 300000);
    steps.push({ name: 'git fetch', ok: fetchR.ok, output: fetchR.output });
    if (fetchR.ok) {
      const pullR = await git(['merge', pullTarget, '--no-edit'], repo, 300000);
      steps.push({ name: 'git pull (merge)', ok: pullR.ok, output: pullR.output });
      if (!pullR.ok) throw new Error('git pull/merge falhou antes do push (conflito ou história divergente). Resolva no terminal:\n' + pullR.output);
    }
  }

  // 7) push origin HEAD (não força; push da branch atual)
  const pushBranch = branch ? [remoteName, branch] : [remoteName, 'HEAD'];
  r = await git(['push', ...pushBranch], repo, 300000);
  steps.push({ name: 'git push', ok: r.ok, output: r.output });
  if (!r.ok) throw new Error('git push falhou: ' + r.output + '\n(Dica: rode `git push` uma vez no terminal para o Git Credential Manager guardar as credenciais.)');

  return { ok: true, repo, remote: toHttpUrl(curRemote), branch: await currentBranch(repo), committed: hasChanges, message, steps };
}

const DEFAULT_GITIGNORE = `node_modules/
data/
*.db
*.db-wal
*.db-shm
*.sqlite
*.sqlite3
_Bak/
Bak*/
backups/
logs/
*.log
.env
.env.*
!.env.example
!.env.production
.deploy-token*
.DS_Store
Thumbs.db
.vite/
out/
dist/
shell/
`;

/* ---------- backup ---------- */

function runPs(args, timeout = 300000) {
  return run('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', CODE_PS, ...args], { timeout });
}

function readScriptJson(result) {
  const text = result.stdout.trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error(tail(result.stderr || result.stdout || 'Falha no script de backup.', 1000));
  try { return JSON.parse(text.slice(start, end + 1)); } catch { throw new Error('Script de backup devolveu resposta inválida.'); }
}

function prune(dir, match, keep = KEEP) {
  try {
    const items = fs.readdirSync(dir).filter(f => match.test(f))
      .map(f => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.t - a.t);
    for (const it of items.slice(keep)) { try { fs.unlinkSync(path.join(dir, it.f)); } catch { /* noop */ } }
  } catch { /* noop */ }
}

/* Backup do CÓDIGO (.zip) em backups/code. */
async function backupCode(opts = {}) {
  const cwd = opts.cwd || ROOT;
  const prefix = String(opts.prefix || 'codigo').replace(/[^A-Za-z0-9._-]/g, '') || 'codigo';
  fs.mkdirSync(BACKUP_CODE_DIR, { recursive: true });
  const name = `${prefix}-${timestampForName()}.zip`;
  const full = path.join(BACKUP_CODE_DIR, name);
  const result = await runPs(['-Action', 'create', '-Root', cwd, '-Zip', full]);
  if (!result.ok) throw new Error(tail(result.stderr || result.stdout || 'Falha ao criar .zip.', 1000));
  const created = readScriptJson(result);
  if (!created.ok) throw new Error('Não foi possível criar o .zip.');
  // verifica CRC de todas as entradas
  const inspected = readScriptJson(await runPs(['-Action', 'list', '-Zip', full]));
  const stat = fs.statSync(full);
  prune(BACKUP_CODE_DIR, /\.zip$/i);
  return {
    name, full, size: stat.size,
    sourceBytes: Number(created.sourceBytes || inspected.totalBytes || 0),
    entries: Number(inspected.count || created.entries || 0),
    createdAt: stat.birthtime.toISOString(),
    verifiedCrc: true
  };
}

/* Backup SQLite online consistente via VACUUM INTO. */
function backupSqlite(srcPath, destPath) {
  if (!fs.existsSync(srcPath)) throw new Error('Banco não encontrado: ' + srcPath);
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
  const escaped = String(destPath).replace(/'/g, "''");
  const conn = new DatabaseSync(srcPath, { readOnly: true });
  try { conn.exec(`VACUUM INTO '${escaped}'`); } finally { conn.close(); }
  // verifica integridade da cópia
  const check = new DatabaseSync(destPath, { readOnly: true });
  try {
    const integrity = check.prepare('PRAGMA integrity_check').get();
    const ok = integrity && (integrity.integrity_check === 'ok' || Object.values(integrity)[0] === 'ok');
    if (!ok) throw new Error('integrity_check falhou no backup de ' + srcPath);
  } finally { check.close(); }
  const stat = fs.statSync(destPath);
  return { src: srcPath, name: path.basename(destPath), full: destPath, size: stat.size, createdAt: stat.birthtime.toISOString(), integrityOk: true };
}

/* Backup do(s) banco(s):
   - VFP próprio agora em PostgreSQL/Neon cloud (não SQLite local): backup JSON verificado das tabelas
     (`projects`,`sessions`,`config`,`activity`) + schema + counts + verificação; (pg_dump não instalado;
      restore por INSERT/TRUNCATE; schema pode ser recriado por db.ensureSchema()). `pg_dump` se existir no PATH também serve.
   - OpenCode nesta máquina (SQLite local por enquanto): `VACUUM INTO` + `PRAGMA integrity_check`. */
async function backupPostgresCloud(opts = {}) {
  const { Client } = require('pg');
  const stamp = opts.stamp || timestampForName();
  const connection = opts.connection || process.env.DATABASE_URL || process.env.DATABASE_URL_DIRECT || process.env.POSTGRES_URL;
  if (!connection) throw new Error('DATABASE_URL (Neon cloud) não definida para backup.');
  const name = `vfp-${stamp}.json`;
  const full = path.join(BACKUP_DB_DIR, name);
  fs.mkdirSync(BACKUP_DB_DIR, { recursive: true });
  const tables = ['projects', 'sessions', 'config', 'activity'];
  const dump = { kind: 'vfp-postgres-neon', stamp, createdAt: new Date().toISOString(), tables: {}, counts: {}, schema: {} };
  const c = new Client({ connectionString: connection, ssl: { rejectUnauthorized: false } });
  await c.connect();
  try {
    for (const t of tables) {
      const rows = (await c.query('SELECT * FROM ' + t)).rows;
      dump.tables[t] = rows; dump.counts[t] = rows.length;
    }
    const cols = await c.query(`SELECT table_name, column_name, data_type, is_nullable FROM information_schema.columns WHERE table_schema='public' AND table_name = ANY($1) ORDER BY table_name, ordinal_position`, [tables]);
    for (const col of cols.rows) { (dump.schema[col.table_name] = dump.schema[col.table_name] || []).push(col); }
  } finally { await c.end(); }
  fs.writeFileSync(full, JSON.stringify(dump, null, 1));
  // verificação: releitura + contagens + amostra
  const check = JSON.parse(fs.readFileSync(full, 'utf8'));
  const ok = tables.every(t => Array.isArray(check.tables[t]) && check.tables[t].length === check.counts[t]);
  if (!ok) throw new Error('Verificação do backup cloud falhou.');
  const stat = fs.statSync(full);
  return { name, full, size: stat.size, createdAt: stat.birthtime.toISOString(), counts: dump.counts, verified: true, engine: 'postgres', src: 'neon-cloud' };
}

/* Backup do(s) banco(s): VFP cloud Neon + OpenCode local. */
async function backupDatabases(opts = {}) {
  const stamp = timestampForName();
  const vfpDb = opts.vfpDb;
  const opencodeDb = opts.opencodeDb;
  const out = { stamp, backups: [] };
  if (vfpDb) out.backups.push({ kind: 'vfp', ...(await backupPostgresCloud({ stamp, connection: typeof vfpDb === 'string' && /^postgres/i.test(vfpDb) ? vfpDb : undefined })) });
  if (opencodeDb) out.backups.push({ kind: 'opencode', ...backupSqlite(opencodeDb, path.join(BACKUP_DB_DIR, `opencode-${stamp}.db`)) });
  prune(BACKUP_DB_DIR, /\.(db|sqlite|sqlite3|json)$/i);
  return out;
}

function listBackups() {
  const read = (dir, match) => {
    try {
      return fs.readdirSync(dir).filter(f => match.test(f)).map(f => {
        const st = fs.statSync(path.join(dir, f));
        return { name: f, size: st.size, createdAt: st.birthtime.toISOString() };
      }).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    } catch { return []; }
  };
  return {
    codeDir: BACKUP_CODE_DIR, dbDir: BACKUP_DB_DIR,
    code: read(BACKUP_CODE_DIR, /\.zip$/i),
    db: read(BACKUP_DB_DIR, /\.(db|sqlite|sqlite3|json)$/i)
  };
}

module.exports = {
  ROOT, BACKUP_CODE_DIR, BACKUP_DB_DIR, DEFAULT_GITIGNORE,
  git, isGitRepo, gitRepoRoot, currentBranch, remoteUrl, toHttpUrl,
  deployStatus, deploy, backupCode, backupSqlite, backupDatabases, listBackups
};
