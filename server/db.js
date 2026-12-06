/* Banco próprio do VFP (SQLite embutido). */
const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const path = require('path');

const DB_PATH = process.env.VFP_DB || path.join(__dirname, '..', 'data', 'vfp.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec(`
  PRAGMA journal_mode = WAL;

  CREATE TABLE IF NOT EXISTS config (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    key TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    directory TEXT NOT NULL DEFAULT '',
    port INTEGER,
    pm2_name TEXT,
    pm2_status TEXT,
    source TEXT NOT NULL DEFAULT 'opencode',
    status TEXT NOT NULL DEFAULT 'Ativo',
    notes TEXT NOT NULL DEFAULT '',
    tags TEXT NOT NULL DEFAULT '',
    session_count INTEGER NOT NULL DEFAULT 0,
    last_activity INTEGER NOT NULL DEFAULT 0,
    time_created INTEGER NOT NULL,
    time_updated INTEGER NOT NULL,
    time_synced INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    project_key TEXT NOT NULL,
    title TEXT NOT NULL,
    directory TEXT NOT NULL,
    time_updated INTEGER NOT NULL,
    source TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS activity (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at INTEGER NOT NULL,
    action TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT ''
  );
`);

/* Migração: remove colunas legadas de proteção manual. */
for (const column of ['custom_name', 'custom_port']) {
  try {
    const columns = db.prepare('PRAGMA table_info(projects)').all();
    if (columns.some(c => c.name === column)) db.exec('ALTER TABLE projects DROP COLUMN ' + column);
  } catch (e) { /* mantém a coluna intacta se o SQLite não suportar DROP COLUMN */ }
}

const DEFAULTS = {
  opencodeDb: 'C:/Users/user/.local/share/opencode/opencode.db',
  syncInterval: 60
};

function getConfig(key, fallback) {
  const row = db.prepare('SELECT value FROM config WHERE key = ?').get(key);
  if (row) return row.value;
  return fallback !== undefined ? fallback : DEFAULTS[key];
}

function setConfig(key, value) {
  db.prepare('INSERT INTO config(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, String(value));
}

function allConfig() {
  return { ...DEFAULTS, ...Object.fromEntries(db.prepare('SELECT key, value FROM config').all().map(r => [r.key, r.value])) };
}

function listProjects() {
  return db.prepare('SELECT * FROM projects ORDER BY COALESCE(port, 99999), name COLLATE NOCASE').all();
}

function findProject(id) {
  return db.prepare('SELECT * FROM projects WHERE id = ?').get(id) || null;
}

function findByKey(key) {
  return db.prepare('SELECT * FROM projects WHERE key = ?').get(key);
}

function insertProject(p) {
  const now = Date.now();
  const r = db.prepare(`INSERT INTO projects
    (key, name, directory, port, pm2_name, pm2_status, source, status, notes, tags,
     session_count, last_activity, time_created, time_updated, time_synced)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(p.key, p.name, p.directory || '', p.port ?? null, p.pm2_name || null, p.pm2_status || null,
      p.source || 'opencode', p.status || 'Ativo', p.notes || '', p.tags || '',
      p.session_count || 0, p.last_activity || 0,
      now, now, p.time_synced || 0);
  return findProject(Number(r.lastInsertRowid));
}

function updateProject(id, patch) {
  const fields = [];
  const values = [];
  for (const k of ['name', 'directory', 'port', 'pm2_name', 'pm2_status', 'source', 'status',
    'notes', 'tags', 'session_count', 'last_activity', 'time_synced']) {
    if (patch[k] === undefined) continue;
    fields.push(k + ' = ?');
    values.push(typeof patch[k] === 'boolean' ? (patch[k] ? 1 : 0) : patch[k]);
  }
  if (!fields.length) return findProject(id);
  fields.push('time_updated = ?');
  values.push(Date.now(), id);
  db.prepare('UPDATE projects SET ' + fields.join(', ') + ' WHERE id = ?').run(...values);
  return findProject(id);
}

function deleteProject(id) {
  db.prepare('DELETE FROM sessions WHERE project_key = (SELECT key FROM projects WHERE id = ?)').run(id);
  db.prepare('DELETE FROM projects WHERE id = ?').run(id);
}

function replaceSessions(rows) {
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM sessions').run();
    const ins = db.prepare('INSERT INTO sessions(id, project_key, title, directory, time_updated, source) VALUES(?,?,?,?,?,?)');
    for (const s of rows) {
      ins.run(s.id, s.project_key, s.title, s.directory, s.time_updated, s.source);
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

function listSessions(limit = 300) {
  return db.prepare('SELECT * FROM sessions ORDER BY time_updated DESC LIMIT ?').all(limit);
}

function findSession(id) {
  return db.prepare('SELECT * FROM sessions WHERE id = ?').get(id) || null;
}

function addActivity(action, detail) {
  db.prepare('INSERT INTO activity(at, action, detail) VALUES(?,?,?)').run(Date.now(), action, detail || '');
}

function listActivity(limit = 100) {
  return db.prepare('SELECT * FROM activity ORDER BY id DESC LIMIT ?').all(limit);
}

function stats() {
  const projects = db.prepare('SELECT COUNT(*) AS n FROM projects').get().n;
  const ports = db.prepare('SELECT COUNT(DISTINCT port) AS n FROM projects WHERE port IS NOT NULL').get().n;
  const active = db.prepare("SELECT COUNT(*) AS n FROM projects WHERE pm2_status = 'online'").get().n;
  const sessions = db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n;
  const lastSync = Number(getConfig('lastSync', 0));
  return { projects, ports, active, sessions, lastSync };
}

module.exports = {
  db, DB_PATH, DEFAULTS, getConfig, setConfig, allConfig, listProjects, findProject, findByKey,
  insertProject, updateProject, deleteProject, replaceSessions, listSessions, findSession,
  addActivity, listActivity, stats
};
