/* Editor genérico do banco do OpenCode.
   Somente tabelas e colunas existentes no schema podem ser consultadas/alteradas. */
const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const db = require('./db');

const MAX_LIMIT = 200;
const PREVIEW = 400;
const MAX_EDIT = 200000;
const SEARCH_PREFIX = 4000;
const HEAVY_COLUMNS = new Set(['data', 'metadata', 'summary_diffs', 'payload', 'initial_values', 'current_values']);

async function currentPath() {
  const p = await db.getConfig('opencodeDb');
  if (!p) throw new Error('Caminho do banco do OpenCode não configurado.');
  if (!fs.existsSync(p)) throw new Error('Banco do OpenCode não encontrado: ' + p);
  return p;
}

function ident(name) {
  return '"' + String(name).replace(/"/g, '""') + '"';
}

async function withConn(readOnly, fn) {
  const conn = new DatabaseSync(await currentPath(), { readOnly });
  try {
    if (!readOnly) conn.exec('PRAGMA foreign_keys = ON');
    return await fn(conn);
  } finally {
    conn.close();
  }
}

function assertTable(conn, name) {
  if (!name) throw new Error('Informe a tabela.');
  const row = conn.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?").get(String(name));
  if (!row) throw new Error('Tabela não encontrada: ' + name);
}

function columnsOf(conn, table) {
  return conn.prepare('PRAGMA table_info(' + ident(table) + ')').all().map(c => ({
    name: c.name,
    type: String(c.type || ''),
    notnull: !!c.notnull,
    pk: Number(c.pk) || 0,
    dflt: c.dflt_value === undefined ? null : c.dflt_value
  }));
}

function isBlob(c) { return /BLOB/i.test(c.type); }
function isText(c) { return !isBlob(c) && (!c.type || /TEXT|CHAR|CLOB|JSON/i.test(c.type)); }

function keyOf(cols, row) {
  const pk = cols.filter(c => c.pk > 0).sort((a, b) => a.pk - b.pk);
  const key = {};
  if (pk.length) {
    for (const c of pk) key[c.name] = row[c.name];
  } else {
    key.__rowid = row.__rowid;
  }
  return key;
}

function whereKey(cols, key) {
  const entries = Object.entries(key || {});
  if (!entries.length) throw new Error('Chave do registro não informada.');
  const fields = [];
  const params = [];
  for (const [k, v] of entries) {
    if (k === '__rowid') { fields.push('rowid = ?'); params.push(v); continue; }
    if (!cols.some(c => c.name === k)) throw new Error('Coluna inválida: ' + k);
    fields.push(ident(k) + ' = ?');
    params.push(v);
  }
  return { where: fields.join(' AND '), params };
}

function coerce(col, value) {
  if (isBlob(col)) return undefined;
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value === 'object') return JSON.stringify(value);
  if (isText(col)) return String(value);
  if (value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error('Valor numérico inválido em ' + col.name + ': ' + value);
  return n;
}

async function listTables() {
  return await withConn(true, conn => {
    const names = conn.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
    return names.map(r => {
      let rows = null;
      try { rows = conn.prepare('SELECT COUNT(*) AS n FROM ' + ident(r.name)).get().n; } catch (e) { rows = null; }
      return { name: r.name, rows };
    });
  });
}

async function listRows(name, opts) {
  opts = opts || {};
  const limit = Math.min(MAX_LIMIT, Math.max(1, Number(opts.limit) || 50));
  const offset = Math.max(0, Number(opts.offset) || 0);
  const q = String(opts.q || '').trim();
  const deep = opts.deep === true || opts.deep === '1' || opts.deep === 'true';
  return await withConn(true, conn => {
    assertTable(conn, name);
    const cols = columnsOf(conn, name);
    const pk = cols.filter(c => c.pk > 0).sort((a, b) => a.pk - b.pk).map(c => c.name);
    const order = cols.some(c => c.name === opts.order) ? opts.order : (pk[0] || cols[0].name);
    const dir = String(opts.dir || '').toLowerCase() === 'asc' ? 'ASC' : 'DESC';

    const select = [];
    for (const c of cols) {
      const n = ident(c.name);
      if (isBlob(c)) select.push('NULL AS ' + n);
      else if (isText(c)) select.push('substr(' + n + ', 1, ' + (PREVIEW + 1) + ') AS ' + n);
      else select.push(n);
    }
    if (!pk.length) select.push('rowid AS __rowid');

    let where = '';
    let params = [];
    if (q) {
      const usable = cols.filter(c => !isBlob(c) && (deep || !HEAVY_COLUMNS.has(c.name.toLowerCase())));
      if (usable.length) {
        where = ' WHERE ' + usable.map(c => 'instr(lower(substr(' + ident(c.name) + ', 1, ' + SEARCH_PREFIX + ')), lower(?)) > 0').join(' OR ');
        params = usable.map(() => q);
      }
    }

    const rows = conn.prepare('SELECT ' + select.join(', ') + ', COUNT(*) OVER () AS __total FROM ' + ident(name) + where +
      ' ORDER BY ' + ident(order) + ' ' + dir + ' LIMIT ? OFFSET ?').all(...params, limit, offset);
    let total = rows.length ? Number(rows[0].__total) : null;
    if (total === null) {
      total = conn.prepare('SELECT COUNT(*) AS n FROM ' + ident(name) + where).get(...params).n;
    }

    const truncated = {};
    for (const r of rows) {
      delete r.__total;
      for (const c of cols) {
        if (!isText(c)) continue;
        const v = r[c.name];
        if (typeof v === 'string' && v.length > PREVIEW) {
          r[c.name] = v.slice(0, PREVIEW);
          truncated[c.name] = true;
        }
      }
      r.__key = keyOf(cols, r);
    }

    return {
      table: name,
      columns: cols,
      pk,
      rows,
      total,
      limit,
      offset,
      truncated: Object.keys(truncated)
    };
  });
}

async function getRow(name, key) {
  return await withConn(true, conn => {
    assertTable(conn, name);
    const cols = columnsOf(conn, name);
    const w = whereKey(cols, key);
    const pk = cols.some(c => c.pk > 0);
    const select = cols.map(c => ident(c.name)).join(', ') + (pk ? '' : ', rowid AS __rowid');
    const row = conn.prepare('SELECT ' + select + ' FROM ' + ident(name) + ' WHERE ' + w.where + ' LIMIT 1').all(...w.params)[0];
    if (!row) throw new Error('Registro não encontrado.');
    for (const c of cols) {
      if (isBlob(c) && row[c.name] != null) {
        const buf = Buffer.from(row[c.name]);
        row[c.name] = buf.length > MAX_EDIT ? null : buf.toString('base64');
      }
    }
    return { table: name, columns: cols, row, key: keyOf(cols, row) };
  });
}

async function insertRow(name, values) {
  return await withConn(false, conn => {
    assertTable(conn, name);
    const cols = columnsOf(conn, name);
    const fields = [];
    const params = [];
    for (const c of cols) {
      if (!values || !(c.name in values)) continue;
      const v = coerce(c, values[c.name]);
      if (v === undefined) continue;
      fields.push(ident(c.name));
      params.push(v);
    }
    if (!fields.length) throw new Error('Nenhum campo informado.');
    conn.prepare('INSERT INTO ' + ident(name) + ' (' + fields.join(', ') + ') VALUES (' +
      fields.map(() => '?').join(', ') + ')').run(...params);
    return { ok: true, changes: 1 };
  });
}

async function updateRow(name, key, values) {
  return await withConn(false, conn => {
    assertTable(conn, name);
    const cols = columnsOf(conn, name);
    const sets = [];
    const params = [];
    for (const c of cols) {
      if (!values || !(c.name in values)) continue;
      if (key && Object.prototype.hasOwnProperty.call(key, c.name)) continue;
      const v = coerce(c, values[c.name]);
      if (v === undefined) continue;
      sets.push(ident(c.name) + ' = ?');
      params.push(v);
    }
    if (!sets.length) throw new Error('Nenhum campo para atualizar.');
    const w = whereKey(cols, key);
    const info = conn.prepare('UPDATE ' + ident(name) + ' SET ' + sets.join(', ') + ' WHERE ' + w.where)
      .run(...params, ...w.params);
    return { ok: true, changes: Number(info.changes) };
  });
}

async function deleteRow(name, key) {
  return await withConn(false, conn => {
    assertTable(conn, name);
    const cols = columnsOf(conn, name);
    const w = whereKey(cols, key);
    const info = conn.prepare('DELETE FROM ' + ident(name) + ' WHERE ' + w.where).run(...w.params);
    return { ok: true, changes: Number(info.changes) };
  });
}

/* ---------- Mestre-detalhe: projetos + sessões (opencode.db) ---------- */

async function withTx(fn) {
  return await withConn(false, conn => {
    conn.exec('BEGIN IMMEDIATE');
    try {
      const result = fn(conn);
      conn.exec('COMMIT');
      return result;
    } catch (e) {
      try { conn.exec('ROLLBACK'); } catch (_) { /* já fechado */ }
      throw e;
    }
  });
}

function baseName(dir) {
  const parts = String(dir || '').replace(/\\/g, '/').split('/').filter(Boolean);
  return parts[parts.length - 1] || 'projeto';
}

function normalizeDir(dir) {
  return String(dir || '').replace(/\\/g, '/').replace(/\/+$/, '');
}

function projectColumns(conn) {
  return conn.prepare('PRAGMA table_info(project)').all().map(c => c.name).filter(c => c !== 'id');
}

async function listProjectsMs() {
  return await withConn(true, conn => {
    const projects = conn.prepare('SELECT * FROM project').all();
    const v2 = conn.prepare('SELECT project_id, COUNT(*) AS n FROM session_v2 GROUP BY project_id').all();
    const v1 = conn.prepare('SELECT project_id, COUNT(*) AS n FROM session GROUP BY project_id').all();
    const dirs = conn.prepare('SELECT project_id, COUNT(*) AS n FROM project_directory GROUP BY project_id').all();
    const idsInV2 = new Set(conn.prepare('SELECT id FROM session_v2').all().map(r => r.id));
    const map = (rows) => new Map(rows.map(r => [r.project_id, Number(r.n)]));
    const m2 = map(v2), m1 = map(v1), md = map(dirs);
    const path = require('path');
    return projects.map(p => {
      // contagem de sessões únicas: ids que estão em session e session_v2 não contam duas vezes
      const v1rows = conn.prepare('SELECT id FROM session WHERE project_id = ?').all(p.id);
      let both = 0;
      for (const r of v1rows) if (idsInV2.has(r.id)) both++;
      const n1 = m1.get(p.id) || 0, n2 = m2.get(p.id) || 0;
      return {
        ...p,
        displayName: p.name || baseName(p.worktree),
        sessionsV2: n2,
        sessionsV1: n1,
        sessionCount: n2 + n1 - both,
        directoryCount: md.get(p.id) || 0,
        existsOnDisk: p.worktree ? fs.existsSync(p.worktree) : false,
        isGit: p.worktree ? fs.existsSync(path.join(p.worktree, '.git')) : false
      };
    }).sort((a, b) => a.displayName.localeCompare(b.displayName, 'pt-BR') || String(a.worktree).localeCompare(String(b.worktree)));
  });
}


async function listSessionsMs(projectId) {
  return await withConn(true, conn => {
    const rows = conn.prepare(`SELECT id, project_id, workspace_id, parent_id, slug, directory, path, title, version,
      time_created, time_updated, time_archived, agent, model, time_suspended, time_viewed FROM session_v2
      WHERE project_id = ? ORDER BY time_updated DESC`).all(projectId);
    const v1 = new Set(conn.prepare('SELECT id FROM session WHERE project_id = ?').all(projectId).map(r => r.id));
    const inV1all = new Set(conn.prepare('SELECT id FROM session').all().map(r => r.id));
    return rows.map(r => ({
      ...r,
      inV1: inV1all.has(r.id),
      inV1sameProject: v1.has(r.id),
      existsOnDisk: r.directory ? fs.existsSync(r.directory) : false
    }));
  });
}

async function getProjectMs(id) {
  return await withConn(true, conn => {
    const p = conn.prepare('SELECT * FROM project WHERE id = ?').get(id);
    if (!p) return null;
    const directories = conn.prepare('SELECT * FROM project_directory WHERE project_id = ? ORDER BY directory').all(id);
    const worktrees = conn.prepare('SELECT * FROM worktree WHERE project_id = ?').all(id);
    return {
      ...p,
      directories,
      worktrees,
      sessionsV2: conn.prepare('SELECT COUNT(*) AS n FROM session_v2 WHERE project_id = ?').get(id).n,
      sessionsV1: conn.prepare('SELECT COUNT(*) AS n FROM session WHERE project_id = ?').get(id).n
    };
  });
}

function assertProject(conn, id) {
  if (!id) throw new Error('Informe o projeto.');
  if (!conn.prepare('SELECT 1 FROM project WHERE id = ?').get(id)) throw new Error('Projeto não encontrado: ' + id);
}

function projectName(conn, id) {
  const p = conn.prepare('SELECT name, worktree FROM project WHERE id = ?').get(id);
  return p ? (p.name || baseName(p.worktree)) : null;
}

async function createProjectMs(values) {
  values = values || {};
  const worktree = normalizeDir(values.worktree);
  if (!worktree) throw new Error('Informe a pasta do projeto nesta máquina (worktree).');
  if (!fs.existsSync(worktree)) throw new Error('Pasta não encontrada nesta máquina: ' + worktree);
  return await withTx(conn => {
    const id = values.id ? String(values.id).trim() : require('crypto').randomBytes(20).toString('hex');
    if (!id) throw new Error('Informe o id do projeto.');
    if (conn.prepare('SELECT 1 FROM project WHERE id = ?').get(id)) throw new Error('Já existe projeto com este id: ' + id);
    const now = Date.now();
    const name = values.name === undefined || values.name === null || values.name === '' ? null : String(values.name);
    const sandboxes = values.sandboxes === undefined || values.sandboxes === '' ? '[]' : String(values.sandboxes);
    try { JSON.parse(sandboxes); } catch (e) { throw new Error('sandboxes precisa ser JSON válido.'); }
    const commands = values.commands === undefined || values.commands === null || values.commands === '' ? null : String(values.commands);
    if (commands !== null) { try { JSON.parse(commands); } catch (e) { throw new Error('commands precisa ser JSON válido.'); } }

    conn.prepare(`INSERT INTO project (id, worktree, vcs, name, icon_url, icon_url_override, icon_color,
      time_created, time_updated, time_initialized, sandboxes, commands, time_active, time_archived)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      id, worktree, values.vcs || null, name,
      values.icon_url || null, values.icon_url_override || null, values.icon_color || null,
      Number(values.time_created) || now, Number(values.time_updated) || now,
      values.time_initialized ? Number(values.time_initialized) : null,
      sandboxes, commands, Number(values.time_active) || now,
      values.time_archived ? Number(values.time_archived) : null);

    // garante que o diretório principal também esteja em project_directory
    conn.prepare('INSERT OR IGNORE INTO project_directory (project_id, directory, type, strategy, time_created) VALUES (?,?,?,?,?)')
      .run(id, worktree, null, null, now);
    return { ok: true, id, project: conn.prepare('SELECT * FROM project WHERE id = ?').get(id) };
  });
}

async function updateProjectMs(id, values) {
  values = values || {};
  return await withTx(conn => {
    assertProject(conn, id);
    const cols = projectColumns(conn);
    const sets = [], params = [];
    for (const key of cols) {
      if (!(key in values)) continue;
      let v = values[key];
      if (v === undefined) continue;
      if (key === 'worktree') {
        v = normalizeDir(v);
        if (!v) throw new Error('worktree não pode ser vazio.');
        if (!fs.existsSync(v)) throw new Error('Pasta não encontrada nesta máquina: ' + v);
      }
      if (key === 'name' && v === '') v = null;
      if (key === 'sandboxes') {
        v = v === '' ? '[]' : String(v);
        try { JSON.parse(v); } catch (e) { throw new Error('sandboxes precisa ser JSON válido.'); }
      }
      if (key === 'commands') {
        if (v === '' || v === null) v = null;
        else { v = String(v); try { JSON.parse(v); } catch (e) { throw new Error('commands precisa ser JSON válido.'); } }
      }
      if (['time_created', 'time_updated', 'time_initialized', 'time_active', 'time_archived'].includes(key)) {
        if (v === '' || v === null) v = null; else if (!/^\d+$/.test(String(v))) throw new Error(key + ' precisa ser epoch ms inteiro.');
        if (key === 'time_created' || key === 'time_updated') v = Number(v);
      }
      sets.push(ident(key) + ' = ?'); params.push(v);
    }
    if (!sets.length) throw new Error('Nenhum campo para atualizar.');
    params.push(id);
    conn.prepare('UPDATE project SET ' + sets.join(', ') + ' WHERE id = ?').run(...params);
    return { ok: true, project: conn.prepare('SELECT * FROM project WHERE id = ?').get(id) };
  });
}

async function duplicateProjectMs(id) {
  return await withTx(conn => {
    assertProject(conn, id);
    const p = conn.prepare('SELECT * FROM project WHERE id = ?').get(id);
    const newId = require('crypto').randomBytes(20).toString('hex');
    const now = Date.now();
    const name = (p.name || baseName(p.worktree)) + ' (cópia)';
    const cols = conn.prepare('PRAGMA table_info(project)').all().map(c => c.name);
    const insertCols = cols.filter(c => c !== 'id');
    const params = insertCols.map(c => {
      if (c === 'name') return name;
      if (c === 'time_created' || c === 'time_updated' || c === 'time_active') return now;
      return p[c];
    });
    conn.prepare('INSERT INTO project (id, ' + insertCols.map(ident).join(', ') + ') VALUES (?, ' + insertCols.map(() => '?').join(', ') + ')')
      .run(newId, ...params);
    // duplica os diretórios do projeto, NÃO as sessões
    const dirs = conn.prepare('SELECT * FROM project_directory WHERE project_id = ?').all(id);
    for (const d of dirs) {
      conn.prepare('INSERT OR IGNORE INTO project_directory (project_id, directory, type, strategy, time_created) VALUES (?,?,?,?,?)')
        .run(newId, d.directory, d.type, d.strategy, now);
    }
    return { ok: true, id: newId, name, copiedDirectories: dirs.length, copiedSessions: 0, sourceId: id };
  });
}

function countSessions(conn, projectId) {
  const v2 = conn.prepare('SELECT COUNT(*) AS n FROM session_v2 WHERE project_id = ?').get(projectId).n;
  const v1 = conn.prepare('SELECT COUNT(*) AS n FROM session WHERE project_id = ?').get(projectId).n;
  const ids = conn.prepare('SELECT id FROM session WHERE project_id = ?').all(projectId).map(r => r.id);
  const v2ids = new Set(conn.prepare('SELECT id FROM session_v2 WHERE project_id = ?').all(projectId).map(r => r.id));
  let both = 0;
  for (const i of ids) if (v2ids.has(i)) both++;
  return { v2, v1, both, total: v2 + v1 - both };
}

async function deleteProjectMs(id, opts) {
  opts = opts || {};
  const reassignTo = opts.reassignTo || null;
  return await withTx(conn => {
    assertProject(conn, id);
    const p = conn.prepare('SELECT * FROM project WHERE id = ?').get(id);
    const counts = countSessions(conn, id);
    let reassigned = 0;
    if (reassignTo) {
      if (reassignTo === id) throw new Error('Escolha outro projeto para receber as sessões.');
      assertProject(conn, reassignTo);
      const target = conn.prepare('SELECT id, worktree FROM project WHERE id = ?').get(reassignTo);
      const dir = normalizeDir(target.worktree);
      const a = conn.prepare('UPDATE session_v2 SET project_id = ?, directory = ?, path = ? WHERE project_id = ?').run(reassignTo, dir, '', id);
      const b = conn.prepare('UPDATE session SET project_id = ?, directory = ?, path = ? WHERE project_id = ?').run(reassignTo, dir, '', id);
      reassigned = Math.max(Number(a.changes) || 0, Number(b.changes) || 0);
    }
    conn.prepare('DELETE FROM project_directory WHERE project_id = ?').run(id);
    conn.prepare('DELETE FROM worktree WHERE project_id = ?').run(id);
    const info = conn.prepare('DELETE FROM project WHERE id = ?').run(id);
    return {
      ok: Number(info.changes) > 0,
      deletedProject: p.id,
      name: p.name || baseName(p.worktree),
      sessions: counts,
      reassignedTo: reassignTo || null,
      reassigned,
      deletedSessions: reassignTo ? 0 : counts.total
    };
  });
}

/* Move sessão de um projeto para outro com todas as precauções, em transação única. */
async function moveSessionMs(sessionId, targetProjectId, opts) {
  opts = opts || {};
  return await withTx(conn => {
    if (!sessionId) throw new Error('Informe a sessão.');
    if (!targetProjectId) throw new Error('Informe o projeto de destino.');
    assertProject(conn, targetProjectId);

    const beforeV2 = conn.prepare('SELECT * FROM session_v2 WHERE id = ?').get(sessionId);
    const beforeV1 = conn.prepare('SELECT * FROM session WHERE id = ?').get(sessionId);
    if (!beforeV2 && !beforeV1) throw new Error('Sessão não encontrada: ' + sessionId);
    const before = beforeV2 || beforeV1;

    const target = conn.prepare('SELECT id, name, worktree FROM project WHERE id = ?').get(targetProjectId);
    if (beforeV2 && beforeV2.project_id === targetProjectId && (!beforeV1 || beforeV1.project_id === targetProjectId)) {
      throw new Error('A sessão já está neste projeto.');
    }

    const directory = normalizeDir(opts.directory || target.worktree);
    if (!directory) throw new Error('Projeto de destino sem worktree.');
    const newPath = opts.path === undefined || opts.path === null ? '' : String(opts.path);

    const sourceProjectId = beforeV2 ? beforeV2.project_id : beforeV1.project_id;
    const sourceName = projectName(conn, sourceProjectId);
    const sourceSnapshot = {
      project_id: sourceProjectId,
      directory: before.directory,
      path: before.path === undefined ? null : before.path
    };

    // nada em session_message/message/part/todo/instruction_*/event* precisa ser re-parentado:
    // todos referenciam session id, não project id. Só as duas tabelas de sessão mudam.
    let changedV2 = 0, changedV1 = 0;
    if (beforeV2) {
      changedV2 = Number(conn.prepare('UPDATE session_v2 SET project_id = ?, directory = ?, path = ? WHERE id = ?')
        .run(targetProjectId, directory, newPath, sessionId).changes) || 0;
    }
    if (beforeV1) {
      changedV1 = Number(conn.prepare('UPDATE session SET project_id = ?, directory = ?, path = ? WHERE id = ?')
        .run(targetProjectId, directory, newPath, sessionId).changes) || 0;
    }

    // verificação pós-gravação
    const afterV2 = beforeV2 ? conn.prepare('SELECT project_id, directory, path FROM session_v2 WHERE id = ?').get(sessionId) : null;
    const afterV1 = beforeV1 ? conn.prepare('SELECT project_id, directory, path FROM session WHERE id = ?').get(sessionId) : null;

    return {
      ok: changedV2 + changedV1 > 0,
      sessionId,
      title: before.title || 'Sem título',
      source: { id: sourceProjectId, name: sourceName },
      target: { id: targetProjectId, name: target.name || baseName(target.worktree), worktree: target.worktree },
      tablesChanged: [beforeV2 ? 'session_v2' : null, beforeV1 ? 'session' : null].filter(Boolean),
      changedV2, changedV1,
      before: sourceSnapshot,
      after: afterV2 || afterV1,
      directory,
      path: newPath,
      undo: {
        sql: 'UPDATE session_v2 SET project_id=?, directory=?, path=? WHERE id=?' +
          (beforeV1 ? '; UPDATE session SET project_id=?, directory=?, path=? WHERE id=?' : ''),
        params: beforeV1
          ? [sourceSnapshot.project_id, sourceSnapshot.directory, sourceSnapshot.path, sessionId,
             sourceSnapshot.project_id, sourceSnapshot.directory, sourceSnapshot.path, sessionId]
          : [sourceSnapshot.project_id, sourceSnapshot.directory, sourceSnapshot.path, sessionId]
      }
    };
  });
}

/* PRECAUÇÕES aplicadas por moveSessionMs — devolvidas para a UI mostrar. */
const SESSION_MOVE_PRECAUTIONS = [
  'A tabela autoritativa é session_v2; se a mesma id também existir na tabela session (v1), as duas são atualizadas juntas.',
  'Só session_v2.project_id muda; o resto da sessão (título, agent, model, tokens, time_*, permission, slug, workspace_id, parent_id, fork_*) fica intacto.',
  'Projeto destino precisa existir em project (NOT NULL + FK); não dá para mover para projeto inexistente — crie antes.',
  'directory, project_id e path são ajustados em conjunto: directory = worktree do projeto destino, path = vazio (raiz). workspace_id é preservado.',
  'Nada é re-parentado em session_message, message, part, todo, instruction_*, session_inbox, session_pending, session_share, event, event_sequence ou permission: referenciam session id / project id, não a relação sessão→projeto.',
  'A sessão não pode já estar no projeto de destino.',
  'Não edite data/vfp.db (VFP): a tabela sessions do VFP é apagada e reinserida a partir do opencode.db a cada sincronização (60 s); mude o opencode.db e depois POST /api/sync.',
  'OpenCode está rodando neste PC e escreve neste banco ao mesmo tempo: faça backup antes, use transação, releia depois, reinicie o app se parecer estranho.',
  'Campos vivos continuam mudando sozinhos: time_updated, session_message, time_idle, time_viewed, time_suspended, resume_attempts, idle_outcome, time_archived.',
  'Ação é reversível: guardamos project_id/directory/path originais e devolvemos o SQL de desfazer; confirme antes de executar.',
  'Cuidado ao mover a sessão que está em uso agora: o OpenCode pode continuar gravando nela.',
  'A exclusão de projeto NÃO é reversível e tem ON DELETE CASCADE: deleta session (v1) + session_v2 do projeto, e por cadeia message, part, todo, instruction_*, session_*. Reassocie as sessões antes, se quiser mantê-las.'
];

/* ---------- Sessões individuais (session_v2 + espelho session v1) ---------- */

function newSessionId() { return 'ses_' + require('crypto').randomBytes(18).toString('base64url'); }
function newMessageId() { return 'msg_' + require('crypto').randomBytes(18).toString('base64url'); }

function findSession(conn, sessionId) {
  const v2 = conn.prepare('SELECT * FROM session_v2 WHERE id = ?').get(sessionId);
  const v1 = conn.prepare('SELECT * FROM session WHERE id = ?').get(sessionId);
  return { v2, v1, any: v2 || v1 };
}

/* Cria uma sessão nova e vazia (sem mensagens) no projeto informado. */
async function createEmptySessionMs(opts) {
  opts = opts || {};
  return await withTx(conn => {
    const projectId = opts.projectId || opts.project_id;
    assertProject(conn, projectId);
    const p = conn.prepare('SELECT id, name, worktree FROM project WHERE id = ?').get(projectId);
    const id = opts.id && !conn.prepare('SELECT 1 FROM session_v2 WHERE id = ?').get(String(opts.id)) ? String(opts.id) : newSessionId();
    const directory = normalizeDir(opts.directory || p.worktree);
    if (!directory) throw new Error('Projeto sem worktree.');
    const now = Date.now();
    const slug = String(opts.slug || ('nova-sessao-' + id.slice(-8))).trim().toLowerCase().replace(/\s+/g, '-') || 'nova-sessao';
    const title = opts.title == null ? '' : String(opts.title);
    // só exige NOT NULL sem DEFAULT; o resto fica nulo/padrão. Respeita o schema real (PRAGMA).
    const cols = conn.prepare('PRAGMA table_info(session_v2)').all().map(c => c.name);
    const values = {
      id,
      project_id: projectId,
      slug,
      directory,
      path: opts.path == null ? '' : String(opts.path),
      title,
      version: opts.version != null ? String(opts.version) : ((conn.prepare('SELECT version FROM session_v2 LIMIT 1').get() || {}).version || ''),
      time_created: now,
      time_updated: now
    };
    if (cols.includes('workspace_id') && opts.workspace_id) values.workspace_id = String(opts.workspace_id);
    if (cols.includes('agent') && opts.agent != null) values.agent = String(opts.agent);
    if (cols.includes('model') && opts.model != null) values.model = typeof opts.model === 'string' ? opts.model : JSON.stringify(opts.model);
    if (cols.includes('permission') && opts.permission != null) values.permission = typeof opts.permission === 'string' ? opts.permission : JSON.stringify(opts.permission);
    const insertCols = Object.keys(values).filter(c => cols.includes(c));
    conn.prepare('INSERT INTO session_v2 (' + insertCols.map(ident).join(', ') + ') VALUES (' + insertCols.map(() => '?').join(', ') + ')')
      .run(...insertCols.map(c => values[c]));
    return { ok: true, id, projectId, projectName: p.name || baseName(p.worktree), session: conn.prepare('SELECT * FROM session_v2 WHERE id = ?').get(id) };
  });
}

/* Duplica uma sessão existente: copia o registro + a conversa (session_message + session_part, ids remapeados),
   com novo id, título "(cópia)", timestamps novos e sem share/arquivamento. Tabela v1 `session` e histórico v1 NÃO são duplicados.
   Transação única; reversível apagando a nova sessão. */
async function duplicateSessionMs(sessionId, opts) {
  opts = opts || {};
  return await withTx(conn => {
    if (!sessionId) throw new Error('Informe a sessão.');
    const src = conn.prepare('SELECT * FROM session_v2 WHERE id = ?').get(sessionId);
    if (!src) throw new Error('Sessão não encontrada em session_v2: ' + sessionId);
    const newId = newSessionId();
    const now = Date.now();
    const titleSuffix = opts.titleSuffix == null ? ' (cópia)' : String(opts.titleSuffix);

    const cols = conn.prepare('PRAGMA table_info(session_v2)').all().map(c => c.name);
    const insertCols = cols.filter(c => c !== 'id');
    const transientNull = new Set(['share_url', 'time_archived', 'time_compacting', 'time_suspended', 'time_idle', 'time_viewed', 'idle_outcome', 'time_busy']);
    const values = insertCols.map(c => {
      if (c === 'title') return src.title == null ? src.title : String(src.title) + titleSuffix;
      if (c === 'slug') return String(src.slug || 'sessao') + '-copia-' + Math.random().toString(36).slice(2, 8);
      if (c === 'time_created' || c === 'time_updated') return now;
      if (transientNull.has(c)) return null;
      if (c === 'resume_attempts') return 0;
      return src[c];
    });
    conn.prepare('INSERT INTO session_v2 (id, ' + insertCols.map(ident).join(', ') + ') VALUES (?, ' + insertCols.map(() => '?').join(', ') + ')')
      .run(newId, ...values);

    // conversa v2 (session_message + session_part): ids de mensagem remapeados
    const msgCols = conn.prepare('PRAGMA table_info(session_message)').all().map(c => c.name);
    const partCols = conn.prepare('PRAGMA table_info(session_part)').all().map(c => c.name);
    const messages = conn.prepare('SELECT * FROM session_message WHERE session_id = ? ORDER BY seq').all(sessionId);
    const idMap = new Map();
    let copiedMessages = 0;
    for (const m of messages) {
      const nmid = newMessageId();
      idMap.set(m.id, nmid);
      const ins = msgCols.filter(c => c !== 'id');
      conn.prepare('INSERT INTO session_message (id, ' + ins.map(ident).join(', ') + ') VALUES (?, ' + ins.map(() => '?').join(', ') + ')')
        .run(nmid, ...ins.map(c => (c === 'session_id' ? newId : m[c])));
      copiedMessages++;
    }
    const parts = conn.prepare('SELECT * FROM session_part WHERE session_id = ? ORDER BY message_id, ordinal').all(sessionId);
    let copiedParts = 0;
    for (const pt of parts) {
      const nmid = idMap.get(pt.message_id);
      if (!nmid) continue;
      conn.prepare('INSERT INTO session_part (' + partCols.map(ident).join(', ') + ') VALUES (' + partCols.map(() => '?').join(', ') + ')')
        .run(...partCols.map(c => {
          if (c === 'message_id') return nmid;
          if (c === 'session_id') return newId;
          return pt[c];
        }));
      copiedParts++;
    }

    const created = conn.prepare('SELECT * FROM session_v2 WHERE id = ?').get(newId);
    return {
      ok: true, id: newId, sourceId: sessionId, title: created.title,
      projectId: created.project_id, copiedMessages, copiedParts,
      v1MirrorCopied: false,
      note: 'Registro e conversa v2 duplicados; tabela session (v1) e histórico v1 não duplicados.'
    };
  });
}

/* Deleta uma sessão (session_v2 + espelho session v1). ON DELETE CASCADE limpa session_message, session_part, message, part, todo, session_inbox, session_pending, session_share. Transação única; IRREVERSÍVEL. */
async function deleteSessionMs(sessionId) {
  return await withTx(conn => {
    if (!sessionId) throw new Error('Informe a sessão.');
    const { v2, v1, any } = findSession(conn, sessionId);
    if (!any) throw new Error('Sessão não encontrada: ' + sessionId);
    const info = { id: sessionId, title: any.title || 'Sem título', projectId: any.project_id, directory: any.directory };
    // contagens antes, para relatar o que a cascata vai remover
    const counts = {};
    for (const [t, col] of [['session_message', 'session_id'], ['session_part', 'session_id'], ['message', 'session_id'], ['part', 'session_id'], ['todo', 'session_id']]) {
      try { counts[t] = conn.prepare('SELECT COUNT(*) AS n FROM ' + ident(t) + ' WHERE ' + ident(col) + ' = ?').get(sessionId).n; }
      catch (e) { counts[t] = null; }
    }
    const a = conn.prepare('DELETE FROM session_v2 WHERE id = ?').run(sessionId);
    const b = conn.prepare('DELETE FROM session WHERE id = ?').run(sessionId);
    return {
      ok: Number(a.changes) + Number(b.changes) > 0,
      ...info,
      removedV2: Number(a.changes) || 0,
      removedV1: Number(b.changes) || 0,
      hadV1: !!v1,
      cascadeCounts: counts,
      warning: 'Exclusão irreversível; dependentes removidos em cascata. Faça backup.'
    };
  });
}

module.exports = {
  currentPath, listTables, listRows, getRow, insertRow, updateRow, deleteRow,
  listProjectsMs, listSessionsMs, getProjectMs, createProjectMs, updateProjectMs,
  duplicateProjectMs, deleteProjectMs, moveSessionMs, SESSION_MOVE_PRECAUTIONS,
  createEmptySessionMs, duplicateSessionMs, deleteSessionMs
};

