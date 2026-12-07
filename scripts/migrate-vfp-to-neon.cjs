/* Migra data/vfp.db (SQLite local) → Neon Postgres (cloud). NÃO reconecta a app; copia + verifica. Reversível (nada apaga local; cloud só recebe inserts; backup local `VACUUM INTO`).

   Requisitos: Node 22+; `pg` disponível; cloud Postgres vazio ou já migrado (ON CONFLICT não sobrescreve).
   Conexão: `DATABASE_URL_DIRECT` ou `DATABASE_URL` (Neon; **direct** p/ migração; `?sslmode=require`); não imprime segredos.

   Uso (PowerShell):
     npm i pg                         # ou NODE_PATH p/ pg global
     $env:DATABASE_URL_DIRECT="postgres://...neon.tech/neondb?sslmode=require"
     node scripts/migrate-vfp-to-neon.cjs
     # opcional: $env:VFP_DB_SRC="C:\...\data\vfp.db"

   Para rewire app SQLite→Postgres async, ver docs/cloud-database-inventory.md. */
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');

const SRC = process.env.VFP_DB_SRC || require('path').join(__dirname, '..', 'data', 'vfp.db');
const CONNECTION = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL || '';
if (!CONNECTION) { console.error('Defina DATABASE_URL_DIRECT ou DATABASE_URL.'); process.exit(1); }

let Client;
try { ({ Client } = require('pg')); } catch { console.error('Instale `pg`: npm i pg'); process.exit(1); }

const pg = new Client({ connectionString: CONNECTION, ssl: { rejectUnauthorized: false } });

const SCHEMA = `
CREATE TABLE IF NOT EXISTS projects (
  id BIGSERIAL PRIMARY KEY, key TEXT NOT NULL UNIQUE, name TEXT NOT NULL, directory TEXT NOT NULL DEFAULT '',
  port INTEGER, pm2_name TEXT, pm2_status TEXT, source TEXT NOT NULL DEFAULT 'opencode', status TEXT NOT NULL DEFAULT 'Ativo',
  notes TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '', session_count INTEGER NOT NULL DEFAULT 0,
  last_activity BIGINT NOT NULL DEFAULT 0, time_created BIGINT NOT NULL DEFAULT 0, time_updated BIGINT NOT NULL DEFAULT 0, time_synced BIGINT NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sessions ( id TEXT PRIMARY KEY, project_key TEXT NOT NULL, title TEXT NOT NULL, directory TEXT NOT NULL, time_updated BIGINT NOT NULL, source TEXT NOT NULL );
CREATE TABLE IF NOT EXISTS config ( key TEXT PRIMARY KEY, value TEXT NOT NULL );
CREATE TABLE IF NOT EXISTS activity ( id BIGSERIAL PRIMARY KEY, at BIGINT NOT NULL, action TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '' );`;

(async () => {
  if (!fs.existsSync(SRC)) throw new Error('SQLite não encontrado: ' + SRC);

  // backup local consistente
  const BAK_DIR = require('path').join(__dirname, '..', 'backups', 'db'); fs.mkdirSync(BAK_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[^0-9]/g, '').slice(0, 14);
  const bak = require('path').join(BAK_DIR, 'vfp-cloud-migrate-' + stamp + '.db');
  { const c = new DatabaseSync(SRC, { readOnly: true }); c.exec("VACUUM INTO '" + bak.replace(/'/g, "''") + "'"); c.close(); }
  console.log('backup local:', bak);

  const sqlite = new DatabaseSync(SRC, { readOnly: true });
  const read = (t) => sqlite.prepare('SELECT * FROM ' + t).all();

  await pg.connect();
  await pg.query(SCHEMA);

  for (const p of read('projects')) {
    await pg.query(`INSERT INTO projects (id,key,name,directory,port,pm2_name,pm2_status,source,status,notes,tags,session_count,last_activity,time_created,time_updated,time_synced)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) ON CONFLICT (key) DO NOTHING`,
      [p.id, p.key, p.name, p.directory, p.port, p.pm2_name, p.pm2_status, p.source, p.status, p.notes, p.tags, p.session_count, p.last_activity, p.time_created, p.time_updated, p.time_synced]);
  }
  await pg.query("SELECT setval(pg_get_serial_sequence('projects','id'), COALESCE((SELECT MAX(id) FROM projects),1))");

  for (const s of read('sessions')) {
    await pg.query('INSERT INTO sessions (id,project_key,title,directory,time_updated,source) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (id) DO NOTHING',
      [s.id, s.project_key, s.title, s.directory, s.time_updated, s.source]);
  }
  for (const c of read('config')) await pg.query('INSERT INTO config (key,value) VALUES ($1,$2) ON CONFLICT (key) DO NOTHING', [c.key, c.value]);

  // activity em lotes
  const activity = read('activity');
  const CHUNK = 500;
  for (let i = 0; i < activity.length; i += CHUNK) {
    const slice = activity.slice(i, i + CHUNK); const vals = []; const params = [];
    slice.forEach((a, k) => { vals.push(`($${k * 4 + 1},$${k * 4 + 2},$${k * 4 + 3},$${k * 4 + 4})`); params.push(a.id, a.at, a.action, a.detail || ''); });
    await pg.query('INSERT INTO activity (id,at,action,detail) VALUES ' + vals.join(',') + ' ON CONFLICT (id) DO NOTHING', params);
  }
  await pg.query("SELECT setval(pg_get_serial_sequence('activity','id'), COALESCE((SELECT MAX(id) FROM activity),1))");

  // verificação
  const cloudCounts = {}; const localCounts = {};
  for (const t of ['projects', 'sessions', 'config', 'activity']) cloudCounts[t] = (await pg.query('SELECT COUNT(*)::int n FROM ' + t)).rows[0].n;
  for (const t of ['projects', 'sessions', 'config', 'activity']) localCounts[t] = sqlite.prepare('SELECT COUNT(*) n FROM ' + t).get().n;
  const sSample = sqlite.prepare('SELECT id,title FROM sessions ORDER BY time_updated DESC LIMIT 3').all();
  const cSample = (await pg.query('SELECT id,title FROM sessions ORDER BY time_updated DESC LIMIT 3')).rows;
  const match = JSON.stringify(sSample.map(x => [x.id, x.title])) === JSON.stringify(cSample.map(x => [x.id, x.title]));

  console.log('local', JSON.stringify(localCounts));
  console.log('cloud', JSON.stringify(cloudCounts));
  console.log('sample match', match, '| cloud host', new URL(CONNECTION).host);

  sqlite.close(); await pg.end();
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
