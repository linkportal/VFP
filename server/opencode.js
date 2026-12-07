/* Sincronização somente leitura com o banco do OpenCode + descoberta de portas. */
const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const path = require('path');
const { execSync, spawn } = require('child_process');
const db = require('./db');

function normalizeKey(dir) {
  return String(dir || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

function baseName(dir) {
  const parts = String(dir || '').replace(/\\/g, '/').split('/').filter(Boolean);
  return parts[parts.length - 1] || 'projeto';
}

function plausible(port) {
  const n = Number(port);
  return Number.isInteger(n) && n >= 1024 && n <= 65535 ? n : null;
}

function readOpencode(dbPath) {
  if (!fs.existsSync(dbPath)) throw new Error('Banco do OpenCode não encontrado: ' + dbPath);
  const source = new DatabaseSync(dbPath, { readOnly: true });
  const ARTIFACT_DIR = /opencode-browser-|\/tool-output\/|\/snapshot\/|\/shell\/global\//i;

  try {
    const sessions = new Map();
    const queries = [
      ['session_v2', 'SELECT id, directory, title, time_updated FROM session_v2 ORDER BY time_updated DESC LIMIT 1000'],
      ['session', 'SELECT id, directory, title, time_updated FROM session ORDER BY time_updated DESC LIMIT 1000']
    ];
    for (const [origin, sql] of queries) {
      for (const row of source.prepare(sql).all()) {
        if (!row.directory || sessions.has(row.id)) continue;
        sessions.set(row.id, {
          id: row.id,
          project_key: normalizeKey(row.directory),
          title: row.title || 'Sem título',
          directory: row.directory,
          time_updated: row.time_updated || 0,
          source: origin
        });
      }
    }

    const projects = new Map();
    for (const row of source.prepare(`SELECT p.id AS project_id, p.worktree, p.time_active, d.directory
      FROM project_directory d LEFT JOIN project p ON p.id = d.project_id`).all()) {
      const dir = row.directory || row.worktree;
      if (!dir || ARTIFACT_DIR.test(normalizeKey(dir))) continue;
      const key = normalizeKey(dir);
      if (!projects.has(key)) projects.set(key, { key, directory: dir, time_active: row.time_active || 0 });
    }
    for (const row of source.prepare('SELECT id, worktree, time_active FROM project').all()) {
      if (!row.worktree || ARTIFACT_DIR.test(normalizeKey(row.worktree))) continue;
      const key = normalizeKey(row.worktree);
      if (!projects.has(key)) projects.set(key, { key, directory: row.worktree, time_active: row.time_active || 0 });
    }
    // Diretórios que aparecem apenas nas sessões também são projetos,
    // ignorando pastas temporárias geradas pelas ferramentas do OpenCode.
    for (const s of sessions.values()) {
      if (ARTIFACT_DIR.test(s.project_key)) continue;
      const current = projects.get(s.project_key);
      if (!current) {
        projects.set(s.project_key, { key: s.project_key, directory: s.directory, time_active: s.time_updated || 0 });
      } else if (s.time_updated > current.time_active) {
        current.time_active = s.time_updated;
      }
    }
    return { projects: [...projects.values()], sessions: [...sessions.values()] };
  } finally {
    source.close();
  }
}

const PORT_PATTERNS = [
  /--port[\s=]+["']?(\d{2,5})/i,
  /\bPORT["']?\s*[:=]\s*["']?(\d{2,5})/i,
  /process\.env\.PORT\s*\|\|\s*(\d{2,5})/i,
  /localhost["']?\s*[:+]\s*["']?(\d{2,5})/i,
  /\bport:\s*(\d{2,5})/i,
  /listen\(\s*(\d{2,5})/i
];

function detectPort(directory) {
  if (!directory || !fs.existsSync(directory)) return null;
  const names = new Set([
    'ecosystem.config.js', 'ecosystem.config.cjs', 'ecosystem.config.mjs',
    'package.json', '.env', 'vite.config.js', 'vite.config.ts',
    'start.bat', 'start-server.bat', 'iniciar.bat', 'iniciar-servidor.bat',
    'pm2-start.bat', 'start-server.vbs', 'server.js'
  ]);
  const dirs = [directory, path.join(directory, 'server'), path.join(directory, 'backend')];
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    let files = [];
    try { files = fs.readdirSync(dir); } catch (e) { continue; }
    for (const name of files) {
      if (!names.has(name)) continue;
      try {
        const full = path.join(dir, name);
        if (fs.statSync(full).size > 400000) continue;
        const text = fs.readFileSync(full, 'utf8');
        for (const re of PORT_PATTERNS) {
          const m = text.match(re);
          const port = m && plausible(m[1]);
          if (port) return port;
        }
      } catch (e) { /* arquivo ilegível */ }
    }
  }
  return null;
}

function pm2Info() {
  let list = [];
  try {
    const raw = execSync('pm2 jlist', { encoding: 'utf8', timeout: 15000, maxBuffer: 20 * 1024 * 1024, windowsHide: true });
    list = JSON.parse(raw);
  } catch (e) {
    return { byKey: new Map(), byName: new Map(), apps: [], available: false };
  }
  const byKey = new Map();
  const byName = new Map();
  const apps = [];
  for (const item of list || []) {
    const env = (item.pm2_env && item.pm2_env.environment) || {};
    const e = item.pm2_env || {};
    const cwd = e.cwd || e.pm_cwd || '';
    const name = item.name || '';
    const rawArgs = e.args;
    const argsText = Array.isArray(rawArgs) ? rawArgs.join(' ') : String(rawArgs || '');
    let port = plausible(env.PORT || env.port);
    if (!port) {
      const m = argsText.match(/--port[\s=]+(\d{2,5})/i);
      port = m ? plausible(m[1]) : null;
    }
    const info = { name, status: e.status || 'stopped', port, cwd, args: argsText };
    apps.push(info);
    if (name) byName.set(name.toLowerCase(), info);
    if (cwd) byKey.set(normalizeKey(cwd), info);
  }
  return { byKey, byName, apps, available: true };
}

async function sync() {
  const config = await db.allConfig();
  const read = readOpencode(config.opencodeDb);
  const pm2 = pm2Info();

  // Processos PM2 também viram projetos, mesmo sem sessão aberta no OpenCode.
  for (const app of pm2.apps) {
    if (!app.cwd) continue;
    const key = normalizeKey(app.cwd);
    if (!read.projects.some(p => p.key === key)) {
      read.projects.push({ key, directory: app.cwd, time_active: Date.now(), source: 'pm2' });
    }
  }

  const counts = { projects: read.projects.length, sessions: read.sessions.length, pm2: pm2.available, pm2Apps: pm2.apps.length };

  for (const p of read.projects) {
    const existing = await db.findByKey(p.key);
    const base = baseName(p.directory).toLowerCase();
    let runtime = pm2.byKey.get(p.key);
    if (!runtime && existing && existing.pm2_name) runtime = pm2.byName.get(String(existing.pm2_name).toLowerCase());
    if (!runtime) runtime = pm2.byName.get(base);
    if (!runtime) {
      runtime = pm2.apps.find(app => {
        const n = String(app.name).toLowerCase();
        return n && base.length >= 3 && (base.includes(n) || n.includes(base));
      }) || null;
    }
    const port = runtime && runtime.port ? runtime.port : detectPort(p.directory);
    const name = baseName(p.directory);
    const sessionCount = read.sessions.filter(s => s.project_key === p.key).length;
    if (existing) {
      await db.updateProject(existing.id, {
        name,
        directory: p.directory,
        port,
        pm2_name: runtime ? runtime.name : null,
        pm2_status: runtime ? runtime.status : 'stopped',
        session_count: sessionCount,
        last_activity: p.time_active || 0,
        time_synced: Date.now()
      });
    } else {
      await db.insertProject({
        key: p.key,
        name,
        directory: p.directory,
        port,
        pm2_name: runtime ? runtime.name : null,
        pm2_status: runtime ? runtime.status : 'stopped',
        source: p.source || 'opencode',
        status: 'Ativo',
        session_count: sessionCount,
        last_activity: p.time_active || 0,
        time_synced: Date.now()
      });
    }
  }

  await db.replaceSessions(read.sessions.slice(0, 500));
  await db.setConfig('lastSync', Date.now());
  await db.addActivity('sync', `${read.projects.length} projetos, ${read.sessions.length} sessões, PM2 ${pm2.available ? 'ativo' : 'indisponível'}`);
  return { ...counts, ...(await db.stats()) };
}

function resolveCli() {
  const candidates = [
    process.env.OPENCODE_CLI,
    path.join(process.env.LOCALAPPDATA || '', 'Programs', '@opencode-aidesktop', 'resources', 'opencode-cli.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'opencode', 'resources', 'opencode-cli.exe'),
    path.join(process.env.APPDATA || '', 'npm', 'opencode-cli.cmd'),
    'opencode-cli',
    path.join(process.env.APPDATA || '', 'npm', 'opencode.cmd'),
    'opencode'
  ];
  for (const c of candidates) {
    if (!c) continue;
    if (c.includes(path.sep) && !fs.existsSync(c)) continue;
    return c;
  }
  return 'opencode';
}

function openSession(id, directory) {
  if (!/^[A-Za-z0-9_-]{1,160}$/.test(String(id || ''))) throw new Error('ID de sessão inválido.');
  const cwd = directory && fs.existsSync(directory) ? directory : process.cwd();
  const cli = resolveCli();
  const child = spawn(process.env.ComSpec || 'cmd.exe', ['/c', 'start', '', cli, '-s', id], {
    cwd,
    detached: true,
    stdio: 'ignore',
    windowsHide: false
  });
  child.on('error', () => { /* terminal não disponível: o erro não derruba o servidor */ });
  child.unref();
  return { id, cwd, cli };
}

module.exports = { sync, normalizeKey, detectPort, pm2Info, openSession };
