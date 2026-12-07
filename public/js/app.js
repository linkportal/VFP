/* VFP — interface. */
(function () {
  const SESSION_COLUMNS = [
    { key: 'title', label: 'Título' },
    { key: 'project', label: 'Projeto' },
    { key: 'source', label: 'Origem' },
    { key: 'time_updated', label: 'Atualizada' },
    { key: 'directory', label: 'Caminho' },
    { key: 'id', label: 'ID' }
  ];
  const DEFAULT_COLS = ['title', 'project', 'source', 'time_updated'];
  const COLS_STORAGE = 'vfp.sessions.columns';

  function loadCols() {
    try {
      const saved = JSON.parse(localStorage.getItem(COLS_STORAGE) || 'null');
      if (saved && Array.isArray(saved.order)) {
        const valid = saved.order.filter(k => SESSION_COLUMNS.some(c => c.key === k));
        const missing = SESSION_COLUMNS.map(c => c.key).filter(k => !valid.includes(k));
        return { order: valid.concat(missing), hidden: Array.isArray(saved.hidden) ? saved.hidden : [] };
      }
    } catch (e) { /* preferências inválidas */ }
    return {
      order: SESSION_COLUMNS.map(c => c.key),
      hidden: SESSION_COLUMNS.filter(c => !DEFAULT_COLS.includes(c.key)).map(c => c.key)
    };
  }

  const state = {
    tab: 'painel',
    admin: { deployStatus: null, backups: null, loading: false, projects: null, cwd: '', remoteUrl: 'https://github.com/linkportal/VFP', message: 'Deploy via painel Admin/Deploy', busy: false },
    filter: '',
    status: 'Todas',
    data: null,
    sessions: { q: '', project: '', source: '', sort: 'time_updated', dir: 'desc', colsOpen: false, editMode: false },
    cols: loadCols(),
    db: {
      tables: null, table: '', data: null, q: '', order: '', dir: 'desc',
      limit: 50, offset: 0, loading: false, error: '', timer: null, deep: false
    },
    ms: {
      projects: null, selectedId: null, sessions: null, loading: false, error: '',
      filter: '', sessionFilter: '', projectSort: 'name', projectDir: 'asc',
      sessionSort: 'time_updated', sessionDir: 'desc', precautions: null
    }
  };

  let focusAfterRender = null;

  const esc = (v) => String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  /* Base da API — **somente backend público na Neon**.
   Site publicado = GitHub Pages (https://linkportal.github.io/VFP/); NÃO usa
   localhost / 127.0.0.1 / IP da máquina. App local opcional só p/ dev sobrepõe
   `window.VFP_API_BASE`. */
  const PUBLIC_API_BASE = "https://br-nameless-queen-besiugae-vfpapi.compute.c-9.us-east-2.aws.neon.tech"; // Neon Functions vfpapi (HTTPS público)
  const API_BASE_STORAGE_KEY = 'vfp.apiBase';   // override (não salva no GitHub)
  const API_TOKEN_STORAGE_KEY = 'vfp.apiToken'; // token no NAVEGADOR, não no repo
  const API_TOKEN_HEADER = 'X-Vfp-Token';

  function apiBaseOverride() {
    try { if (window.VFP_API_BASE) return String(window.VFP_API_BASE).replace(/\/+$/, ''); } catch (e) { /* noop */ }
    try { const v = window.localStorage ? localStorage.getItem(API_BASE_STORAGE_KEY) : ''; if (v) return String(v).trim().replace(/\/+$/, ''); } catch (e) { /* noop */ }
    return '';
  }
  function resolveApiBase() { return apiBaseOverride() || PUBLIC_API_BASE; }
  function apiToken() {
    try { if (window.VFP_TOKEN) return String(window.VFP_TOKEN); } catch (e) { /* noop */ }
    try { return (window.localStorage ? localStorage.getItem(API_TOKEN_STORAGE_KEY) : '') || ''; } catch (e) { return ''; }
  }

  async function api(path, options) {
    const opts = Object.assign({ headers: { 'Content-Type': 'application/json' } }, options || {});
    opts.headers = Object.assign({}, opts.headers || {});
    const tok = apiToken();
    if (tok) opts.headers[API_TOKEN_HEADER] = tok;
    const url = resolveApiBase() + '/api' + path;
    try {
      const r = await fetch(url, opts);
      let body = null;
      try { body = await r.json(); } catch (e) { body = null; }
      if (!r.ok) {
        const err = { type: 'http', status: r.status, url, body, message: (body && body.error) || r.statusText || ('HTTP ' + r.status) };
        try { window.__vfpApiError = err; console.error('[VFP] api http', err); } catch (e2) { /* noop */ }
      }
      return { ok: r.ok, status: r.status, data: body };
    } catch (e) {
      const err = { type: 'network', message: e.message || String(e), name: e.name || 'Error', url };
      try { window.__vfpApiError = err; console.error('[VFP] api network', err); } catch (e2) { /* noop */ }
      return { ok: false, status: 0, data: null };
    }
  }

  function toast(message, type) {
    const root = document.getElementById('toast-root');
    const el = document.createElement('div');
    el.className = 'toast' + (type === 'error' ? ' error' : '');
    el.textContent = message;
    root.appendChild(el);
    setTimeout(() => el.remove(), 3200);
  }

  async function load() {
    let ok = false;
    try {
      const r = await api('/bootstrap');
      if (r.ok && r.data) { state.data = r.data; ok = true; }
    } catch (e) { ok = false; }
    if (!ok) {
      // site estático no GitHub Pages / sem backend: mantém o shell visível
      renderOffline();
      return;
    }
    render();
  }

  function renderOffline() {
    try {
      document.querySelectorAll('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.tab === state.tab));
      const view = document.getElementById('view');
      if (view) {
        const tried = resolveApiBase() + '/api/bootstrap';
        const currentBase = apiBaseOverride();
        const hasToken = !!apiToken();
        let apiErr = null;
        try { apiErr = window.__vfpApiError || null; } catch (e) { apiErr = null; }
        const errDetail = apiErr
          ? ('<p class="small mono">erro: ' + esc(apiErr.type || '') + ' ' + esc(apiErr.status != null ? apiErr.status : '') + ' ' + esc(apiErr.message || '') +
            (apiErr.body && apiErr.body.error ? ' — ' + esc(apiErr.body.error) : '') + '</p>')
          : '';
        view.innerHTML =
          '<div class="page-head"><div><h1>VFP</h1><p class="sub">Painel de controle de projetos &amp; portas sincronizado com o OpenCode.</p></div>' +
          '<div class="actions"><a class="btn primary" href="https://github.com/linkportal/VFP" target="_blank" rel="noopener">GitHub</a></div></div>' +
          '<div class="warn"><strong>Backend na Neon não respondeu.</strong> ' +
          'O app/shell vem do <strong>GitHub Pages publicado</strong>; o banco e a API estão no backend público <strong>HTTPS da Neon</strong>. ' +
          'Sem <code>localhost</code>, <code>127.0.0.1</code>, <code>192.168...</code>, rede local ou framework local.' +
          '<p class="small mono">tentativa: ' + esc(tried) + '</p>' + errDetail + '</div>' +

          '<div class="card"><h2>Conectar backend Neon</h2>' +
          '<div class="field full"><label>API base pública (sem <code>/api</code>)</label>' +
          '<input id="vfp-api-base" placeholder="' + esc(PUBLIC_API_BASE) + '" value="' + esc(currentBase || '') + '"></div>' +
          '<div class="field full"><label>Token do backend (<code>VFP_API_TOKEN</code>, só no navegador)</label>' +
          '<input id="vfp-api-token" type="password" autocomplete="off" placeholder="' + (hasToken ? '(token salvo)' : 'x-vfp-token') + '"></div>' +
          '<p class="small muted">Token não vai pro GitHub; salva só no <code>localStorage</code> deste navegador. ' +
          'Base padrão: <code>' + esc(PUBLIC_API_BASE) + '</code>.</p>' +
          '<div class="actions"><button class="btn primary" data-action="vfp-set-api-base">Conectar Neon</button>' +
          '<button class="btn" data-action="vfp-clear-api-base">Limpar override</button>' +
          '<button class="btn" data-action="vfp-retry">Tentar de novo</button>' +
          '<button class="btn" data-action="vfp-clear-api-base-hard">Limpar cache + recarregar</button></div></div>' +

          '<div class="grid-2">' +
          '<div class="card"><h2>Abas</h2><ul class="small">' +
          '<li>Painel · Projetos · Portas · <strong>Sessões</strong></li>' +
          '<li>Banco OpenCode · <strong>Projetos + Sessões</strong></li>' +
          '<li><strong>Admin/Deploy</strong> · <strong>Admin/Backup</strong></li>' +
          '<li>Configurações</li></ul></div>' +
          '<div class="card"><h2>Cloud</h2><p class="small mono">Neon Postgres + Neon Functions<br>' + esc(PUBLIC_API_BASE) + '<br>GitHub Pages só shell</p></div>' +
          '</div>';
      }
      const status = document.getElementById('sync-status');
      if (status) { status.textContent = 'Backend Neon não respondeu'; status.classList.remove('error'); }
      const dbInfo = document.getElementById('db-info');
      if (dbInfo) dbInfo.textContent = 'Neon cloud indisponível';
    } catch (e) { /* shell mínimo */ }
  }

  function date(ms) {
    if (!ms) return '—';
    const d = new Date(Number(ms));
    return isNaN(d.getTime()) ? '—' : d.toLocaleString('pt-BR');
  }

  function statusBadge(p) {
    const tone = p.pm2_status === 'online' ? 'green' : p.status === 'Inativo' ? 'gray' : 'amber';
    return '<span class="badge ' + tone + '">' + esc(p.pm2_status === 'online' ? 'online' : p.status) + '</span>';
  }

  function head(title, subtitle, actions) {
    return '<div class="page-head"><div><h1>' + esc(title) + '</h1><p class="sub">' + esc(subtitle) + '</p></div>' +
      '<div class="actions">' + (actions || '') + '</div></div>';
  }

  /* ---------- Painel ---------- */

  function renderPainel() {
    const s = state.data.stats;
    const projects = state.data.projects;
    const conflicts = [...new Set(projects.filter(p => p.port).map(p => p.port))]
      .filter(port => projects.filter(p => p.port === port).length > 1);
    const recent = projects.filter(p => p.pm2_status === 'online').slice(0, 8).map(p =>
      '<tr><td><strong>' + esc(p.name) + '</strong></td>' +
      '<td>' + (p.port ? '<span class="badge blue">' + p.port + '</span>' : '<span class="muted">—</span>') + '</td>' +
      '<td>' + esc(p.pm2_name || '—') + '</td><td>' + statusBadge(p) + '</td></tr>').join('');
    return head('Painel', 'Visão consolidada dos projetos do OpenCode e das portas em uso.',
      '<button class="btn primary" data-action="sync">Sincronizar agora</button>') +
      '<div class="kpis">' +
      '<div class="kpi"><span>Projetos</span><strong>' + s.projects + '</strong></div>' +
      '<div class="kpi"><span>Portas ocupadas</span><strong>' + s.ports + '</strong></div>' +
      '<div class="kpi"><span>Processos online</span><strong>' + s.active + '</strong></div>' +
      '<div class="kpi"><span>Sessões OpenCode</span><strong>' + s.sessions + '</strong></div>' +
      '<div class="kpi"><span>Última sincronização</span><strong style="font-size:15px">' + date(s.lastSync) + '</strong></div>' +
      '</div><div class="grid-2">' +
      '<div class="card"><h2>Projetos em execução</h2><div class="table-scroll"><table><thead><tr><th>Projeto</th><th>Porta</th><th>PM2</th><th>Estado</th></tr></thead><tbody>' +
      (recent || '<tr><td colspan="4" class="center muted">Nenhum projeto online.</td></tr>') + '</tbody></table></div></div>' +
      '<div class="card"><h2>Conflitos de porta</h2>' +
      (conflicts.length ? '<p class="muted">Portas repetidas: ' + conflicts.map(c => '<span class="badge red">' + c + '</span>').join(' ') + '</p>' :
        '<p class="muted">Nenhuma porta duplicada detectada.</p>') +
      '<h2>Atividade recente</h2>' + state.data.activity.slice(0, 6).map(a =>
        '<p class="muted"><strong>' + esc(a.action) + '</strong> — ' + esc(a.detail) + ' <span>' + date(a.at) + '</span></p>').join('') +
      '</div></div>';
  }

  /* ---------- Projetos ---------- */

  function renderProjetos() {
    const list = state.data.projects.filter(p => {
      const term = state.filter.toLowerCase();
      const okText = !term || [p.name, p.directory, p.port, p.pm2_name].some(v => String(v || '').toLowerCase().includes(term));
      const okStatus = state.status === 'Todas' || p.status === state.status;
      return okText && okStatus;
    });
    const rows = list.map(p =>
      '<tr><td><strong>' + esc(p.name) + '</strong><small>' + esc(p.directory || 'sem caminho') + '</small></td>' +
      '<td>' + (p.port ? '<span class="badge blue">' + p.port + '</span>' : '—') + '</td>' +
      '<td>' + esc(p.pm2_name || '—') + '</td><td>' + statusBadge(p) + '</td>' +
      '<td>' + p.session_count + '</td><td class="small muted">' + date(p.last_activity) + '</td>' +
      '<td class="actions">' +
      '<button class="btn mini" data-action="copy-path" data-id="' + p.id + '">Copiar caminho</button>' +
      '<button class="btn mini" data-action="edit-project" data-id="' + p.id + '">Editar</button>' +
      '<button class="btn mini danger" data-action="delete-project" data-id="' + p.id + '">Excluir</button>' +
      '</td></tr>').join('');
    return head('Projetos', 'Projetos descobertos no OpenCode e entradas manuais.',
      '<button class="btn primary" data-action="new-project">Novo projeto</button>') +
      '<div class="card"><div class="filters">' +
      '<input id="filter" placeholder="Buscar por nome, caminho ou porta..." value="' + esc(state.filter) + '">' +
      '<select id="status-filter">' + ['Todas', 'Ativo', 'Inativo', 'Parado', 'Planejado'].map(x =>
        '<option' + (x === state.status ? ' selected' : '') + '>' + x + '</option>').join('') + '</select>' +
      '</div><div class="table-scroll"><table><thead><tr><th>Projeto</th><th>Porta</th><th>PM2</th><th>Estado</th><th>Sessões</th><th>Última atividade</th><th></th></tr></thead><tbody>' +
      (rows || '<tr><td colspan="7" class="center muted">Nenhum projeto encontrado.</td></tr>') + '</tbody></table></div></div>';
  }

  /* ---------- Portas ---------- */

  function renderPortas() {
    const grouped = new Map();
    state.data.projects.filter(p => p.port).forEach(p => {
      if (!grouped.has(p.port)) grouped.set(p.port, []);
      grouped.get(p.port).push(p);
    });
    const ports = [...grouped.entries()].sort((a, b) => a[0] - b[0]);
    const rows = ports.map(([port, ps]) =>
      '<tr><td><span class="badge ' + (ps.length > 1 ? 'red' : 'blue') + '">' + port + '</span></td>' +
      '<td>' + ps.length + '</td><td>' + ps.map(p => esc(p.name) + (p.pm2_status === 'online' ? ' <span class="badge green">online</span>' : '')).join('<br>') + '</td>' +
      '<td><span class="muted">porta ' + port + '</span></td></tr>').join('');
    return head('Portas', 'Portas detectadas nos projetos e seus processos.',
      '<button class="btn" data-action="sync">Sincronizar</button>') +
      '<div class="card"><div class="table-scroll"><table><thead><tr><th>Porta</th><th>Projetos</th><th>Usada por</th><th></th></tr></thead><tbody>' +
      (rows || '<tr><td colspan="4" class="center muted">Nenhuma porta detectada.</td></tr>') + '</tbody></table></div></div>';
  }

  /* ---------- Sessões ---------- */

  function sessionRows() {
    const byKey = Object.fromEntries(state.data.projects.map(p => [p.key, p.name]));
    let rows = state.data.sessions.map(s => Object.assign({}, s, { project: byKey[s.project_key] || '—' }));
    const term = state.sessions.q.trim().toLowerCase();
    if (term) {
      rows = rows.filter(s => [s.title, s.project, s.directory, s.source, s.id]
        .some(v => String(v || '').toLowerCase().includes(term)));
    }
    if (state.sessions.project) rows = rows.filter(s => s.project_key === state.sessions.project);
    if (state.sessions.source) rows = rows.filter(s => s.source === state.sessions.source);
    const col = state.sessions.sort;
    const mul = state.sessions.dir === 'asc' ? 1 : -1;
    rows.sort((a, b) => {
      const av = a[col];
      const bv = b[col];
      if (typeof av === 'number' || typeof bv === 'number') return ((Number(av) || 0) - (Number(bv) || 0)) * mul;
      return String(av || '').localeCompare(String(bv || ''), 'pt-BR') * mul;
    });
    return rows;
  }

  function colsMenu() {
    return '<div class="cols-menu">' +
      state.cols.order.map((key, i) => {
        const def = SESSION_COLUMNS.find(c => c.key === key);
        const hidden = state.cols.hidden.includes(key);
        return '<div class="col-row">' +
          '<label><input type="checkbox" data-action="col-toggle" data-col="' + key + '"' + (hidden ? '' : ' checked') + '> ' + esc(def.label) + '</label>' +
          '<span class="col-move">' +
          '<button class="btn mini" data-action="col-move" data-col="' + key + '" data-dir="-1"' + (i === 0 ? ' disabled' : '') + '>↑</button>' +
          '<button class="btn mini" data-action="col-move" data-col="' + key + '" data-dir="1"' + (i === state.cols.order.length - 1 ? ' disabled' : '') + '>↓</button>' +
          '</span></div>';
      }).join('') +
      '<button class="btn mini" data-action="col-reset">Restaurar padrão</button></div>';
  }

  function visibleCols() {
    return state.cols.order.filter(k => !state.cols.hidden.includes(k));
  }

  function sessionHeadCell(key) {
    const def = SESSION_COLUMNS.find(c => c.key === key);
    const active = state.sessions.sort === key;
    const ind = active ? (state.sessions.dir === 'asc' ? '▲' : '▼') : '';
    return '<th class="sortable" data-action="session-sort" data-col="' + key + '">' +
      esc(def.label) + ' <span class="sort-ind">' + ind + '</span></th>';
  }

  function sessionCell(s, key) {
    switch (key) {
      case 'title': return '<td><strong>' + esc(s.title) + '</strong></td>';
      case 'project': return '<td>' + esc(s.project) + '</td>';
      case 'source': return '<td><span class="badge">' + esc(s.source) + '</span></td>';
      case 'time_updated': return '<td class="small muted">' + date(s.time_updated) + '</td>';
      case 'directory': return '<td class="small muted mono">' + esc(s.directory) + '</td>';
      case 'id': return '<td class="small mono">' + esc(s.id) + '</td>';
    }
    return '<td></td>';
  }

  function renderSessoes() {
    const rows = sessionRows();
    const cols = visibleCols();
    const projects = state.data.projects.slice().sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
    const sources = [...new Set(state.data.sessions.map(s => s.source))].sort();
    const editMode = state.sessions.editMode;
    const headCells = cols.map(sessionHeadCell).join('') + '<th></th>';
    const body = rows.map(s => '<tr>' + cols.map(k => sessionCell(s, k)).join('') +
      '<td class="actions">' +
      '<button class="btn mini link" data-action="open-session" data-id="' + esc(s.id) + '" title="Continuar a sessão no OpenCode (nova janela de terminal)">Continuar ↗</button>' +
      '<button class="btn mini" data-action="copy-session-path" data-id="' + esc(s.id) + '">Copiar caminho</button>' +
      (editMode
        ? '<button class="btn mini" data-action="sess-edit" data-id="' + esc(s.id) + '">Editar</button>' +
          '<button class="btn mini" data-action="sess-duplicate" data-id="' + esc(s.id) + '" title="Duplicar sessão existente (registro + conversa)">Duplicar</button>' +
          '<button class="btn mini" data-action="sess-move" data-id="' + esc(s.id) + '" title="Transferir sessão de projeto">Transferir…</button>' +
          '<button class="btn mini danger" data-action="sess-delete" data-id="' + esc(s.id) + '" title="Deletar a sessão atual (irreversível)">Excluir</button>'
        : '') +
      '</td></tr>').join('');

    const actions =
      (editMode ? '<button class="btn primary" data-action="sess-new">Nova sessão vazia</button>' : '') +
      '<button class="btn' + (editMode ? '' : ' primary') + '" data-action="sess-edit-toggle">' + (editMode ? 'Concluir edição' : 'Editar sessões') + '</button>' +
      '<button class="btn" data-action="export-sessions">Exportar CSV</button>';

    return head('Sessões', 'Sessões recentes lidas do banco do OpenCode.', actions) +
      (editMode ? '<div class="warn"><strong>Edição ligada.</strong> As ações gravam direto nas tabelas <code>session_v2</code> (+ espelho <code>session</code> v1) do <code>opencode.db</code>. ' +
        'Duplicar copia registro + conversa; excluir é <strong>irreversível</strong> (cascata); transferir muda <code>project_id</code>/<code>directory</code>/<code>path</code>. Faça backup; o OpenCode pode estar escrevendo ao mesmo tempo.</div>' : '') +
      '<div class="card"><div class="filters">' +
      '<input id="session-filter" placeholder="Buscar por título, projeto, caminho ou ID..." value="' + esc(state.sessions.q) + '">' +
      '<select id="session-project"><option value="">Todos os projetos</option>' + projects.map(p =>
        '<option value="' + esc(p.key) + '"' + (state.sessions.project === p.key ? ' selected' : '') + '>' + esc(p.name) + '</option>').join('') + '</select>' +
      '<select id="session-source"><option value="">Todas as origens</option>' + sources.map(x =>
        '<option' + (state.sessions.source === x ? ' selected' : '') + '>' + esc(x) + '</option>').join('') + '</select>' +
      '<div class="cols-wrap">' +
      '<button class="btn" data-action="toggle-cols">Colunas ▾</button>' +
      (state.sessions.colsOpen ? colsMenu() : '') +
      '</div>' +
      '<span class="muted small">' + rows.length + ' de ' + state.data.sessions.length + ' sessões</span>' +
      '</div><div class="table-scroll"><table><thead><tr>' + headCells + '</tr></thead><tbody>' +
      (body || '<tr><td colspan="' + (cols.length + 1) + '" class="center muted">Nenhuma sessão encontrada.</td></tr>') +
      '</tbody></table></div></div>';
  }

  /* ---------- Banco OpenCode ---------- */

  function renderBanco() {
    const d = state.db;
    const header = head('Banco OpenCode', 'Tabelas do opencode.db — consulta e edição direta dos registros.',
      '<button class="btn" data-action="db-reload">Recarregar tabelas</button>');

    if (!d.tables) {
      return header + '<div class="card"><p class="muted">' + esc(d.error || 'Carregando tabelas...') + '</p></div>';
    }

    const list = d.tables.map(t =>
      '<button class="db-table' + (t.name === d.table ? ' active' : '') + '" data-action="db-table" data-name="' + esc(t.name) + '">' +
      '<span>' + esc(t.name) + '</span><small>' + (t.rows == null ? '—' : Number(t.rows).toLocaleString('pt-BR')) + '</small></button>').join('');

    let content = '<div class="card"><p class="muted">Selecione uma tabela à esquerda.</p></div>';
    const data = d.data;
    if (data && data.table === d.table) {
      const order = d.order || data.pk[0] || (data.columns[0] && data.columns[0].name);
      const headCells = data.columns.map(c => {
        const active = order === c.name;
        const ind = active ? (d.dir === 'asc' ? '▲' : '▼') : '';
        return '<th class="sortable" data-action="db-sort" data-col="' + esc(c.name) + '">' +
          esc(c.name) + ' <small class="col-type">' + esc(c.type || '') + '</small> <span class="sort-ind">' + ind + '</span></th>';
      }).join('');

      const rows = data.rows.map(r => '<tr>' + data.columns.map(c =>
        dbCell(r, c, data.truncated.includes(c.name))).join('') +
        '<td class="actions">' +
        '<button class="btn mini" data-action="db-edit" data-key="' + esc(JSON.stringify(r.__key)) + '">Editar</button>' +
        '<button class="btn mini danger" data-action="db-delete" data-key="' + esc(JSON.stringify(r.__key)) + '">Excluir</button>' +
        '</td></tr>').join('');

      const from = data.total ? data.offset + 1 : 0;
      const to = Math.min(data.offset + data.limit, data.total);
      content = '<div class="card">' +
        '<div class="warn">As alterações são gravadas direto no banco do OpenCode. Faça backup antes de editar dados importantes.</div>' +
        '<div class="filters">' +
        '<input id="db-search" placeholder="Filtrar registros (campos grandes exigem busca profunda)..." value="' + esc(d.q) + '">' +
        '<label class="check"><input type="checkbox" id="db-deep"' + (d.deep ? ' checked' : '') + '> Busca profunda</label>' +
        '<select id="db-limit">' + [25, 50, 100, 200].map(n =>
          '<option value="' + n + '"' + (n === d.limit ? ' selected' : '') + '>' + n + ' por página</option>').join('') + '</select>' +
        '<button class="btn primary" data-action="db-new">Novo registro</button>' +
        '<span class="muted small">' + from + '–' + to + ' de ' + Number(data.total).toLocaleString('pt-BR') + '</span>' +
        '<span class="spacer"></span>' +
        '<button class="btn mini" data-action="db-page" data-step="-1"' + (d.offset === 0 ? ' disabled' : '') + '>◀ Anterior</button>' +
        '<button class="btn mini" data-action="db-page" data-step="1"' + (data.offset + data.limit >= data.total ? ' disabled' : '') + '>Próxima ▶</button>' +
        '</div>' +
        '<div class="table-scroll"><table class="db-grid"><thead><tr>' + headCells + '<th></th></tr></thead><tbody>' +
        (rows || '<tr><td colspan="' + (data.columns.length + 1) + '" class="center muted">Nenhum registro.</td></tr>') +
        '</tbody></table></div></div>';
    }

    return header + '<div class="db-layout">' +
      '<div class="db-tables">' + list + '</div>' +
      '<div class="db-content">' + content + '</div></div>';
  }

  function dbCell(row, col, truncated) {
    const v = row[col.name];
    if (v === null || v === undefined) return '<td class="cell"><span class="muted">NULL</span></td>';
    const text = String(v) + (truncated ? '…' : '');
    return '<td class="cell"><span title="' + esc(String(v).slice(0, 300)) + '">' + esc(text) + '</span></td>';
  }

  function dbForm(columns, row, mode) {
    return '<div class="form-grid">' + columns.map(c => {
      const val = row ? row[c.name] : null;
      const isPk = c.pk > 0;
      const ro = mode === 'edit' && isPk;
      const label = esc(c.name) + ' <small class="col-type">' + esc(c.type || '') + (isPk ? ' PK' : '') + (c.notnull ? ' NOT NULL' : '') + '</small>';
      const attrs = 'name="' + esc(c.name) + '"' + (ro ? ' disabled' : '');
      if (/BLOB/i.test(c.type)) {
        return '<div class="field full"><label>' + label + '</label><input value="(blob — não editável)" disabled></div>';
      }
      const text = val == null ? '' : String(val);
      if (text.length > 200000) {
        return '<div class="field full"><label>' + label + '</label><textarea rows="3" disabled>Conteúdo muito grande (' + text.length + ' caracteres) — edição bloqueada.</textarea></div>';
      }
      if (/TEXT|CLOB|JSON/i.test(c.type) && (text.length > 60 || text.includes('\n'))) {
        return '<div class="field full"><label>' + label + '</label><textarea ' + attrs + ' rows="5">' + esc(text) + '</textarea></div>';
      }
      const type = /INT|REAL|NUM|FLOA|DOUB/i.test(c.type) ? 'number' : 'text';
      return '<div class="field"><label>' + label + '</label><input type="' + type + '" ' + attrs + ' value="' + esc(text) + '"></div>';
    }).join('') + '</div>';
  }

  async function loadTables() {
    if (state.db.loading) return;
    state.db.loading = true;
    state.db.error = '';
    const r = await api('/opencode/tables');
    state.db.loading = false;
    if (!r.ok) {
      state.db.error = (r.data && r.data.error) || 'Falha ao ler as tabelas.';
      render();
      return;
    }
    state.db.tables = r.data.tables;
    if (!state.db.table || !state.db.tables.some(t => t.name === state.db.table)) {
      state.db.table = state.db.tables.length ? state.db.tables[0].name : '';
      if (state.db.table) {
        await loadRows();
        return;
      }
    }
    render();
  }

  async function loadRows() {
    if (!state.db.table) return;
    state.db.loading = true;
    state.db.error = '';
    const params = new URLSearchParams({
      name: state.db.table,
      limit: String(state.db.limit),
      offset: String(state.db.offset),
      dir: state.db.dir
    });
    if (state.db.q) params.set('q', state.db.q);
    if (state.db.order) params.set('order', state.db.order);
    if (state.db.deep) params.set('deep', '1');
    const r = await api('/opencode/table?' + params.toString());
    state.db.loading = false;
    if (!r.ok) {
      state.db.error = (r.data && r.data.error) || 'Falha ao consultar a tabela.';
      render();
      return;
    }
    state.db.data = r.data;
    render();
  }

  async function refreshTables() {
    const r = await api('/opencode/tables');
    if (r.ok) state.db.tables = r.data.tables;
  }

  async function openRowEditor(mode, key) {
    const table = state.db.table;
    let payload;
    if (mode === 'edit') {
      const q = '/opencode/row?name=' + encodeURIComponent(table) + '&pk=' + encodeURIComponent(JSON.stringify(key));
      const r = await api(q);
      if (!r.ok) { toast((r.data && r.data.error) || 'Falha ao carregar o registro.', 'error'); return; }
      payload = r.data;
    } else {
      if (!state.db.data) return;
      payload = { columns: state.db.data.columns, row: {}, key: null };
    }

    const body = '<div class="warn">Gravação direta em ' + esc(table) + '. Confirme antes de salvar.</div>' +
      dbForm(payload.columns, payload.row, mode);

    modal((mode === 'edit' ? 'Editar registro — ' : 'Novo registro — ') + table, body, async (values) => {
      const r = mode === 'edit'
        ? await api('/opencode/row', { method: 'PUT', body: JSON.stringify({ table, pk: payload.key, values }) })
        : await api('/opencode/row', { method: 'POST', body: JSON.stringify({ table, values }) });
      if (!r.ok) { toast((r.data && r.data.error) || 'Falha ao salvar o registro.', 'error'); return false; }
      toast('Registro salvo.');
      await refreshTables();
      await loadRows();
    }, { okLabel: mode === 'edit' ? 'Salvar alterações' : 'Inserir' });
  }

  /* ---------- Configurações ---------- */

  function renderConfig() {
    const c = state.data.config;
    return head('Configurações', 'Parâmetros da sincronização com o OpenCode.') +
      '<div class="card"><div class="form-grid">' +
      '<div class="field full"><label>Banco do OpenCode</label><input id="cfg-db" value="' + esc(c.opencodeDb) + '"></div>' +
      '<div class="field"><label>Intervalo de sincronização (segundos)</label><input id="cfg-interval" type="number" min="15" value="' + esc(c.syncInterval) + '"></div>' +
      '</div><div class="actions"><button class="btn primary" data-action="save-config">Salvar</button>' +
      '<button class="btn" data-action="sync">Sincronizar agora</button></div></div>';
  }

  /* ---------- Admin/Deploy ---------- */

  const DEFAULT_DEPLOY_REMOTE = 'https://github.com/linkportal/VFP';

  function renderAdminDeploy() {
    const a = state.admin;
    const st = a.deployStatus;
    const appRoot = st && st.appRoot ? st.appRoot : '';
    const header = head('Admin/Deploy', 'Publicar código no GitHub sem abrir o terminal — mesmo padrão do projeto Motos02.',
      '<button class="btn" data-action="admin-refresh">Atualizar</button>');

    const projects = (a.projects || []).slice().sort((x, y) => String(x.name).localeCompare(String(y.name), 'pt-BR'));
    const cwd = a.cwd || appRoot;
    const projOpts =
      '<option value="' + esc(appRoot) + '"' + (cwd === appRoot ? ' selected' : '') + '>Este app (VFP04)</option>' +
      projects.filter(p => p.directory && p.directory !== appRoot).map(p =>
        '<option value="' + esc(p.directory) + '"' + (cwd === p.directory ? ' selected' : '') + '>' + esc(p.name) + ' — ' + esc(p.directory) + '</option>').join('');

    const statusBlock = !st ? '<p class="muted">Carregando status do git...</p>'
      : !st.isRepo
        ? '<p class="muted">A pasta ainda não é um repositório git. Ao publicar, o app executa <code>git init</code> automaticamente.</p>'
        : '<p class="small">Branch <strong>' + esc(st.branch) + '</strong>' +
          (st.remote ? ' · remote <code>' + esc(st.remote) + '</code>' : ' · sem remote') +
          ' · ' + (st.clean ? 'nada a commitar' : st.changes.length + ' alteração(ões)') +
          (st.ahead != null ? ' · ahead ' + st.ahead + ' / behind ' + st.behind : '') + '</p>' +
          (st.lastCommit ? '<p class="small muted">Último commit: <code>' + esc(st.lastCommit.short) + '</code> ' + esc(st.lastCommit.subject) + ' — ' + esc(st.lastCommit.author) + ' · ' + esc(st.lastCommit.date) + '</p>' : '') +
          (st.changes.length ? '<details class="precautions"><summary>Alterações pendentes (' + st.changes.length + ')</summary><ul class="small mono">' +
            st.changes.slice(0, 50).map(c => '<li>' + esc(c.status) + ' ' + esc(c.path) + '</li>').join('') + '</ul></details>' : '');

    return header +
      '<div class="warn"><strong>Publica o código no GitHub.</strong> Não faz force push. ' +
      '<code>.env</code>, <code>.deploy-token*</code>, <code>node_modules</code>, <code>data/</code>, <code>backups/</code>, <code>_Bak</code>, segredos e logs ficam fora (`.gitignore`). ' +
      'Autenticação pelo <strong>Git Credential Manager</strong> já gravado; se o push falhar, rode <code>git push</code> uma vez no terminal. ' +
      'Banco do OpenCode nesta máquina: <code>' + esc((st && st.opencodeDb) || (state.data.config && state.data.config.opencodeDb) || '') + '</code> (não é alterado por deploy).</div>' +

      '<div class="card"><h2>Publicar</h2><div class="form-grid">' +
      '<div class="field full"><label>Projeto (pasta)</label><select id="adm-cwd">' + projOpts + '</select></div>' +
      '<div class="field full"><label>Repositório no GitHub (remote origin)</label><input id="adm-remote" value="' + esc(a.remoteUrl || DEFAULT_DEPLOY_REMOTE) + '"></div>' +
      '<div class="field full"><label>Mensagem do commit</label><input id="adm-message" value="' + esc(a.message || 'Deploy via painel Admin/Deploy') + '"></div>' +
      '</div><div class="actions">' +
      '<button class="btn primary" data-action="admin-deploy"' + (a.busy ? ' disabled' : '') + '>' + (a.busy ? 'Publicando...' : 'Publicar no GitHub') + '</button>' +
      '</div></div>' +

      '<div class="card"><h2>Status git</h2>' + statusBlock + '</div>' +

      '<div class="card"><h2>Como funciona</h2><ol class="small">' +
      '<li><code>git add -A</code> (tudo que não está no <code>.gitignore</code>);</li>' +
      '<li><code>git commit -m "mensagem"</code> só se houver algo novo;</li>' +
      '<li><code>git push origin HEAD</code> (sem force); inicializa repo + remote se preciso.</li></ol>' +
      '<p class="small muted">Este projeto (VFP04, app <strong>vfp</strong>) publica em <code>' + esc(DEFAULT_DEPLOY_REMOTE) + '</code> e, por ser o painel que lista todos os projetos, pode publicar <strong>qualquer outro projeto</strong> acima no remote dele.</p></div>';
  }

  /* ---------- Admin/Backup ---------- */

  function renderAdminBackup() {
    const a = state.admin;
    const b = a.backups;
    const header = head('Admin/Backup', 'Backup automatizado do código (.zip) e do banco de dados (SQLite online) — nada abre terminal.',
      '<button class="btn" data-action="admin-refresh">Atualizar</button>');

    const list = (title, items, dir) => '<div class="card"><h2>' + title + '</h2>' +
      (items && items.length
        ? '<div class="table-scroll"><table><thead><tr><th>Arquivo</th><th>Tamanho</th><th>Criado</th></tr></thead><tbody>' +
          items.slice(0, 50).map(x => '<tr><td class="mono small">' + esc(x.name) + '</td><td>' + (x.size / 1024).toFixed(1) + ' KB</td><td class="small muted">' + esc(date(new Date(x.createdAt).getTime())) + '</td></tr>').join('') +
          '</tbody></table></div>'
        : '<p class="muted">Nenhum backup ainda.</p>') +
      (dir ? '<p class="small muted mono">' + esc(dir) + '</p>' : '') + '</div>';

    return header +
      '<div class="warn"><strong>Backup local.</strong> ' +
      'Código → <code>backups/code/*.zip</code> (exclui <code>node_modules</code>, <code>.git</code>, <code>_Bak</code>, <code>backups</code>, <code>data</code>, <code>.env</code>, <code>.deploy-token</code>, logs, <code>*.db</code>); ' +
      'banco → <code>backups/db/*.db</code> via <code>VACUUM INTO</code> (cópia consistente mesmo com o app rodando; <code>PRAGMA integrity_check</code> verificado); mantém os <strong>30</strong> mais recentes. ' +
      'Bancos incluídos: VFP <code>' + esc((b && b.vfpDb) || 'data/vfp.db') + '</code>' +
      ((b && b.opencodeDb) ? ' + OpenCode nesta máquina <code>' + esc(b.opencodeDb) + '</code>' : '') + '. ' +
      'O vínculo do banco do OpenCode fica local (<em>Configurações → Banco do OpenCode</em>); não é alterado.</div>' +

      '<div class="card"><h2>Fazer backup</h2><div class="actions">' +
      '<button class="btn primary" data-action="admin-backup-all"' + (a.busy ? ' disabled' : '') + '>Backup tudo (código + banco)</button>' +
      '<button class="btn" data-action="admin-backup-code"' + (a.busy ? ' disabled' : '') + '>Backup do código (.zip)</button>' +
      '<button class="btn" data-action="admin-backup-db"' + (a.busy ? ' disabled' : '') + '>Backup do banco de dados</button>' +
      '</div><p class="small muted">Código e bancos desta máquina; banco do OpenCode pode levar tempo (é grande).</p></div>' +

      list('Código (.zip)', b && b.code, b && b.codeDir) +
      list('Banco de dados (.db)', b && b.db, b && b.dbDir);
  }

  async function loadAdminDeploy() {
    const a = state.admin;
    const st = await api('/admin/deploy/status' + (a.cwd ? '?cwd=' + encodeURIComponent(a.cwd) : ''));
    if (st.ok) a.deployStatus = st.data;
    const pj = await api('/projects');
    if (pj.ok) a.projects = pj.data.projects || [];
    render();
  }

  async function loadAdminBackups() {
    const r = await api('/admin/backups');
    if (r.ok) state.admin.backups = r.data;
    render();
  }

  /* ---------- Render ---------- */

  function render() {
    if (!state.data) return;
    document.querySelectorAll('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.tab === state.tab));
    const views = {
      painel: renderPainel, projetos: renderProjetos, portas: renderPortas,
      sessoes: renderSessoes, banco: renderBanco, projsessoes: renderMs, config: renderConfig,
      admindeploy: renderAdminDeploy, adminbackup: renderAdminBackup
    };
    document.getElementById('view').innerHTML = views[state.tab]();
    const status = document.getElementById('sync-status');
    status.textContent = 'Última sync: ' + date(state.data.stats.lastSync);
    status.classList.remove('error');
    document.getElementById('db-info').textContent = 'OpenCode: ' + state.data.config.opencodeDb;

    const filter = document.getElementById('filter');
    if (filter) {
      filter.addEventListener('input', e => {
        state.filter = e.target.value;
        focusAfterRender = 'filter';
        render();
      });
    }
    const statusFilter = document.getElementById('status-filter');
    if (statusFilter) statusFilter.addEventListener('change', e => { state.status = e.target.value; render(); });

    const sessionFilter = document.getElementById('session-filter');
    if (sessionFilter) {
      sessionFilter.addEventListener('input', e => {
        state.sessions.q = e.target.value;
        focusAfterRender = 'session-filter';
        render();
      });
    }
    const sessionProject = document.getElementById('session-project');
    if (sessionProject) sessionProject.addEventListener('change', e => { state.sessions.project = e.target.value; render(); });
    const sessionSource = document.getElementById('session-source');
    if (sessionSource) sessionSource.addEventListener('change', e => { state.sessions.source = e.target.value; render(); });

    const dbSearch = document.getElementById('db-search');
    if (dbSearch) {
      dbSearch.addEventListener('input', e => {
        state.db.q = e.target.value;
        clearTimeout(state.db.timer);
        state.db.timer = setTimeout(() => {
          state.db.offset = 0;
          focusAfterRender = 'db-search';
          loadRows();
        }, 350);
      });
    }
    const dbLimit = document.getElementById('db-limit');
    if (dbLimit) dbLimit.addEventListener('change', e => {
      state.db.limit = Number(e.target.value) || 50;
      state.db.offset = 0;
      loadRows();
    });
    const dbDeep = document.getElementById('db-deep');
    if (dbDeep) dbDeep.addEventListener('change', e => {
      state.db.deep = e.target.checked;
      state.db.offset = 0;
      focusAfterRender = 'db-search';
      loadRows();
    });

    if (state.tab === 'projsessoes') wireMs();

    if (focusAfterRender) {
      const el = document.getElementById(focusAfterRender);
      focusAfterRender = null;
      if (el) {
        el.focus();
        if (el.setSelectionRange) {
          try { el.setSelectionRange(el.value.length, el.value.length); } catch (e) { /* não suportado */ }
        }
      }
    }
  }

  /* ---------- Mestre-detalhe: projetos + sessões ---------- */

  function renderMs() {
    const m = state.ms;
    const header = head('Projetos + Sessões', 'Mestre-detalhe no opencode.db — projetos e suas sessões.',
      '<button class="btn primary" data-action="ms-new">Novo projeto</button>' +
      '<button class="btn" data-action="ms-export-csv">Exportar CSV</button>');

    if (!m.projects) {
      return header + '<div class="card"><p class="muted">' + esc(m.error || 'Carregando projetos...') + '</p></div>';
    }

    /* ---- mestre ---- */
    const term = m.filter.trim().toLowerCase();
    let list = m.projects.filter(p => !term || [p.displayName, p.name, p.worktree, p.id, p.vcs]
      .some(v => String(v || '').toLowerCase().includes(term)));
    const ps = m.projectSort, pmul = m.projectDir === 'asc' ? 1 : -1;
    list = list.slice().sort((a, b) => {
      const av = a[ps], bv = b[ps];
      if (typeof av === 'number' || typeof bv === 'number') return ((Number(av) || 0) - (Number(bv) || 0)) * pmul;
      return String(av || '').localeCompare(String(bv || ''), 'pt-BR') * pmul;
    });

    const masterRows = list.map(p => {
      const sel = p.id === m.selectedId ? ' class="selected"' : '';
      return '<tr' + sel + ' data-action="ms-select" data-id="' + esc(p.id) + '">' +
        '<td><strong>' + esc(p.displayName) + '</strong>' + (p.name ? '<small class="mono">' + esc(p.id) + '</small>' : '<small class="mono">' + esc(p.id) + '</small>') + '</td>' +
        '<td class="small mono">' + esc(p.worktree) + '</td>' +
        '<td class="num">' + p.sessionCount + '</td>' +
        '<td class="num">' + p.directoryCount + '</td>' +
        '<td class="small">' + esc(p.vcs || '—') + '</td>' +
        '<td>' + (p.existsOnDisk ? '<span class="badge green">sim</span>' : '<span class="badge red">não</span>') + '</td>' +
        '<td>' + (p.isGit ? '<span class="badge green">git</span>' : '<span class="muted">—</span>') + '</td></tr>';
    }).join('');

    const selected = m.projects.find(p => p.id === m.selectedId) || null;

    const masterCard = '<div class="card"><div class="filters">' +
      '<input id="ms-filter" placeholder="Buscar projeto por nome, pasta ou id..." value="' + esc(m.filter) + '">' +
      '<span class="muted small">' + list.length + ' de ' + m.projects.length + ' projetos</span></div>' +
      '<div class="table-scroll"><table class="ms-grid"><thead><tr>' +
      '<th class="sortable" data-action="ms-sort-project" data-col="displayName">Projeto <span class="sort-ind">' + sortInd(ps, pmul, 'displayName') + '</span></th>' +
      '<th class="sortable" data-action="ms-sort-project" data-col="worktree">Pasta nesta máquina <span class="sort-ind">' + sortInd(ps, pmul, 'worktree') + '</span></th>' +
      '<th class="sortable num" data-action="ms-sort-project" data-col="sessionCount">Sessões <span class="sort-ind">' + sortInd(ps, pmul, 'sessionCount') + '</span></th>' +
      '<th class="num">Dirs</th><th>VCS</th><th>Pasta</th><th>Git</th></tr></thead><tbody>' +
      (masterRows || '<tr><td colspan="7" class="center muted">Nenhum projeto.</td></tr>') +
      '</tbody></table></div></div>';

    /* ---- escravo ---- */
    let detail;
    if (!selected) {
      detail = '<div class="card"><p class="muted">Selecione um projeto à esquerda.</p></div>';
    } else {
      const sessions = (m.sessions || []).slice();
      const st = m.sessionFilter.trim().toLowerCase();
      let rows = sessions.filter(s => !st || [s.title, s.id, s.directory, s.slug, s.agent, s.model]
        .some(v => String(v || '').toLowerCase().includes(st)));
      const ss = m.sessionSort, smul = m.sessionDir === 'asc' ? 1 : -1;
      rows.sort((a, b) => {
        const av = a[ss], bv = b[ss];
        if (typeof av === 'number' || typeof bv === 'number') return ((Number(av) || 0) - (Number(bv) || 0)) * smul;
        return String(av || '').localeCompare(String(bv || ''), 'pt-BR') * smul;
      });

      const srows = rows.map(s => '<tr>' +
        '<td><strong>' + esc(s.title) + '</strong><small class="mono">' + esc(s.id) + '</small></td>' +
        '<td class="small muted">' + date(s.time_updated) + '</td>' +
        '<td class="small muted">' + date(s.time_created) + '</td>' +
        '<td class="small mono">' + esc(s.directory) + '</td>' +
        '<td class="small mono">' + esc(s.path || '') + '</td>' +
        '<td class="small">' + (s.inV1 ? '<span class="badge blue">v1+v2</span>' : '<span class="badge">v2</span>') + '</td>' +
        '<td class="small">' + (s.time_archived ? '<span class="badge gray">arquivada</span>' : '') + (s.existsOnDisk ? '' : '<span class="badge red">pasta ausente</span>') + '</td>' +
        '<td class="actions"><button class="btn mini" data-action="ms-move" data-id="' + esc(s.id) + '" title="Mudar a sessão de projeto com todas as precauções">Mudar sessão…</button></td></tr>').join('');

      const canDelete = true;
      detail = '<div class="card">' +
        '<div class="page-head"><div><h2>' + esc(selected.displayName) + '</h2>' +
        '<p class="sub small mono">' + esc(selected.worktree) + ' · <span class="muted">' + esc(selected.id) + '</span></p></div>' +
        '<div class="actions">' +
        '<button class="btn" data-action="ms-edit">Editar projeto</button>' +
        '<button class="btn" data-action="ms-duplicate">Duplicar projeto</button>' +
        '<button class="btn" data-action="ms-locate">Localizar pasta…</button>' +
        '<button class="btn" data-action="ms-refresh">Atualizar</button></div></div>' +

        '<p class="small muted">' + selected.sessionsV2 + ' sessão(ões) em session_v2 · ' + selected.sessionsV1 + ' em session (v1) · ' +
        selected.directoryCount + ' diretório(s) · ' + (selected.existsOnDisk ? 'pasta existe' : 'pasta NÃO existe nesta máquina') + '</p>' +

        '<div class="filters"><input id="ms-session-filter" placeholder="Buscar sessão..." value="' + esc(m.sessionFilter) + '">' +
        '<span class="muted small">' + rows.length + ' de ' + sessions.length + ' sessões</span></div>' +

        '<div class="table-scroll"><table class="ms-grid"><thead><tr>' +
        '<th class="sortable" data-action="ms-sort-session" data-col="title">Sessão <span class="sort-ind">' + sortInd(ss, smul, 'title') + '</span></th>' +
        '<th class="sortable" data-action="ms-sort-session" data-col="time_updated">Atualizada <span class="sort-ind">' + sortInd(ss, smul, 'time_updated') + '</span></th>' +
        '<th class="sortable" data-action="ms-sort-session" data-col="time_created">Criada <span class="sort-ind">' + sortInd(ss, smul, 'time_created') + '</span></th>' +
        '<th>Pasta da sessão</th><th>path</th><th>Tabelas</th><th></th><th></th></tr></thead><tbody>' +
        (srows || '<tr><td colspan="8" class="center muted">Nenhuma sessão neste projeto.</td></tr>') +
        '</tbody></table></div></div>';
    }

    return header + '<div class="warn">Edita o <strong>opencode.db</strong> (OpenCode v2, rodando nesta máquina). ' +
      'Faça backup. Veja as <strong>precauções</strong> antes de mover sessões ou excluir projetos.</div>' +
      '<div class="ms-layout">' + masterCard + '<div class="ms-detail">' + detail + '</div></div>';
  }

  function sortInd(active, mul, key) { return active === key ? (mul === 1 ? '▲' : '▼') : ''; }

  async function loadMsProjects() {
    state.ms.loading = true; state.ms.error = '';
    const r = await api('/ms/projects');
    state.ms.loading = false;
    if (!r.ok) { state.ms.error = (r.data && r.data.error) || 'Falha ao ler projetos.'; render(); return; }
    state.ms.projects = r.data.projects;
    if (!state.ms.selectedId && state.ms.projects.length) state.ms.selectedId = state.ms.projects[0].id;
    if (state.ms.selectedId && !state.ms.projects.some(p => p.id === state.ms.selectedId)) state.ms.selectedId = null;
    render();
    if (state.ms.selectedId) await loadMsSessions(state.ms.selectedId);
  }

  async function loadMsSessions(projectId) {
    const r = await api('/ms/projects/' + encodeURIComponent(projectId) + '/sessions');
    if (!r.ok) { toast((r.data && r.data.error) || 'Falha ao ler sessões.', 'error'); return; }
    if (state.ms.selectedId === projectId) { state.ms.sessions = r.data.sessions; render(); }
  }

  async function loadMsPrecautions() {
    if (state.ms.precautions) return state.ms.precautions;
    const r = await api('/ms/precautions');
    state.ms.precautions = r.ok ? r.data.precautions : [];
    return state.ms.precautions;
  }

  /* ---------- Modal ---------- */

  function wireMs() {
    const f = document.getElementById('ms-filter');
    if (f) f.addEventListener('input', e => { state.ms.filter = e.target.value; focusAfterRender = 'ms-filter'; render(); });
    const sf = document.getElementById('ms-session-filter');
    if (sf) sf.addEventListener('input', e => { state.ms.sessionFilter = e.target.value; focusAfterRender = 'ms-session-filter'; render(); });
  }

  function modal(title, body, onSubmit, opts) {
    opts = opts || {};
    const root = document.getElementById('modal-root');
    root.innerHTML = '<div class="modal-back"><div class="modal"><h2>' + esc(title) + '</h2><form>' + body +
      '<div class="modal-actions"><button type="button" class="btn" data-close>Cancelar</button>' +
      '<button type="submit" class="btn ' + (opts.danger ? 'danger solid' : 'primary') + '">' + esc(opts.okLabel || 'Salvar') + '</button></div></form></div></div>';
    const close = () => { root.innerHTML = ''; };
    root.querySelector('[data-close]').onclick = close;
    root.querySelector('.modal-back').onclick = e => { if (e.target.classList.contains('modal-back')) close(); };
    root.querySelector('form').onsubmit = async e => {
      e.preventDefault();
      const payload = {};
      new FormData(e.target).forEach((v, k) => { payload[k] = v; });
      if (payload.port) payload.port = Number(payload.port);
      const ok = await onSubmit(payload, close);
      if (ok !== false) close();
    };
    const first = root.querySelector('input:not([disabled]), select, textarea:not([disabled])');
    if (first) first.focus();
  }

  /* ---------- Editor de projeto (opencode.db `project`) ---------- */

  const PROJECT_EDIT_FIELDS = [
    { key: 'name', label: 'Nome (name)', type: 'text', full: false, hint: 'vazio = usa o último pedaço da pasta' },
    { key: 'worktree', label: 'Pasta do projeto nesta máquina (worktree)', type: 'text', full: true, required: true },
    { key: 'vcs', label: 'VCS', type: 'text', hint: 'ex.: git' },
    { key: 'icon_color', label: 'Cor do ícone', type: 'text' },
    { key: 'icon_url', label: 'URL do ícone (data URI ou caminho)', type: 'text', full: true },
    { key: 'icon_url_override', label: 'Sobrescrever URL do ícone', type: 'text', full: true },
    { key: 'sandboxes', label: 'sandboxes (JSON)', type: 'text', full: true },
    { key: 'commands', label: 'commands (JSON, opcional)', type: 'text', full: true },
    { key: 'time_created', label: 'time_created (epoch ms)', type: 'number' },
    { key: 'time_updated', label: 'time_updated (epoch ms)', type: 'number' },
    { key: 'time_initialized', label: 'time_initialized (epoch ms, opcional)', type: 'number' },
    { key: 'time_active', label: 'time_active (epoch ms)', type: 'number' },
    { key: 'time_archived', label: 'time_archived (epoch ms, opcional)', type: 'number' }
  ];

  function openProjectEditor(project, mode) {
    const p = project || {};
    const isEdit = mode === 'edit';
    const fields = PROJECT_EDIT_FIELDS.map(f => {
      let v = p[f.key];
      if (f.key === 'sandboxes' && (v === undefined || v === null || v === '')) v = '[]';
      const val = v == null ? '' : v;
      const hint = f.hint ? '<small class="hint">' + esc(f.hint) + '</small>' : '';
      const attrs = 'name="' + f.key + '"' + (f.required ? ' required' : '');
      const input = '<input type="' + f.type + '" ' + attrs + ' value="' + esc(val) + '">';
      const extra = f.key === 'worktree'
        ? '<div class="row"><button type="button" class="btn mini" data-action="ms-pick-folder">Procurar pasta nesta máquina…</button>' +
          '<button type="button" class="btn mini" data-action="ms-check-path">Verificar pasta</button></div><div id="ms-path-check" class="small muted"></div>'
        : '';
      return '<div class="field' + (f.full ? ' full' : '') + '"><label>' + esc(f.label) + '</label>' + input + hint + extra + '</div>';
    }).join('');

    const idField = '<div class="field full"><label>id</label><input value="' + esc(p.id || '') + '" disabled>' +
      (isEdit ? '' : '<input type="hidden" name="id" value=""><small class="hint">deixe vazio para gerar id automático</small>') + '</div>';

    const risk = isEdit
      ? '<fieldset class="risk"><legend>Área de Risco</legend>' +
        '<p class="small">Excluir <strong>' + esc(p.name || p.worktree) + '</strong> é <strong>irreversível</strong>. ' +
        'A tabela <code>project</code> tem <code>ON DELETE CASCADE</code>: todas as sessões do projeto (<strong>session</strong> v1 + <strong>session_v2</strong>) são apagadas, ' +
        'e em cadeia <strong>message, part, todo, instruction_*, session_*</strong>. Antes de excluir, reassocie as sessões a outro projeto. ' +
        'Nada no disco é apagado. Faça backup e reinicie o OpenCode depois.</p>' +
        '<button type="button" class="btn danger" data-action="ms-risk-delete" data-id="' + esc(p.id) + '">Excluir projeto…</button></fieldset>'
      : '';

    modal(isEdit ? 'Editar projeto — ' + (p.name || p.worktree || '') : 'Novo projeto',
      '<p class="warn small">Grava na tabela <code>project</code> do opencode.db. OpenCode rodando; backup recomendado.</p>' +
      idField + '<div class="form-grid">' + fields + '</div>' + risk,
      async (values) => {
        const payload = {};
        for (const f of PROJECT_EDIT_FIELDS) {
          const v = values[f.key];
          if (v === undefined || v === null) continue;
          if (f.type === 'number') { payload[f.key] = v === '' ? null : Number(v); }
          else payload[f.key] = v;
        }
        if (!isEdit && values.id) payload.id = values.id;
        const r = isEdit
          ? await api('/ms/projects/' + encodeURIComponent(p.id), { method: 'PUT', body: JSON.stringify(payload) })
          : await api('/ms/projects', { method: 'POST', body: JSON.stringify(payload) });
        if (!r.ok) { toast((r.data && r.data.error) || 'Falha ao salvar projeto.', 'error'); return false; }
        toast(isEdit ? 'Projeto atualizado.' : 'Projeto criado.');
        await loadMsProjects();
      },
      { okLabel: isEdit ? 'Salvar alterações' : 'Criar projeto' });
  }

  /* ---------- Editor para localizar o projeto nesta máquina ---------- */

  async function openFolderPicker(current, onPick) {
    const root = document.getElementById('fs-root');
    root.innerHTML = '<div class="modal-back"><div class="modal wide"><h2>Localizar projeto nesta máquina</h2>' +
      '<div class="fs-current"><label>Caminho atual</label><input id="fs-current" value="' + esc(current || '') + '">' +
      '<div class="row"><button type="button" class="btn mini" data-fs="go">Ir</button>' +
      '<button type="button" class="btn mini" data-fs="check">Verificar</button></div></div>' +
      '<div id="fs-check" class="small muted"></div>' +
      '<div class="fs-list" id="fs-list"><p class="muted">Carregando...</p></div>' +
      '<div class="modal-actions"><button type="button" class="btn" data-fs="close">Cancelar</button>' +
      '<button type="button" class="btn primary" data-fs="pick">Usar esta pasta</button></div></div></div>';

    const currentEl = root.querySelector('#fs-current');
    const listEl = root.querySelector('#fs-list');
    const checkEl = root.querySelector('#fs-check');

    async function renderFs(path) {
      listEl.innerHTML = '<p class="muted">Carregando...</p>';
      const r = await api('/fs/dirs?path=' + encodeURIComponent(path || ''));
      if (!r.ok) { listEl.innerHTML = '<p class="muted">' + esc((r.data && r.data.error) || 'Não foi possível ler a pasta.') + '</p>'; return; }
      currentEl.value = r.data.path;
      const parent = r.data.parent
        ? '<button type="button" class="fs-row up" data-fs-goto="' + esc(r.data.parent) + '">⬆ .. (' + esc(r.data.parent) + ')</button>' : '';
      const entries = r.data.entries.map(e =>
        '<button type="button" class="fs-row" data-fs-goto="' + esc(e.full) + '">' + esc(e.name) + (e.isGit ? ' <span class="badge green">git</span>' : '') + '</button>').join('');
      listEl.innerHTML = parent + (entries || '<p class="muted">Nenhuma subpasta.</p>');
    }

    async function doCheck() {
      const r = await api('/fs/check?path=' + encodeURIComponent(currentEl.value || ''));
      if (!r.ok) { checkEl.textContent = (r.data && r.data.error) || 'Erro.'; return; }
      const d = r.data;
      checkEl.innerHTML = (d.exists ? 'existe' : 'NÃO existe') + ' · ' + (d.isDirectory ? 'pasta' : 'não é pasta') +
        ' · legível ' + (d.readable ? 'sim' : 'não') + ' · git ' + (d.isGit ? 'sim' : 'não') +
        ' · opencode.json ' + (d.hasOpencode ? 'sim' : 'não') + ' · nome sugerido <strong>' + esc(d.suggestedName) + '</strong>';
    }

    root.addEventListener('click', async (e) => {
      const goto = e.target.closest('[data-fs-goto]');
      if (goto) { renderFs(goto.dataset.fsGoto); return; }
      const fsBtn = e.target.closest('[data-fs]');
      if (!fsBtn) return;
      const what = fsBtn.dataset.fs;
      if (what === 'close') { root.innerHTML = ''; return; }
      if (what === 'pick') { const p = currentEl.value; root.innerHTML = ''; onPick(p); return; }
      if (what === 'go') { renderFs(currentEl.value); return; }
      if (what === 'check') { await doCheck(); return; }
    });

    const roots = await api('/fs/roots');
    const rootsHtml = (roots.ok ? roots.data.roots : []).map(r =>
      '<button type="button" class="btn mini" data-fs-goto="' + esc(r) + '">' + esc(r) + '</button>').join(' ');
    const top = document.createElement('div');
    top.className = 'fs-roots';
    top.innerHTML = rootsHtml;
    root.querySelector('.fs-list').before(top);
    top.addEventListener('click', e => {
      const b = e.target.closest('[data-fs-goto]');
      if (b) renderFs(b.dataset.fsGoto);
    });

    await renderFs(current || (roots.ok && roots.data.roots[0]) || '');
    await doCheck();
  }

  /* ---------- Editar campos da sessão (session_v2 + espelho v1) ---------- */

  async function openSessionEditor(session) {
    if (!session || !session.id) return;
    // registro autoritativo completo
    let row = null;
    try {
      const rr = await api('/opencode/row?name=session_v2&pk=' + encodeURIComponent(JSON.stringify({ id: session.id })));
      if (rr.ok && rr.data && rr.data.row) row = rr.data.row;
    } catch (e) { /* usa dados da lista */ }
    const cur = Object.assign({}, session, row || {});
    let inV1 = false;
    try {
      const rr = await api('/opencode/row?name=session&pk=' + encodeURIComponent(JSON.stringify({ id: session.id })));
      inV1 = rr.ok && rr.data && !!rr.data.row;
    } catch (e) { inV1 = false; }

    const body =
      '<div class="warn small">Grava na tabela <code>session_v2</code>' + (inV1 ? ' + espelho <code>session</code> (v1)' : '') + ' do opencode.db. Confirme antes de salvar.</div>' +
      '<div class="form-grid">' +
      '<div class="field full"><label>Título</label><input name="title" value="' + esc(cur.title || '') + '"></div>' +
      '<div class="field full"><label>Pasta (directory)</label><input name="directory" value="' + esc(cur.directory || '') + '"></div>' +
      '<div class="field"><label>Slug</label><input name="slug" value="' + esc(cur.slug || '') + '"></div>' +
      '<div class="field"><label>Agent</label><input name="agent" value="' + esc(cur.agent || '') + '"></div>' +
      '<div class="field full"><label>Projeto (project_id)</label><input value="' + esc(cur.project_id || '') + '" disabled>' +
      '<small class="hint">Para mudar de projeto use o botão <strong>Transferir sessão de projeto</strong>.</small></div>' +
      '<div class="field full"><label>ID</label><input value="' + esc(cur.id || '') + '" disabled></div>' +
      '</div>' +
      '<div class="row"><button type="button" class="btn mini" data-action="sess-duplicate" data-id="' + esc(cur.id) + '">Duplicar sessão</button>' +
      '<button type="button" class="btn mini" data-action="sess-new">Nova sessão vazia</button>' +
      '<button type="button" class="btn mini" data-action="sess-move" data-id="' + esc(cur.id) + '">Transferir sessão de projeto…</button>' +
      '<button type="button" class="btn mini danger" data-action="sess-delete" data-id="' + esc(cur.id) + '">Deletar sessão atual</button></div>';

    modal('Editar sessão — ' + (cur.title || cur.id), body, async (values) => {
      const payload = {};
      for (const k of ['title', 'directory', 'slug', 'agent']) {
        if (values[k] !== undefined && String(values[k]) !== String(cur[k] == null ? '' : cur[k])) payload[k] = values[k];
      }
      if (!Object.keys(payload).length) { toast('Nada mudou.'); return true; }
      const r = await api('/opencode/row', { method: 'PUT', body: JSON.stringify({ table: 'session_v2', pk: { id: cur.id }, values: payload }) });
      if (!r.ok) { toast((r.data && r.data.error) || 'Falha ao salvar.', 'error'); return false; }
      // espelho v1 (title NOT NULL lá)
      if (inV1) {
        const mirror = {};
        if (payload.title !== undefined) mirror.title = payload.title || 'Sem título';
        if (payload.directory !== undefined) mirror.directory = payload.directory;
        if (payload.slug !== undefined) mirror.slug = payload.slug;
        if (payload.agent !== undefined) mirror.agent = payload.agent;
        if (Object.keys(mirror).length) {
          await api('/opencode/row', { method: 'PUT', body: JSON.stringify({ table: 'session', pk: { id: cur.id }, values: mirror }) });
        }
      }
      toast('Sessão atualizada.');
      await api('/sync', { method: 'POST' });
      await load();
    }, { okLabel: 'Salvar alterações' });
  }

  /* ---------- Criar sessão nova e vazia ---------- */

  async function openNewSession(defaultProjectId) {
    let projects = state.ms.projects;
    if (!projects) {
      const pr = await api('/ms/projects');
      projects = pr.ok ? pr.data.projects : [];
      state.ms.projects = projects;
    }
    const sorted = projects.slice().sort((a, b) => String(a.displayName).localeCompare(String(b.displayName), 'pt-BR'));
    const opts = sorted.map(p =>
      '<option value="' + esc(p.id) + '"' + (p.id === defaultProjectId ? ' selected' : '') + '>' + esc(p.displayName) + ' — ' + esc(p.worktree) + '</option>').join('');

    const body =
      '<div class="warn small">Cria uma sessão <strong>nova e vazia</strong> (sem mensagens) em <code>session_v2</code>. Grava no opencode.db.</div>' +
      '<div class="form-grid">' +
      '<div class="field full"><label>Projeto</label><select name="projectId" required>' + (opts || '<option value="">nenhum projeto</option>') + '</select></div>' +
      '<div class="field full"><label>Título (opcional)</label><input name="title" value=""></div>' +
      '</div>';

    modal('Nova sessão vazia', body, async (values) => {
      if (!values.projectId) { toast('Escolha um projeto.', 'error'); return false; }
      const r = await api('/ms/sessions', { method: 'POST', body: JSON.stringify({ projectId: values.projectId, title: values.title || '' }) });
      if (!r.ok) { toast((r.data && r.data.error) || 'Falha ao criar sessão.', 'error'); return false; }
      toast('Sessão criada: ' + r.data.id);
      await load();
    }, { okLabel: 'Criar sessão vazia' });
  }

  /* ---------- Mover sessão de projeto com todas as precauções ---------- */

  async function openMoveSession(sessionId) {
    // garante lista de projetos (funciona fora da aba projetos + sessões)
    if (!state.ms.projects) {
      const pr = await api('/ms/projects');
      if (pr.ok) state.ms.projects = pr.data.projects;
    }
    const projects = (state.ms.projects || []).slice();
    let session = (state.ms.sessions || []).find(s => s.id === sessionId) ||
      ((state.data && state.data.sessions) || []).find(s => s.id === sessionId) || null;

    // busca o registro autoritativo para descobrir project_id real
    let dbRow = null;
    try {
      const q = '/opencode/row?name=session_v2&pk=' + encodeURIComponent(JSON.stringify({ id: sessionId }));
      const rr = await api(q);
      if (rr.ok && rr.data && rr.data.row) dbRow = rr.data.row;
    } catch (e) { /* ignora */ }
    if (dbRow) {
      session = Object.assign({}, session || {}, dbRow, { inV1: session ? session.inV1 : undefined });
    }

    let currentProjectId = session ? session.project_id : (state.ms.selectedId || '');
    if (!currentProjectId && session) {
      const norm = String(session.directory || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
      const match = projects.find(p => String(p.worktree || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase() === norm);
      if (match) currentProjectId = match.id;
    }
    if (currentProjectId == null) currentProjectId = state.ms.selectedId || '';

    // inV1 (também na tabela session v1)?
    let inV1 = session ? session.inV1 : undefined;
    if (inV1 === undefined) {
      try {
        const rr = await api('/opencode/row?name=session&pk=' + encodeURIComponent(JSON.stringify({ id: sessionId })));
        inV1 = rr.ok && rr.data && rr.data.row;
      } catch (e) { inV1 = undefined; }
    }

    const precautions = await loadMsPrecautions();

    const others = projects.filter(p => p.id !== currentProjectId);
    const currentName = (projects.find(p => p.id === currentProjectId) || {}).displayName || currentProjectId;

    const targetOptions = others.map(p =>
      '<option value="' + esc(p.id) + '">' + esc(p.displayName) + ' — ' + esc(p.worktree) + '</option>').join('');

    const root = document.getElementById('modal-root');
    root.innerHTML = '<div class="modal-back"><div class="modal wide"><h2>Mudar sessão de projeto</h2>' +
      '<div class="warn"><strong>Confirme antes de executar.</strong> Transação única; nada é desfeito automaticamente; faça backup do opencode.db.</div>' +
      '<p class="small">Sessão: <strong>' + esc(session ? session.title : sessionId) + '</strong><br><span class="mono">' + esc(sessionId) + '</span></p>' +
      '<p class="small">Projeto atual: <strong>' + esc(currentName) + '</strong> <span class="muted mono">' + esc(currentProjectId) + '</span></p>' +
      '<p class="small">' + (session ? 'Pasta atual: <span class="mono">' + esc(session.directory) + '</span> · path <span class="mono">' + esc(session.path || '') + '</span> · ' +
        (inV1 ? 'também na tabela session (v1)' : 'só em session_v2') : '') + '</p>' +

      '<div class="field full"><label>Projeto de destino</label><select id="ms-move-target">' +
      (targetOptions || '<option value="">nenhum outro projeto</option>') + '</select></div>' +
      '<div class="field full"><label>path (dentro do projeto; vazio = raiz)</label><input id="ms-move-path" value=""></div>' +
      '<p class="small muted">Ao mover, <code>project_id</code>, <code>directory</code> e <code>path</code> são ajustados juntos: <code>directory</code> = worktree do destino, <code>path</code> = valor acima. <code>workspace_id</code>, título, agent, model, tokens e <code>time_*</code> são preservados.</p>' +

      '<details class="precautions"><summary>Precauções (' + precautions.length + ')</summary><ul>' +
      precautions.map(p => '<li>' + esc(p) + '</li>').join('') + '</ul></details>' +

      '<label class="check"><input type="checkbox" id="ms-move-confirm"> Confirmo mover a sessão <strong>' + esc(sessionId) + '</strong> para o projeto selecionado, com todas as precauções acima, e quero uma transação reversível.</label>' +
      '<div class="modal-actions"><button type="button" class="btn" data-ms-close>Cancelar</button>' +
      '<button type="button" class="btn primary" id="ms-move-go" disabled>Mover sessão</button></div></div></div>';

    const confirm = root.querySelector('#ms-move-confirm');
    const go = root.querySelector('#ms-move-go');
    const target = root.querySelector('#ms-move-target');
    confirm.onchange = () => { go.disabled = !confirm.checked || !target.value; };
    target.onchange = () => { go.disabled = !confirm.checked || !target.value; };
    root.querySelector('[data-ms-close]').onclick = () => { root.innerHTML = ''; };

    go.onclick = async () => {
      const targetProjectId = target.value;
      if (!targetProjectId) return;
      if (!confirm.checked) return;
      go.disabled = true; go.textContent = 'Movendo...';
      const r = await api('/ms/sessions/' + encodeURIComponent(sessionId) + '/move', {
        method: 'POST',
        body: JSON.stringify({ targetProjectId, path: root.querySelector('#ms-move-path').value })
      });
      if (!r.ok) {
        toast((r.data && r.data.error) || 'Falha ao mover sessão.', 'error');
        go.disabled = false; go.textContent = 'Mover sessão';
        return;
      }
      root.innerHTML = '';
      const u = r.data.undo;
      toast('Sessão movida para ' + r.data.target.name + '.');
      console.info('[VFP] desfazer sessão', u.sql, u.params);
      showUndo(r.data);
      if (state.ms.projects) {
        await loadMsProjects();
        if (state.ms.selectedId) await loadMsSessions(state.ms.selectedId);
      }
      await load(); // atualiza também a aba Sessões
    };
  }

  function showUndo(result) {
    const root = document.getElementById('modal-root');
    root.innerHTML = '<div class="modal-back"><div class="modal wide"><h2>Sessão movida</h2>' +
      '<p class="small">Antes: <span class="mono">project_id=' + esc(result.before.project_id) + ', directory=' + esc(result.before.directory) + ', path=' + esc(result.before.path) + '</span></p>' +
      '<p class="small">Depois: <span class="mono">project_id=' + esc(result.after.project_id) + ', directory=' + esc(result.after.directory) + ', path=' + esc(result.after.path) + '</span></p>' +
      '<p class="small">Tabelas alteradas: <strong>' + result.tablesChanged.join(', ') + '</strong> · VFP ressincronizado.</p>' +
      '<p class="small">SQL para desfazer (guarde):</p><pre class="undo">' + esc(result.undo.sql + '\n-- params: ' + JSON.stringify(result.undo.params)) + '</pre>' +
      '<div class="modal-actions"><button type="button" class="btn primary" data-ms-close>Fechar</button></div></div></div>';
    root.querySelector('[data-ms-close]').onclick = () => { root.innerHTML = ''; };
  }

  /* ---------- Área de Risco: excluir projeto ---------- */

  async function openDeleteProject(projectId) {
    const projects = state.ms.projects || [];
    const p = projects.find(x => x.id === projectId);
    if (!p) return;
    let info = null;
    try { const r = await api('/ms/projects/' + encodeURIComponent(projectId)); if (r.ok) info = r.data.project; } catch (e) { /* ignora */ }
    const name = p.displayName || p.worktree || projectId;
    const sessionCount = info ? (info.sessionsV2 + info.sessionsV1) : p.sessionCount;
    const others = projects.filter(x => x.id !== projectId);
    const targetOptions = '<option value="">Nenhum — apagar as sessões do projeto</option>' +
      others.map(o => '<option value="' + esc(o.id) + '"' + (o.id === 'global' ? ' selected' : '') + '>' + esc(o.displayName) + ' — ' + esc(o.worktree) + '</option>').join('');

    const root = document.getElementById('modal-root');
    root.innerHTML = '<div class="modal-back"><div class="modal wide"><h2>Área de Risco — excluir projeto</h2>' +
      '<div class="warn"><strong>Irreversível.</strong> ' + sessionCount + ' sessão(ões) no projeto. ' +
      'A tabela <code>project</code> tem <code>ON DELETE CASCADE</code>. Sem reassociar, apagar o projeto apaga <strong>session (v1) + session_v2</strong> e em cadeia <strong>message, part, todo, instruction_*, session_*</strong>. ' +
      'Faça backup, reassocie as sessões, reinicie o OpenCode depois. Nada no disco é apagado. OpenCode está rodando.</div>' +
      '<p class="small">Projeto: <strong>' + esc(name) + '</strong> <span class="mono">' + esc(projectId) + '</span><br>' +
      '<span class="mono">' + esc(p.worktree || '') + '</span></p>' +
      '<div class="field full"><label>Reassociar as sessões a outro projeto antes de excluir</label><select id="ms-del-reassign">' + targetOptions + '</select></div>' +
      '<div class="field full"><label>Digite <strong>' + esc(name) + '</strong> (ou EXCLUIR) para confirmar</label><input id="ms-del-confirm" autocomplete="off"></div>' +
      '<div class="modal-actions"><button type="button" class="btn" data-ms-close>Cancelar</button>' +
      '<button type="button" class="btn danger solid" id="ms-del-go" disabled>Excluir projeto</button></div></div></div>';

    const input = root.querySelector('#ms-del-confirm');
    const go = root.querySelector('#ms-del-go');
    const reassign = root.querySelector('#ms-del-reassign');
    input.oninput = () => { go.disabled = !(input.value === name || input.value === 'EXCLUIR'); };
    root.querySelector('[data-ms-close]').onclick = () => { root.innerHTML = ''; };

    go.onclick = async () => {
      if (go.disabled) return;
      go.disabled = true; go.textContent = 'Excluindo...';
      const r = await api('/ms/projects/' + encodeURIComponent(projectId), {
        method: 'DELETE',
        body: JSON.stringify({ reassignTo: reassign.value || null })
      });
      if (!r.ok) { toast((r.data && r.data.error) || 'Falha ao excluir.', 'error'); go.disabled = false; go.textContent = 'Excluir projeto'; return; }
      root.innerHTML = '';
      toast('Projeto excluído' + (r.data.reassignTo ? ' (sessões reassociadas)' : ' (sessões apagadas: ' + r.data.deletedSessions + ')') + '.');
      if (state.ms.selectedId === projectId) state.ms.selectedId = null;
      await loadMsProjects();
    };
  }

  function projectForm(p) {
    return '<div class="form-grid">' +
      '<div class="field"><label>Nome</label><input name="name" required value="' + esc(p ? p.name : '') + '"></div>' +
      '<div class="field"><label>Porta</label><input name="port" type="number" min="1" max="65535" value="' + esc(p && p.port ? p.port : '') + '"></div>' +
      '<div class="field full"><label>Caminho</label><input name="directory" value="' + esc(p ? p.directory : '') + '"></div>' +
      '<div class="field"><label>Estado</label><select name="status">' + ['Ativo', 'Inativo', 'Parado', 'Planejado'].map(x =>
        '<option' + (p && p.status === x ? ' selected' : '') + '>' + x + '</option>').join('') + '</select></div>' +
      '<div class="field"><label>Tags</label><input name="tags" value="' + esc(p ? p.tags : '') + '"></div>' +
      '<div class="field full"><label>Notas</label><textarea name="notes" rows="3">' + esc(p ? p.notes : '') + '</textarea></div>' +
      '</div>';
  }

  /* ---------- CSV ---------- */

  function csvCell(v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; }

  function downloadCsv(filename, header, rows) {
    const lines = [header].concat(rows).map(r => r.map(csvCell).join(';'));
    const csv = '\ufeff' + lines.join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast('CSV exportado.');
  }

  async function runAdminBackup(path, label, kind) {
    const a = state.admin;
    if (a.busy) return;
    a.busy = true; render();
    const r = await api(path, { method: 'POST', body: '{}' });
    a.busy = false;
    if (!r.ok) { toast(label + ' falhou: ' + ((r.data && r.data.error) || 'erro'), 'error'); render(); return; }
    if (kind === 'code') toast(label + ': ' + r.data.name + ' (' + r.data.entries + ' arquivos).');
    else if (kind === 'db') toast(label + ': ' + r.data.backups.length + ' banco(s) salvo(s).');
    else toast(label + ' concluído.');
    await loadAdminBackups();
  }

  async function copy(text, message) {
    try { await navigator.clipboard.writeText(text); toast(message || 'Copiado.'); }
    catch (e) { toast('Não foi possível copiar.', 'error'); }
  }

  function saveCols() {
    try { localStorage.setItem(COLS_STORAGE, JSON.stringify(state.cols)); } catch (e) { /* sem storage */ }
  }

  const actions = {
    'vfp-set-api-base': async () => {
      try {
        const base = document.getElementById('vfp-api-base');
        const tok = document.getElementById('vfp-api-token');
        const v = base ? base.value.trim().replace(/\/+$/, '') : '';
        if (v && v !== PUBLIC_API_BASE) localStorage.setItem(API_BASE_STORAGE_KEY, v); else localStorage.removeItem(API_BASE_STORAGE_KEY);
        if (tok && tok.value.trim()) localStorage.setItem(API_TOKEN_STORAGE_KEY, tok.value.trim());
      } catch (e) { /* noop */ }
      await load();
    },
    'vfp-clear-api-base': async () => {
      try { localStorage.removeItem(API_BASE_STORAGE_KEY); } catch (e) { /* noop */ }
      try { window.__vfpApiError = null; } catch (e) { /* noop */ }
      await load();
    },
    'vfp-retry': async () => { await load(); },
    'vfp-clear-api-base-hard': async () => {
      try { localStorage.removeItem(API_BASE_STORAGE_KEY); } catch (e) { /* noop */ }
      try { if (navigator.serviceWorker) { const regs = await navigator.serviceWorker.getRegistrations(); for (const r of regs) await r.unregister(); } } catch (e) { /* noop */ }
      try { if (window.caches) { const keys = await caches.keys(); await Promise.all(keys.map(k => caches.delete(k))); } } catch (e) { /* noop */ }
      location.reload(true);
    },
    tab: (el) => {
      state.tab = el.dataset.tab;
      if (state.tab === 'banco' && !state.db.tables && !state.db.loading) { loadTables(); return; }
      if (state.tab === 'projsessoes' && !state.ms.projects && !state.ms.loading) { loadMsProjects(); return; }
      if (state.tab === 'admindeploy') { render(); loadAdminDeploy(); return; }
      if (state.tab === 'adminbackup') { render(); loadAdminBackups(); return; }
      render();
    },
    sync: async () => {
      const btn = document.querySelector('[data-action="sync"]');
      if (btn) { btn.disabled = true; btn.textContent = 'Sincronizando...'; }
      const r = await api('/sync', { method: 'POST' });
      if (!r.ok) { toast(r.data && r.data.error || 'Falha ao sincronizar.', 'error'); }
      else toast('Sincronização concluída: ' + r.data.result.projects + ' projetos, ' + r.data.result.sessions + ' sessões.');
      await load();
    },
    'new-project': () => modal('Novo projeto', projectForm(null), async (d) => {
      const r = await api('/projects', { method: 'POST', body: JSON.stringify(d) });
      if (!r.ok) { toast(r.data && r.data.error || 'Erro ao criar.', 'error'); return false; }
      toast('Projeto criado.'); await load();
    }),
    'edit-project': (el) => {
      const p = state.data.projects.find(x => String(x.id) === el.dataset.id);
      modal('Editar projeto', projectForm(p), async (d) => {
        const r = await api('/projects/' + p.id, { method: 'PUT', body: JSON.stringify(d) });
        if (!r.ok) { toast(r.data && r.data.error || 'Erro ao salvar.', 'error'); return false; }
        toast('Projeto atualizado.'); await load();
      });
    },
    'delete-project': (el) => {
      const p = state.data.projects.find(x => String(x.id) === el.dataset.id);
      modal('Excluir projeto', '<p>Tem certeza de que deseja excluir <strong>' + esc(p.name) + '</strong>?</p>', async () => {
        const r = await api('/projects/' + p.id, { method: 'DELETE' });
        if (!r.ok) { toast('Erro ao excluir.', 'error'); return false; }
        toast('Projeto excluído.'); await load();
      }, { okLabel: 'Excluir', danger: true });
    },
    /* ---- Mestre-detalhe ---- */
    'ms-new': () => openProjectEditor(null, 'create'),
    'ms-select': (el) => {
      const id = el.dataset.id;
      if (state.ms.selectedId === id) return;
      state.ms.selectedId = id;
      state.ms.sessions = null;
      state.ms.sessionFilter = '';
      render();
      loadMsSessions(id);
    },
    'ms-sort-project': (el) => {
      const col = el.dataset.col;
      if (state.ms.projectSort === col) state.ms.projectDir = state.ms.projectDir === 'asc' ? 'desc' : 'asc';
      else { state.ms.projectSort = col; state.ms.projectDir = 'asc'; }
      render();
    },
    'ms-sort-session': (el) => {
      const col = el.dataset.col;
      if (state.ms.sessionSort === col) state.ms.sessionDir = state.ms.sessionDir === 'asc' ? 'desc' : 'asc';
      else { state.ms.sessionSort = col; state.ms.sessionDir = 'asc'; }
      render();
    },
    'ms-edit': () => {
      const p = (state.ms.projects || []).find(x => x.id === state.ms.selectedId);
      if (p) openProjectEditor(p, 'edit');
    },
    'ms-duplicate': async () => {
      if (!state.ms.selectedId) return;
      const r = await api('/ms/projects/' + encodeURIComponent(state.ms.selectedId) + '/duplicate', { method: 'POST' });
      if (!r.ok) { toast((r.data && r.data.error) || 'Falha ao duplicar.', 'error'); return; }
      toast('Projeto duplicado: ' + r.data.name + ' (sessões NÃO copiadas).');
      await loadMsProjects();
      state.ms.selectedId = r.data.id;
      render(); await loadMsSessions(r.data.id);
    },
    'ms-locate': () => {
      const p = (state.ms.projects || []).find(x => x.id === state.ms.selectedId);
      if (!p) return;
      openFolderPicker(p.worktree, async (chosen) => {
        if (!chosen) return;
        const r = await api('/ms/projects/' + encodeURIComponent(p.id), { method: 'PUT', body: JSON.stringify({ worktree: chosen }) });
        if (!r.ok) { toast((r.data && r.data.error) || 'Falha ao salvar pasta.', 'error'); return; }
        toast('Pasta do projeto atualizada.');
        await loadMsProjects();
      });
    },
    'ms-refresh': () => { loadMsProjects(); },
    'ms-pick-folder': () => {
      const inp = document.querySelector('#modal-root input[name="worktree"]');
      openFolderPicker(inp ? inp.value : '', (chosen) => {
        if (inp && chosen) { inp.value = chosen; actions['ms-check-path'](); }
      });
    },
    'ms-check-path': async () => {
      const inp = document.querySelector('#modal-root input[name="worktree"]');
      const out = document.getElementById('ms-path-check');
      if (!inp || !out) return;
      const r = await api('/fs/check?path=' + encodeURIComponent(inp.value || ''));
      if (!r.ok) { out.textContent = (r.data && r.data.error) || 'Erro.'; return; }
      const d = r.data;
      out.innerHTML = (d.exists ? 'existe' : 'NÃO existe') + ' · ' + (d.isDirectory ? 'pasta' : 'não é pasta') +
        ' · legível ' + (d.readable ? 'sim' : 'não') + ' · git ' + (d.isGit ? 'sim' : 'não') +
        ' · opencode.json ' + (d.hasOpencode ? 'sim' : 'não') + ' · nome sugerido <strong>' + esc(d.suggestedName) + '</strong>';
    },
    'ms-risk-delete': (el) => { openDeleteProject(el.dataset.id); },
    'ms-move': (el) => { openMoveSession(el.dataset.id); },
    /* ---- Sessões individuais (editar tabela de sessões) ---- */
    'sess-edit-toggle': () => { state.sessions.editMode = !state.sessions.editMode; render(); },
    'sess-new': () => openNewSession(),
    'sess-edit': (el) => {
      const s = (state.data.sessions || []).find(x => x.id === el.dataset.id);
      if (s) openSessionEditor(s);
    },
    'sess-duplicate': async (el) => {
      const id = el.dataset.id;
      if (!id) return;
      const r = await api('/ms/sessions/' + encodeURIComponent(id) + '/duplicate', { method: 'POST' });
      if (!r.ok) { toast((r.data && r.data.error) || 'Falha ao duplicar sessão.', 'error'); return; }
      toast('Sessão duplicada: ' + r.data.id + ' · ' + r.data.copiedMessages + ' mensagens + ' + r.data.copiedParts + ' partes copiadas.' +
        (r.data.v1MirrorCopied ? '' : ' (tabela v1 não duplicada)'));
      await load();
    },
    'sess-delete': (el) => {
      const id = el.dataset.id;
      const s = ((state.data && state.data.sessions) || []).find(x => x.id === id);
      const name = s ? (s.title || id) : id;
      modal('Deletar sessão atual',
        '<div class="warn"><strong>Irreversível.</strong> Apaga <code>session_v2</code> + espelho <code>session</code> (v1) e, em cascata, ' +
        '<code>session_message</code>, <code>session_part</code>, <code>message</code>, <code>part</code>, <code>todo</code>, <code>session_inbox</code>, <code>session_pending</code>, <code>session_share</code>. ' +
        'Nada no disco é apagado. Faça backup do opencode.db.</div>' +
        '<p>Deletar a sessão <strong>' + esc(name) + '</strong>?</p><p class="small mono">' + esc(id) + '</p>',
        async () => {
          const r = await api('/ms/sessions/' + encodeURIComponent(id), { method: 'DELETE' });
          if (!r.ok) { toast((r.data && r.data.error) || 'Falha ao excluir sessão.', 'error'); return false; }
          const c = r.data.cascadeCounts || {};
          toast('Sessão excluída. Cascata: ' + Object.keys(c).filter(k => c[k]).map(k => k + '=' + c[k]).join(', ') + '.');
          document.getElementById('modal-root').innerHTML = '';
          await load();
        }, { okLabel: 'Excluir sessão', danger: true });
    },
    'sess-move': (el) => { openMoveSession(el.dataset.id); },
    /* ---- Admin/Deploy + Admin/Backup ---- */
    'admin-refresh': () => { if (state.tab === 'admindeploy') loadAdminDeploy(); else loadAdminBackups(); },
    'admin-deploy': async () => {
      const a = state.admin;
      if (a.busy) return;
      const cwdEl = document.getElementById('adm-cwd');
      const remoteEl = document.getElementById('adm-remote');
      const msgEl = document.getElementById('adm-message');
      const cwd = cwdEl ? cwdEl.value : '';
      const remoteUrl = remoteEl ? remoteEl.value.trim() : DEFAULT_DEPLOY_REMOTE;
      const message = msgEl ? msgEl.value.trim() : 'Deploy via painel Admin/Deploy';
      a.cwd = cwd; a.remoteUrl = remoteUrl; a.message = message;
      a.busy = true; render();
      const r = await api('/admin/deploy', { method: 'POST', body: JSON.stringify({ cwd, remoteUrl, message }) });
      a.busy = false;
      if (!r.ok) { toast((r.data && r.data.error) || 'Falha ao publicar.', 'error'); render(); return; }
      toast('Publicado!' + (r.data.committed ? ' commit + push.' : ' push (nada novo para commitar).'));
      await loadAdminDeploy();
    },
    'admin-backup-all': async () => { await runAdminBackup('/admin/backup/all', 'Backup tudo', 'all'); },
    'admin-backup-code': async () => { await runAdminBackup('/admin/backup/code', 'Backup do código', 'code'); },
    'admin-backup-db': async () => { await runAdminBackup('/admin/backup/database', 'Backup do banco', 'db'); },
    /* ---- CSV ---- */
    'export-sessions': () => {
      const header = ['Título', 'Projeto', 'Origem', 'Atualizada', 'Caminho', 'ID'];
      const rows = sessionRows().map(s => [
        s.title || 'Sem título', s.project || '—', s.source || '',
        s.time_updated ? date(s.time_updated) : '', s.directory || '', s.id || ''
      ]);
      downloadCsv('vfp-sessoes.csv', header, rows);
    },
    'ms-export-csv': async (el) => {
      const m = state.ms;
      const btn = el;
      if (btn) { btn.disabled = true; btn.textContent = 'Exportando...'; }
      try {
        const projects = m.projects || [];
        const term = (m.filter || '').trim().toLowerCase();
        let list = projects.filter(p => !term || [p.displayName, p.name, p.worktree, p.id, p.vcs]
          .some(v => String(v || '').toLowerCase().includes(term)));
        const ps = m.projectSort, pmul = m.projectDir === 'asc' ? 1 : -1;
        list = list.slice().sort((a, b) => {
          const av = a[ps], bv = b[ps];
          if (typeof av === 'number' || typeof bv === 'number') return ((Number(av) || 0) - (Number(bv) || 0)) * pmul;
          return String(av || '').localeCompare(String(bv || ''), 'pt-BR') * pmul;
        });

        const header = ['Projeto', 'ProjectId', 'Nome (name)', 'Pasta (worktree)', 'VCS', 'Pasta existe', 'Git',
          'Sessões total', 'Sessões v1+v2', 'Sessões v2', 'Sessões v1', 'Diretórios',
          'SessãoId', 'Título', 'Criada', 'Atualizada', 'Pasta da sessão', 'path', 'Agent', 'Model', 'Tabelas', 'Arquivada', 'Pasta da sessão existe'];
        const rows = [];
        const st = (m.sessionFilter || '').trim().toLowerCase();
        for (const p of list) {
          let sessions = [];
          const r = await api('/ms/projects/' + encodeURIComponent(p.id) + '/sessions');
          if (r.ok) sessions = r.data.sessions || [];
          let sessRows = sessions.filter(s => !st || [s.title, s.id, s.directory, s.slug, s.agent, s.model]
            .some(v => String(v || '').toLowerCase().includes(st)));
          const ss = m.sessionSort, smul = m.sessionDir === 'asc' ? 1 : -1;
          sessRows = sessRows.slice().sort((a, b) => {
            const av = a[ss], bv = b[ss];
            if (typeof av === 'number' || typeof bv === 'number') return ((Number(av) || 0) - (Number(bv) || 0)) * smul;
            return String(av || '').localeCompare(String(bv || ''), 'pt-BR') * smul;
          });
          // "Sessões total" como no app: v1+v2 sem dupla contagem (sessionCount); a coluna v1+v2 mostra a soma bruta
          const projCells = [p.displayName, p.id, p.name || '', p.worktree || '', p.vcs || '',
            p.existsOnDisk ? 'sim' : 'não', p.isGit ? 'git' : '', p.sessionCount, p.sessionsV1 + p.sessionsV2, p.sessionsV2, p.sessionsV1, p.directoryCount];
          if (!sessRows.length) { rows.push(projCells.concat(['', '', '', '', '', '', '', '', '', '', ''])); continue; }
          for (const s of sessRows) {
            rows.push(projCells.concat([
              s.id, s.title || 'Sem título',
              s.time_created ? date(s.time_created) : '', s.time_updated ? date(s.time_updated) : '',
              s.directory || '', s.path || '', s.agent || '', s.model || '',
              (s.inV1 ? 'v1+v2' : 'v2'), s.time_archived ? 'arquivada' : '', s.existsOnDisk ? 'sim' : 'não'
            ]));
          }
        }
        downloadCsv('vfp-projetos-sessoes.csv', header, rows);
      } catch (e) {
        toast('Falha ao exportar CSV: ' + e.message, 'error');
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = 'Exportar CSV'; }
      }
    },
    'copy-path': (el) => {
      const p = state.data.projects.find(x => String(x.id) === el.dataset.id);
      copy(p.directory, 'Caminho copiado.');
    },
    'copy-session-path': (el) => {
      const s = state.data.sessions.find(x => x.id === el.dataset.id);
      if (s) copy(s.directory, 'Caminho copiado.');
    },
    'open-session': async (el) => {
      const id = el.dataset.id;
      el.disabled = true;
      const r = await api('/sessions/' + encodeURIComponent(id) + '/open', { method: 'POST' });
      el.disabled = false;
      if (!r.ok) { toast((r.data && r.data.error) || 'Não foi possível abrir a sessão.', 'error'); return; }
      toast('Abrindo a sessão no OpenCode...');
    },
    'session-sort': (el) => {
      const col = el.dataset.col;
      if (state.sessions.sort === col) state.sessions.dir = state.sessions.dir === 'asc' ? 'desc' : 'asc';
      else { state.sessions.sort = col; state.sessions.dir = 'asc'; }
      render();
    },
    'toggle-cols': () => {
      state.sessions.colsOpen = !state.sessions.colsOpen;
      render();
    },
    'col-toggle': (el) => {
      const key = el.dataset.col;
      const hidden = state.cols.hidden;
      const i = hidden.indexOf(key);
      if (i === -1) hidden.push(key); else hidden.splice(i, 1);
      saveCols();
      render();
    },
    'col-move': (el) => {
      const key = el.dataset.col;
      const dir = Number(el.dataset.dir);
      const order = state.cols.order;
      const i = order.indexOf(key);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= order.length) return;
      [order[i], order[j]] = [order[j], order[i]];
      saveCols();
      render();
    },
    'col-reset': () => {
      state.cols = {
        order: SESSION_COLUMNS.map(c => c.key),
        hidden: SESSION_COLUMNS.filter(c => !DEFAULT_COLS.includes(c.key)).map(c => c.key)
      };
      saveCols();
      render();
    },
    'db-table': async (el) => {
      if (state.db.table === el.dataset.name && state.db.data) return;
      state.db.table = el.dataset.name;
      state.db.data = null;
      state.db.q = '';
      state.db.order = '';
      state.db.dir = 'desc';
      state.db.offset = 0;
      await loadRows();
    },
    'db-sort': (el) => {
      const col = el.dataset.col;
      if (state.db.order === col) state.db.dir = state.db.dir === 'asc' ? 'desc' : 'asc';
      else { state.db.order = col; state.db.dir = 'asc'; }
      state.db.offset = 0;
      loadRows();
    },
    'db-page': (el) => {
      state.db.offset = Math.max(0, state.db.offset + Number(el.dataset.step) * state.db.limit);
      loadRows();
    },
    'db-reload': async () => {
      await refreshTables();
      if (state.db.table) await loadRows(); else render();
    },
    'db-new': () => openRowEditor('insert'),
    'db-edit': (el) => {
      let key;
      try { key = JSON.parse(el.dataset.key); } catch (e) { return; }
      openRowEditor('edit', key);
    },
    'db-delete': (el) => {
      let key;
      try { key = JSON.parse(el.dataset.key); } catch (e) { return; }
      modal('Excluir registro', '<p>Excluir este registro de <strong>' + esc(state.db.table) + '</strong>?</p>' +
        '<p class="warn small">A exclusão é definitiva. Registros dependentes podem ser removidos em cascata.</p>', async () => {
        const r = await api('/opencode/row', {
          method: 'DELETE',
          body: JSON.stringify({ table: state.db.table, pk: key })
        });
        if (!r.ok) { toast((r.data && r.data.error) || 'Falha ao excluir.', 'error'); return false; }
        toast('Registro excluído.');
        await refreshTables();
        await loadRows();
      }, { okLabel: 'Excluir', danger: true });
    },
    'save-config': async () => {
      const body = {
        opencodeDb: document.getElementById('cfg-db').value,
        syncInterval: Number(document.getElementById('cfg-interval').value)
      };
      const r = await api('/config', { method: 'PUT', body: JSON.stringify(body) });
      toast(r.ok ? 'Configuração salva.' : 'Erro ao salvar.', r.ok ? 'success' : 'error');
      await load();
    },
    export: () => {
      const rows = [['Nome', 'Caminho', 'Porta', 'PM2', 'Estado', 'Tags', 'Notas']].concat(
        state.data.projects.map(p => [p.name, p.directory, p.port || '', p.pm2_name || '', p.status, p.tags, p.notes]));
      const csv = '\ufeff' + rows.map(r => r.map(v => '"' + String(v).replace(/"/g, '""') + '"').join(';')).join('\r\n');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      a.download = 'vfp-projetos.csv';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      toast('CSV exportado.');
    }
  };

  document.addEventListener('click', e => {
    const el = e.target.closest('[data-action]');
    if (!el || !actions[el.dataset.action]) return;
    actions[el.dataset.action](el, e);
  });

  load();
})();
