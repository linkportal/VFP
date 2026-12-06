# VFP — Controle de Projetos e Portas

Painel local, sem dependências npm, que centraliza os projetos criados no
OpenCode, as portas usados por eles e as sessões recentes. A sincronização
com o OpenCode é somente leitura; o banco do OpenCode também pode ser
consultado e editado pela aba **Banco OpenCode**.

## Acesso

- URL: **http://localhost:3130**
- Usuário/senha: não há login (ferramenta local)

## Executar

### Direto
```bat
iniciar.bat
```

### Com PM2 (recomendado — reinicia automaticamente)
```bat
iniciar-pm2.bat
```

Gerenciamento rápido: `gerenciar.bat`. Comandos úteis:

```bat
pm2 list
pm2 logs vfp --lines 50
pm2 restart vfp
pm2 save
```

Já existe um VBS na pasta Startup do Windows (`nexo-pm2.vbs`) que executa
`pm2 resurrect` no logon; ele restaura **todos** os apps salvos, incluindo `vfp`.
Se preferir um VBS exclusivo, basta duplicar esse arquivo apontando para
`pm2 resurrect`.

## Sincronização

- Lê `C:\Users\user\.local\share\opencode\opencode.db` (configurável em
  Configurações).
- Tabelas usadas: `project`, `project_directory`, `session_v2` e `session`.
- Inclui diretórios de sessões e apps PM2; ignora pastas temporárias
  `opencode-browser-*`, `tool-output`, `snapshot` e `shell/global`.
- Descobre portas em `ecosystem.config.*`, `package.json`, `.env`,
  `vite.config.*`, `.bat`, `.vbs` e em processos PM2 (`pm2 jlist`).
- Executa na inicialização, a cada 60 s (configurável, mínimo 15 s) e pelo
  botão **Sincronizar OpenCode**.
- O nome e a porta detectados pela sincronização substituem os valores
  gravados no VFP.

## Dados

- Banco próprio: `data/vfp.db` (SQLite via `node:sqlite`).
- Tabelas: `projects`, `sessions`, `config`, `activity`.
- Para recriar do zero: pare o VFP, exclua `data/vfp.db` e inicie novamente.

## API

| Método | Rota | Descrição |
|---|---|---|
| GET | `/api/bootstrap` | Projetos, sessões, config, estatísticas e atividade |
| POST | `/api/sync` | Força sincronização com o OpenCode |
| POST | `/api/projects` | Cria projeto manual |
| PUT | `/api/projects/:id` | Atualiza projeto |
| DELETE | `/api/projects/:id` | Exclui projeto |
| PUT | `/api/config` | Atualiza caminho do banco e intervalo |
| GET | `/api/opencode/tables` | Lista tabelas e contagens do banco do OpenCode |
| GET | `/api/opencode/table` | Consulta paginada de uma tabela (`name`, `limit`, `offset`, `q`, `order`, `dir`, `deep`) |
| GET | `/api/opencode/row` | Lê um registro completo (`name`, `pk`) |
| POST | `/api/opencode/row` | Insere registro (`table`, `values`) |
| PUT | `/api/opencode/row` | Atualiza registro (`table`, `pk`, `values`) |
| DELETE | `/api/opencode/row` | Exclui registro (`table`, `pk`) |
| POST | `/api/sessions/:id/open` | Abre a sessão no OpenCode numa nova janela de terminal (`-s <id>`) |
| GET | `/api/ms/projects` | Projetos (`project`) com contagem de sessões `session_v2`/`session`, diretórios, pasta/git no disco |
| GET | `/api/ms/projects/:id` | Projeto + `project_directory` + `worktree` + contagens |
| GET | `/api/ms/projects/:id/sessions` | Sessões do projeto (`session_v2`, `inV1`, `inV1sameProject`) |
| POST | `/api/ms/projects` | Cria projeto no opencode.db |
| PUT | `/api/ms/projects/:id` | Edita projeto (campos do `project`) |
| POST | `/api/ms/projects/:id/duplicate` | Duplica projeto + `project_directory` (não duplica sessões) |
| DELETE | `/api/ms/projects/:id` | Exclui projeto (`reassignTo` reassocia sessões antes) |
| POST | `/api/ms/sessions/:id/move` | Move sessão para outro projeto (`targetProjectId`, `path`, `directory`) em transação, com desfazer |
| POST | `/api/ms/sessions` | Cria sessão nova e vazia (`projectId`, `title`, `slug`, `directory`, `path`, `workspace_id`, `agent`, `model`, `permission`, `version`, `id`) em `session_v2`, em transação |
| POST | `/api/ms/sessions/:id/duplicate` | Duplica sessão existente (registro + conversa v2 remapeada; novo `ses_...`, título + " (cópia)"; v1 não duplicada) em transação |
| DELETE | `/api/ms/sessions/:id` | Deleta sessão (`session_v2` + `session` v1); irreversível; cascata em `ON DELETE CASCADE`; em transação |
| GET | `/api/ms/precautions` | Lista de precauções da movimentação de sessão |
| GET | `/api/fs/roots` | Raízes no disco (drives, home, cwd) |
| GET | `/api/fs/dirs?path=` | Subpastas de um caminho (somente leitura) |
| GET | `/api/fs/check?path=` | Verifica pasta: existe, legível, git, opencode.json, nome sugerido |

## Aba Projetos + Sessões (mestre-detalhe)

Novo item no menu lateral. **Mestre** = tabela `project` do `opencode.db`;
**detalhe** = sessões do projeto (`session_v2`, indicando `session` v1).

- **Novo projeto**, **Editar projeto**, **Duplicar projeto**.
- **Editor para localizar o projeto nesta máquina**: campo `worktree`, botão
  **Procurar pasta nesta máquina…** (navegador de pastas `server/fsbrowse.js`,
  drives + subpastas, somente leitura), **Verificar pasta** (existe, legível,
  git, `opencode.json`, nome sugerido) e botão **Localizar pasta…** na linha.
  `worktree` é `NOT NULL`, normalizado com `/`, e precisa existir no disco.
- **Mudar sessão…**: move a sessão para outro projeto com todas as precauções.
  Antes de executar é preciso **marcar a confirmação**. Em transação única
  (`BEGIN IMMEDIATE`/`COMMIT`/`ROLLBACK`, `PRAGMA foreign_keys=ON`):
  - atualiza **`session_v2`** e, se a mesma `id` existir, também **`session`**
    (v1); `project_id`, `directory` (= `worktree` do destino) e `path`
    (vazio = raiz, ou valor informado) mudam juntos; `workspace_id`, título,
    `agent`, `model`, `tokens_*`, `time_*`, `permission`, `slug`, `parent_id`
    e `fork_*` são preservados;
  - projeto de destino precisa existir (`NOT NULL` + FK); sessão já no destino
    é recusada;
  - **nada é re-parentado** em `session_message`, `message`, `part`, `todo`,
    `instruction_*`, `session_inbox`, `session_pending`, `session_share`,
    `event`, `event_sequence`, `permission` (referenciam `session id`, não a
    relação sessão→projeto);
  - **não edite `data/vfp.db`** (`sessions` do VFP é reinserido do `opencode.db`
    a cada sync); o VFP é ressincronizado depois (`opencode.sync()`);
  - OpenCode rodando + **backup**; campos vivos (`time_updated`,
    `session_message`, `time_idle`, `time_viewed`, `time_suspended`,
    `resume_attempts`, `idle_outcome`, `time_archived`) continuam mudando;
    reinicie o app se parecer estranho;
  - devolve **antes/depois** + **SQL de desfazer**; reversível.
  - Cuidado ao mover a sessão que está em uso agora.
- **Área de Risco** (na edição): **Excluir projeto…**, confirmação digitada
  (nome ou `EXCLUIR`), escolha de **reassociar as sessões** a outro projeto
  antes, aviso de **`ON DELETE CASCADE`**: apaga `session` v1 + `session_v2` do
  projeto e em cadeia `message`, `part`, `todo`, `instruction_*`, `session_*`;
  `project_directory`, `worktree`, `permission` também; **nada no disco é
  apagado**; irreversível; backup. 
- Não confundir com a aba **Projetos** (`data/vfp.db`.`projects`, inclui PM2 e
  manuais) — esta aqui é `opencode.db`.`project`.

## Aba Banco OpenCode

- Lista as tabelas de `opencode.db` com a contagem de registros.
- Grid paginado com filtro por texto, ordenação por coluna e prévia truncada
  dos campos de texto.
- A busca cobre as primeiras 4000 caracteres de cada coluna; colunas grandes
  (`data`, `metadata`, `payload`, `summary_diffs`, `initial_values`,
  `current_values`) entram apenas com **Busca profunda**.
- CRUD completo: inserir, editar e excluir registros. As escritas são feitas
  direto no banco do OpenCode, com chaves estrangeiras ativas.
- Somente tabelas e colunas existentes no schema são aceitas (sem SQL livre).

## Aba Sessões

- Barra superior com busca (título, projeto, caminho, ID), filtro por projeto e
  por origem.
- Seletor **Colunas**: escolha quais colunas aparecem e a ordem delas
  (preferência salva no navegador); clique no cabeçalho para ordenar.
- Botão **Continuar ↗** abre a sessão no OpenCode em uma nova janela de
  terminal (`-s <id>`, na pasta da sessão); **Copiar caminho** copia o
  diretório.
- **Exportar CSV**: baixa a tabela (filtrada/ordenada) como CSV (UTF-8 com
  BOM, separador `;`), arquivo `vfp-sessoes.csv`.
- Botão **Editar sessões**: liga o modo de edição da tabela de sessões
  (grava no `opencode.db`, tabelas `session_v2` + espelho `session` v1;
  **faça backup**; o OpenCode pode estar escrevendo ao mesmo tempo):
  - **Duplicar** uma sessão existente: copia o registro + a conversa
    (`session_message` + `session_part`, ids de mensagem remapeados), novo
    id `ses_...`, título com " (cópia)", timestamps novos, sem
    share/arquivamento; tabela v1 `session` e histórico v1 NÃO duplicados;
    transação única;
  - **Nova sessão vazia**: cria uma sessão nova e vazia (sem mensagens)
    no projeto escolhido;
  - **Excluir** a sessão atual / **Deletar sessão atual**: apaga
    `session_v2` + `session` v1; **irreversível**; em cascata
    (`ON DELETE CASCADE`) remove `session_message`, `session_part`,
    `message`, `part`, `todo`, `session_inbox`, `session_pending`,
    `session_share`; nada no disco é apagado; confirmação antes;
  - **Transferir…** / **Transferir sessão de projeto**: move a sessão para
    outro projeto com todas as precauções (mesma rota `ms/sessions/:id/move`
    da aba **Projetos + Sessões**);
  - **Editar**: edita título, pasta (`directory`), slug e agent
    (`session_v2` + espelho v1; a mudança de projeto é pelo transferir);
    edição de campos crus também na aba **Banco OpenCode** / **Projetos +
    Sessões**.
- VFP ressincroniza após cada alteração; `POST /api/sync` força.

## Estrutura

```
public/         interface (HTML/CSS/JS puro)
server/db.js    banco SQLite do VFP
server/opencode.js  leitura do OpenCode + descoberta de portas + abrir sessão
server/opencode-admin.js  consulta e CRUD do banco do OpenCode + mestre-detalhe
server/fsbrowse.js  navegação no disco local (somente leitura)
server/api.js   rotas JSON
server/server.js  HTTP + agendador
PROMPT.md       prompt para recriar/estender o sistema
```
