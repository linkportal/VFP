# Prompt — criar o sistema VFP

Copie o texto abaixo para recriar ou estender este projeto em outra máquina.

---

Crie um sistema chamado **VFP** (painel de controle de projetos e portas), na
pasta `C:\Dados\OneDrive\Codigo\MeuCodigo\VFP\VFP4`, com as seguintes
características:

1. **Objetivo**: centralizar todos os projetos criados/abertos no OpenCode,
   listar as portas usadas por cada um, mostrar as sessões recentes e permitir
   anotações e ajustes manuais, sem depender de serviços externos.

2. **Stack**: Node.js 22+ com `node:sqlite` embutido e HTTP nativo (`node:http`).
   **Nenhuma dependência npm**. Front-end estático em HTML/CSS/JS puro.
   O servidor do próprio VFP deve escutar na porta **3130** e ser gerenciado
   pelo PM2 (`autorestart: true`, `pm2 save`), com script VBS na inicialização
   do Windows executando `pm2 resurrect`.

3. **Sincronização com o OpenCode**:
   - Abrir **somente leitura** o banco
     `C:\Users\<usuario>\.local\share\opencode\opencode.db`.
   - Ler `project`, `project_directory` e `session_v2` (com fallback para
     `session`), sem alterar o banco do OpenCode.
   - Cada diretório de projeto vira um registro no VFP, identificado por uma
     chave normalizada (barras `/`, sem barra final, caixa baixa). Incluir
     diretórios que aparecem só nas sessões e também diretórios de apps PM2.
   - Agrupar sessões por diretório, guardando título, quantidade e última
     atividade. Ignorar pastas temporárias `opencode-browser-*`,
     `tool-output`, `snapshot` e `shell/global`.
   - Rodar a sincronização na inicialização, a cada 60 segundos e sob demanda
     pelo botão "Sincronizar".

4. **Descoberta de portas**: para cada diretório, procurar portas em
   `ecosystem.config.js/.cjs/.mjs`, `package.json`, `.env`, `vite.config.*`,
   `.bat` e `.vbs`, usando expressões como `PORT: 3123`, `--port 3050`,
   `PORT=3040` e `localhost:3000`. Ignorar `node_modules`, `.git`, `dist`,
   `out` e `logs`. Também consultar `pm2 jlist` para obter nome, status e
   porta real dos processos gerenciados.

5. **Persistência própria**: banco SQLite em `data/vfp.db` com tabelas
   `projects`, `sessions`, `config` e `activity`.

6. **Interface**: painel com KPIs (projetos, portas ocupadas, sessões, último
   sync), abas **Projetos**, **Portas**, **Sessões**, **Banco OpenCode**,
   **Projetos + Sessões** e **Configurações**; filtros por texto/status; CRUD de projetos; detecção de
   conflito de portas; botões para copiar o caminho e abrir
   `http://localhost:<porta>`; exportação CSV.

   - **Sessões**: barra superior com busca, filtro por projeto e por origem,
     seletor de ordem/visibilidade das colunas (persistido no navegador),
     ordenação ao clicar no cabeçalho e botão **Continuar** que abre a sessão
     no OpenCode numa nova janela de terminal (CLI do OpenCode com `-s <id>`,
     preferindo `opencode-cli` v2; `POST /api/sessions/:id/open`).
   - **Projetos + Sessões** (mestre-detalhe no `opencode.db`): grade mestre de
      `project` + detalhe `session_v2`, botões **Novo projeto**, **Editar
      projeto**, **Duplicar projeto**, **Localizar pasta nesta máquina**
      (`project.worktree`, `project_directory`), **Mudar sessão…** (mover
      sessão entre projetos em transação com todas as precauções) e, na edição,
      **Área de Risco** com **Excluir projeto** + confirmação. 
   - **Banco OpenCode**: grid paginado das tabelas de `opencode.db` (contagem
     de registros, filtro por texto com busca profunda opcional, ordenação
     por coluna) com CRUD completo de registros. Aceitar somente
     tabelas/colunas do schema, sem SQL livre, e manter as chaves estrangeiras
     ativas nas escritas.

7. **Segurança**: limitar tamanho e quantidade de arquivos lidos na varredura;
   permitir escrita no banco do OpenCode apenas pela aba **Banco OpenCode**,
   com aviso e confirmação.

---

Resultado esperado: ao abrir `http://localhost:3130`, o VFP mostra projetos
como Nexo (3123), Motos02 (3050), wacrm (3040) e o próprio VFP (3130), além das
sessões do OpenCode, com botão para atualizar a sincronização.
