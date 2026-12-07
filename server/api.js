/* API do VFP. */
const db = require('./db');
const opencode = require('./opencode');
const admin = require('./opencode-admin');
const admin2 = require('./admin');
const fsbrowse = require('./fsbrowse');

const DEFAULT_DEPLOY_REMOTE = 'https://github.com/linkportal/VFP';

let onConfigChange = function () {};

function json(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > 4 * 1024 * 1024) reject(new Error('Payload muito grande')); });
    req.on('end', () => {
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch (e) { reject(new Error('JSON inválido')); }
    });
    req.on('error', reject);
  });
}

async function handle(req, res, pathname) {
  const method = req.method;

  if (pathname === '/api/bootstrap' && method === 'GET') {
    return json(res, 200, {
      projects: await db.listProjects(),
      sessions: await db.listSessions(300),
      activity: await db.listActivity(60),
      config: await db.allConfig(),
      stats: await db.stats()
    });
  }

  if (pathname === '/api/sync' && method === 'POST') {
    try {
      const result = await opencode.sync();
      return json(res, 200, { ok: true, result, projects: await db.listProjects(), stats: await db.stats() });
    } catch (e) {
      return json(res, 500, { error: e.message });
    }
  }

  if (pathname === '/api/opencode/tables' && method === 'GET') {
    try {
      return json(res, 200, { tables: await admin.listTables() });
    } catch (e) {
      return json(res, 500, { error: e.message });
    }
  }

  if (pathname === '/api/opencode/table' && method === 'GET') {
    const params = new URL(req.url, 'http://localhost').searchParams;
    try {
      return json(res, 200, await admin.listRows(params.get('name'), {
        limit: params.get('limit'),
        offset: params.get('offset'),
        q: params.get('q'),
        order: params.get('order'),
        dir: params.get('dir'),
        deep: params.get('deep')
      }));
    } catch (e) {
      return json(res, 400, { error: e.message });
    }
  }

  if (pathname === '/api/opencode/row' && method === 'GET') {
    const params = new URL(req.url, 'http://localhost').searchParams;
    let key;
    try { key = JSON.parse(params.get('pk') || '{}'); }
    catch (e) { return json(res, 400, { error: 'Chave inválida.' }); }
    try {
      return json(res, 200, await admin.getRow(params.get('name'), key));
    } catch (e) {
      return json(res, 400, { error: e.message });
    }
  }

  if (pathname === '/api/opencode/row' && method === 'POST') {
    let body;
    try { body = await readBody(req); } catch (e) { return json(res, 400, { error: e.message }); }
    try {
      const result = await admin.insertRow(body.table, body.values || {});
      await db.addActivity('db.insert', String(body.table));
      return json(res, 201, result);
    } catch (e) {
      return json(res, 400, { error: e.message });
    }
  }

  if (pathname === '/api/opencode/row' && method === 'PUT') {
    let body;
    try { body = await readBody(req); } catch (e) { return json(res, 400, { error: e.message }); }
    try {
      const result = await admin.updateRow(body.table, body.pk || {}, body.values || {});
      await db.addActivity('db.update', String(body.table));
      return json(res, 200, result);
    } catch (e) {
      return json(res, 400, { error: e.message });
    }
  }

  if (pathname === '/api/opencode/row' && method === 'DELETE') {
    let body;
    try { body = await readBody(req); } catch (e) { return json(res, 400, { error: e.message }); }
    try {
      const result = await admin.deleteRow(body.table, body.pk || {});
      await db.addActivity('db.delete', String(body.table));
      return json(res, 200, result);
    } catch (e) {
      return json(res, 400, { error: e.message });
    }
  }

  const openMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/open$/);
  if (openMatch && method === 'POST') {
    const id = openMatch[1];
    const session = await db.findSession(id);
    if (!session) return json(res, 404, { error: 'Sessão não encontrada. Sincronize novamente.' });
    try {
      const result = opencode.openSession(id, session.directory);
      await db.addActivity('session.open', session.title || id);
      return json(res, 200, { ok: true, ...result });
    } catch (e) {
      return json(res, 500, { error: e.message });
    }
  }

  /* ---- Mestre-detalhe: projetos + sessões no opencode.db ---- */

  if (pathname === '/api/ms/projects' && method === 'GET') {
    try { return json(res, 200, { projects: await admin.listProjectsMs() }); }
    catch (e) { return json(res, 500, { error: e.message }); }
  }

  if (pathname === '/api/ms/projects' && method === 'POST') {
    let body;
    try { body = await readBody(req); } catch (e) { return json(res, 400, { error: e.message }); }
    try {
      const result = await admin.createProjectMs(body);
      await db.addActivity('project.opencode.create', result.project && (result.project.name || result.id));
      return json(res, 201, result);
    } catch (e) { return json(res, 400, { error: e.message }); }
  }

  if (pathname === '/api/ms/precautions' && method === 'GET') {
    return json(res, 200, { precautions: admin.SESSION_MOVE_PRECAUTIONS });
  }

  const msDup = pathname.match(/^\/api\/ms\/projects\/([^/]+)\/duplicate$/);
  if (msDup && method === 'POST') {
    try {
      const result = await admin.duplicateProjectMs(decodeURIComponent(msDup[1]));
      await db.addActivity('project.opencode.duplicate', result.id);
      return json(res, 201, result);
    } catch (e) { return json(res, 400, { error: e.message }); }
  }

  const msSessions = pathname.match(/^\/api\/ms\/projects\/([^/]+)\/sessions$/);
  if (msSessions && method === 'GET') {
    try { return json(res, 200, { sessions: await admin.listSessionsMs(decodeURIComponent(msSessions[1])) }); }
    catch (e) { return json(res, 500, { error: e.message }); }
  }

  const msProject = pathname.match(/^\/api\/ms\/projects\/([^/]+)$/);
  if (msProject) {
    const id = decodeURIComponent(msProject[1]);
    if (method === 'GET') {
      try { return json(res, 200, { project: await admin.getProjectMs(id) }); }
      catch (e) { return json(res, 500, { error: e.message }); }
    }
    if (method === 'PUT') {
      let body;
      try { body = await readBody(req); } catch (e) { return json(res, 400, { error: e.message }); }
      try {
        const result = await admin.updateProjectMs(id, body);
        await db.addActivity('project.opencode.update', result.project.name || id);
        return json(res, 200, result);
      } catch (e) { return json(res, 400, { error: e.message }); }
    }
    if (method === 'DELETE') {
      let body = {};
      try { body = await readBody(req); } catch (e) { /* corpo vazio */ }
      try {
        const result = await admin.deleteProjectMs(id, { reassignTo: body.reassignTo || null });
        await db.addActivity('project.opencode.delete', result.name);
        return json(res, 200, result);
      } catch (e) { return json(res, 400, { error: e.message }); }
    }
  }

  /* ---- Sessões individuais no opencode.db (session_v2 + session v1) ---- */

  if (pathname === '/api/ms/sessions' && method === 'POST') {
    let body;
    try { body = await readBody(req); } catch (e) { return json(res, 400, { error: e.message }); }
    try {
      const result = await admin.createEmptySessionMs(body);
      await db.addActivity('session.create', result.id + ' @ ' + result.projectName);
      try { await opencode.sync(); } catch (e) { /* sync tratado separadamente */ }
      return json(res, 201, result);
    } catch (e) { return json(res, 400, { error: e.message }); }
  }

  const msSessDup = pathname.match(/^\/api\/ms\/sessions\/([^/]+)\/duplicate$/);
  if (msSessDup && method === 'POST') {
    let body = {};
    try { body = await readBody(req); } catch (e) { /* corpo vazio */ }
    try {
      const result = await admin.duplicateSessionMs(decodeURIComponent(msSessDup[1]), body);
      await db.addActivity('session.duplicate', result.sourceId + ' -> ' + result.id);
      try { await opencode.sync(); } catch (e) { /* sync tratado separadamente */ }
      return json(res, 201, result);
    } catch (e) { return json(res, 400, { error: e.message }); }
  }

  const msSessOne = pathname.match(/^\/api\/ms\/sessions\/([^/]+)$/);
  if (msSessOne && method === 'DELETE') {
    try {
      const result = await admin.deleteSessionMs(decodeURIComponent(msSessOne[1]));
      await db.addActivity('session.delete', result.id + ' ' + (result.title || ''));
      try { await opencode.sync(); } catch (e) { /* sync tratado separadamente */ }
      return json(res, 200, result);
    } catch (e) { return json(res, 400, { error: e.message }); }
  }

  const msMove = pathname.match(/^\/api\/ms\/sessions\/([^/]+)\/move$/);
  if (msMove && method === 'POST') {
    let body;
    try { body = await readBody(req); } catch (e) { return json(res, 400, { error: e.message }); }
    try {
      const result = await admin.moveSessionMs(decodeURIComponent(msMove[1]), body.targetProjectId, {
        directory: body.directory,
        path: body.path
      });
      await db.addActivity('session.move', result.sessionId + ' -> ' + result.target.id);
      // ressincroniza o VFP para refletir a mudança
      try { await opencode.sync(); } catch (e) { /* sync tratado separadamente */ }
      return json(res, 200, result);
    } catch (e) { return json(res, 400, { error: e.message }); }
  }

  /* ---- Admin/Deploy + Admin/Backup ---- */

  if (pathname === '/api/admin/deploy/status' && method === 'GET') {
    const params = new URL(req.url, 'http://localhost').searchParams;
    try {
      const status = await admin2.deployStatus({ cwd: params.get('cwd') || admin2.ROOT, remote: params.get('remote') || 'origin' });
      status.defaultRemote = DEFAULT_DEPLOY_REMOTE;
      status.appRoot = admin2.ROOT;
      status.vfpDb = db.DB_PATH;
      status.opencodeDb = await db.getConfig('opencodeDb');
      return json(res, 200, status);
    } catch (e) { return json(res, 400, { error: e.message }); }
  }

  if (pathname === '/api/admin/deploy' && method === 'POST') {
    let body;
    try { body = await readBody(req); } catch (e) { return json(res, 400, { error: e.message }); }
    try {
      const result = await admin2.deploy({
        cwd: body.cwd || admin2.ROOT,
        message: body.message,
        remoteUrl: body.remoteUrl || DEFAULT_DEPLOY_REMOTE,
        remote: body.remote || 'origin',
        branch: body.branch || null
      });
      await db.addActivity('admin.deploy', (result.remote || '') + ' ' + (result.branch || ''));
      return json(res, 200, result);
    } catch (e) { return json(res, 400, { error: e.message }); }
  }

  if (pathname === '/api/admin/backups' && method === 'GET') {
    try {
      return json(res, 200, {
        ...admin2.listBackups(),
        vfpDb: db.DB_PATH,
        opencodeDb: await db.getConfig('opencodeDb'),
        keep: 30
      });
    } catch (e) { return json(res, 500, { error: e.message }); }
  }

  if (pathname === '/api/admin/backup/code' && method === 'POST') {
    let body = {};
    try { body = await readBody(req); } catch (e) { /* vazio */ }
    try {
      const result = await admin2.backupCode({ cwd: body.cwd || admin2.ROOT, prefix: body.prefix || 'codigo' });
      await db.addActivity('admin.backup.code', result.name);
      return json(res, 201, result);
    } catch (e) { return json(res, 400, { error: e.message }); }
  }

  if (pathname === '/api/admin/backup/database' && method === 'POST') {
    let body = {};
    try { body = await readBody(req); } catch (e) { /* vazio */ }
    try {
      const result = await admin2.backupDatabases({
        vfpDb: body.vfpDb === false ? null : (body.vfpDb || db.DB_PATH),
        opencodeDb: body.opencodeDb === false ? null : (body.opencodeDb || await db.getConfig('opencodeDb'))
      });
      await db.addActivity('admin.backup.database', result.backups.map(b => b.name).join(', '));
      return json(res, 201, result);
    } catch (e) { return json(res, 400, { error: e.message }); }
  }

  if (pathname === '/api/admin/backup/all' && method === 'POST') {
    let body = {};
    try { body = await readBody(req); } catch (e) { /* vazio */ }
    try {
      const code = await admin2.backupCode({ cwd: body.cwd || admin2.ROOT, prefix: 'codigo' });
      const database = await admin2.backupDatabases({
        vfpDb: db.DB_PATH,
        opencodeDb: await db.getConfig('opencodeDb')
      });
      await db.addActivity('admin.backup.all', code.name);
      return json(res, 201, { ok: true, code, database });
    } catch (e) { return json(res, 400, { error: e.message }); }
  }

  /* ---- Sistema de arquivos local (somente leitura) ---- */

  if (pathname === '/api/fs/roots' && method === 'GET') {
    return json(res, 200, { roots: fsbrowse.listRoots() });
  }
  if (pathname === '/api/fs/dirs' && method === 'GET') {
    const p = new URL(req.url, 'http://localhost').searchParams.get('path') || '';
    try { return json(res, 200, fsbrowse.listDirs(p)); }
    catch (e) { return json(res, 400, { error: e.message }); }
  }
  if (pathname === '/api/fs/check' && method === 'GET') {
    const p = new URL(req.url, 'http://localhost').searchParams.get('path') || '';
    try { return json(res, 200, fsbrowse.checkPath(p)); }
    catch (e) { return json(res, 400, { error: e.message }); }
  }

  if (pathname === '/api/config' && method === 'PUT') {
    let body;
    try { body = await readBody(req); } catch (e) { return json(res, 400, { error: e.message }); }
    if (body.opencodeDb) await db.setConfig('opencodeDb', String(body.opencodeDb));
    if (body.syncInterval) await db.setConfig('syncInterval', String(Math.max(15, Number(body.syncInterval) || 60)));
    onConfigChange();
    return json(res, 200, { config: await db.allConfig() });
  }

  const match = pathname.match(/^\/api\/projects(?:\/(\d+))?$/);
  if (match) {
    const id = match[1] ? Number(match[1]) : null;
    if (method === 'GET' && !id) return json(res, 200, { projects: await db.listProjects() });

    if (method === 'POST' && !id) {
      let body;
      try { body = await readBody(req); } catch (e) { return json(res, 400, { error: e.message }); }
      if (!body.name || !body.name.trim()) return json(res, 400, { error: 'Informe o nome do projeto.' });
      const key = body.key || ('manual:' + Date.now());
      if (await db.findByKey(key)) return json(res, 409, { error: 'Já existe projeto com este caminho.' });
      const created = await db.insertProject({
        key,
        name: body.name.trim(),
        directory: body.directory || '',
        port: body.port || null,
        source: 'manual',
        status: body.status || 'Ativo',
        notes: body.notes || '',
        tags: body.tags || ''
      });
      await db.addActivity('project.create', created.name);
      return json(res, 201, { project: created });
    }

    if (method === 'PUT' && id) {
      let body;
      try { body = await readBody(req); } catch (e) { return json(res, 400, { error: e.message }); }
      const allowed = ['name', 'directory', 'port', 'status', 'notes', 'tags'];
      const patch = {};
      for (const k of allowed) if (body[k] !== undefined) patch[k] = body[k];
      const updated = await db.updateProject(id, patch);
      if (!updated) return json(res, 404, { error: 'Projeto não encontrado.' });
      await db.addActivity('project.update', updated.name);
      return json(res, 200, { project: updated });
    }

    if (method === 'DELETE' && id) {
      const p = await db.findProject(id);
      if (!p) return json(res, 404, { error: 'Projeto não encontrado.' });
      await db.deleteProject(id);
      await db.addActivity('project.delete', p.name);
      return json(res, 200, { ok: true });
    }
  }

  return json(res, 404, { error: 'Rota não encontrada.' });
}

module.exports = { handle, setSyncCallback: fn => { onConfigChange = fn; } };


