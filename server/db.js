/* Banco próprio do VFP — PostgreSQL / Neon cloud.
   `node:sqlite` (data/vfp.db) → `pg` + `DATABASE_URL` (Neon `vfp`).
   API assíncrona. Somente banco cloud Neon; local só p/ teste dev.
   OpenCode `opencode.db` (sync read-only + admin) permanece SQLite LOCAL por enquanto. */
const { Pool } = require('pg');

const CONNECTION = process.env.DATABASE_URL || process.env.DATABASE_URL_DIRECT || process.env.POSTGRES_URL || process.env.NEON_DATABASE_URL || '';
if (!CONNECTION) {
  console.error('[VFP] DATABASE_URL (PostgreSQL/Neon cloud) não definida. ' +
    'O app agora usa só banco cloud Neon; para teste local defina DATABASE_URL p/ Postgres local ou Neon `vfp`. ' +
    '(SQLite local legado em server/db.sqlite.bak.js; data/vfp.db não é mais o banco.)');
}
const pool = new Pool({ connectionString: CONNECTION || undefined, ssl: { rejectUnauthorized: false } });

/* `DB_PATH` mantido por compatibilidade da API/admin; NÃO é mais SQLite vivo. Aponta p/ conexão cloud, não arquivo. */
const DB_PATH = CONNECTION || null;

const DEFAULTS = {
  opencodeDb: 'C:/Users/user/.local/share/opencode/opencode.db', // permanece LOCAL por enquanto
  syncInterval: 60
};

async function query(sql, params = []) { const r = await pool.query(sql, params); return r; }

async function ensureSchema() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS config ( key TEXT PRIMARY KEY, value TEXT NOT NULL );

    CREATE TABLE IF NOT EXISTS projects (
      id BIGSERIAL PRIMARY KEY,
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
      last_activity BIGINT NOT NULL DEFAULT 0,
      time_created BIGINT NOT NULL DEFAULT 0,
      time_updated BIGINT NOT NULL DEFAULT 0,
      time_synced BIGINT NOT NULL DEFAULT 0
    );
  `);
  // remover colunas legadas se existirem (SQLite migration antiga); PG DROP COLUMN ok
  for (const column of ['custom_name', 'custom_port']) { await pool.query('ALTER TABLE projects DROP COLUMN IF EXISTS ' + column).catch(() => {}); }
  await pool.query(`
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY, project_key TEXT NOT NULL, title TEXT NOT NULL, directory TEXT NOT NULL,
      time_updated BIGINT NOT NULL, source TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS activity (
      id BIGSERIAL PRIMARY KEY, at BIGINT NOT NULL, action TEXT NOT NULL, detail TEXT NOT NULL DEFAULT ''
    );
  `);
}

async function getConfig(key, fallback) {
  const { rows } = await query('SELECT value FROM config WHERE key = $1', [key]);
  if (rows[0]) return rows[0].value;
  return fallback !== undefined ? fallback : DEFAULTS[key];
}

async function setConfig(key, value) {
  await query('INSERT INTO config(key, value) VALUES($1, $2) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [key, String(value)]);
}

async function allConfig() {
  const { rows } = await query('SELECT key, value FROM config');
  return { ...DEFAULTS, ...Object.fromEntries(rows.map(r => [r.key, r.value])) };
}

async function listProjects() {
  const { rows } = await query('SELECT * FROM projects ORDER BY COALESCE(port, 99999), LOWER(name)');
  return rows.map(p => ({ ...p, id: Number(p.id), port: p.port == null ? null : Number(p.port), session_count: Number(p.session_count) || 0, last_activity: Number(p.last_activity) || 0, time_created: Number(p.time_created) || 0, time_updated: Number(p.time_updated) || 0, time_synced: Number(p.time_synced) || 0 }));
}

async function findProject(id) {
  const { rows } = await query('SELECT * FROM projects WHERE id = $1', [id]);
  return rows[0] || null;
}

async function findByKey(key) {
  const { rows } = await query('SELECT * FROM projects WHERE key = $1', [key]);
  return rows[0] || null;
}

async function insertProject(p) {
  const now = Date.now();
  const { rows } = await query(`INSERT INTO projects
    (key, name, directory, port, pm2_name, pm2_status, source, status, notes, tags,
     session_count, last_activity, time_created, time_updated, time_synced)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
    [p.key, p.name, p.directory || '', p.port ?? null, p.pm2_name || null, p.pm2_status || null,
      p.source || 'opencode', p.status || 'Ativo', p.notes || '', p.tags || '',
      p.session_count || 0, p.last_activity || 0, now, now, p.time_synced || 0]);
  return rows[0];
}

async function updateProject(id, patch) {
  const fields = []; const values = []; let i = 1;
  for (const k of ['name', 'directory', 'port', 'pm2_name', 'pm2_status', 'source', 'status',
    'notes', 'tags', 'session_count', 'last_activity', 'time_synced']) {
    if (patch[k] === undefined) continue;
    fields.push(k + ' = $' + i++); values.push(typeof patch[k] === 'boolean' ? (patch[k] ? 1 : 0) : patch[k]);
  }
  if (!fields.length) return findProject(id);
  fields.push('time_updated = $' + i++); values.push(Date.now());
  values.push(id);
  await query('UPDATE projects SET ' + fields.join(', ') + ' WHERE id = $' + i, values);
  return findProject(id);
}

async function deleteProject(id) {
  await query('DELETE FROM sessions WHERE project_key = (SELECT key FROM projects WHERE id = $1)', [id]);
  await query('DELETE FROM projects WHERE id = $1', [id]);
}

async function replaceSessions(rows) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM sessions');
    for (const s of rows) {
      await client.query('INSERT INTO sessions(id, project_key, title, directory, time_updated, source) VALUES($1,$2,$3,$4,$5,$6)',
        [s.id, s.project_key, s.title, s.directory, s.time_updated || 0, s.source]);
    }
    await client.query('COMMIT');
  } catch (e) { try { await client.query('ROLLBACK'); } catch { /* noop */ } throw e; } finally { client.release(); }
}

async function listSessions(limit = 300) {
  const { rows } = await query('SELECT * FROM sessions ORDER BY time_updated DESC LIMIT $1', [Number(limit) || 300]);
  return rows.map(s => ({ ...s, time_updated: Number(s.time_updated) || 0 }));
}

async function findSession(id) {
  const { rows } = await query('SELECT * FROM sessions WHERE id = $1', [id]);
  return rows[0] || null;
}

async function addActivity(action, detail) {
  await query('INSERT INTO activity(at, action, detail) VALUES($1, $2, $3)', [Date.now(), action, detail || '']);
}

async function listActivity(limit = 100) {
  const { rows } = await query('SELECT * FROM activity ORDER BY id DESC LIMIT $1', [Number(limit) || 100]);
  return rows.map(a => ({ ...a, id: Number(a.id), at: Number(a.at) || 0 }));
}

async function stats() {
  const projects = (await query('SELECT COUNT(*)::int AS n FROM projects')).rows[0].n;
  const ports = (await query('SELECT COUNT(DISTINCT port)::int AS n FROM projects WHERE port IS NOT NULL')).rows[0].n;
  const active = (await query("SELECT COUNT(*)::int AS n FROM projects WHERE pm2_status = 'online'")).rows[0].n;
  const sessions = (await query('SELECT COUNT(*)::int AS n FROM sessions')).rows[0].n;
  const lastSync = Number((await getConfig('lastSync', 0)) || 0);
  return { projects, ports, active, sessions, lastSync };
}

module.exports = {
  pool, db: pool, DB_PATH, DEFAULTS, query, ensureSchema, getConfig, setConfig, allConfig, listProjects, findProject, findByKey,
  insertProject, updateProject, deleteProject, replaceSessions, listSessions, findSession,
  addActivity, listActivity, stats
};
