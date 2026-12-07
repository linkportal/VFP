# Inventário — bancos de dados locais × nuvem

Realidade verificada nesta máquina (scan recursivo dos projetos em `C:\Dados\OneDrive\Codigo\MeuCodigo`, nomes de chaves de `.env*`, deps, arquivos `*.db/*.sqlite`, e testes read-only de conexão). **Nenhum segredo (chaves/senhas) registrado.**

## Pedido

Usar banco de dados **na nuvem**, incluindo **sistema de e-commerce** e **os outros sistemas**. Correção de rumo sobre pedido anterior que pedia `vfp.db` + `opencode.db` no GitHub.

## Resumo honesto

1. **GitHub ≠ banco de dados.** GitHub Pages / repo guardam **código**; `.gitignore` exclui `*.db`, `*.sqlite*`, `data/`, segredos. Não dá pra rodar app contra `.db` versionado no GitHub. Limite GitHub: **100 MB por arquivo**; `opencode.db` ~9,3 GB + cresce.
2. **`opencode.db` precisa ser local SQLite.** O OpenCode (este harness inclusive) escreve `C:/Users/user/.local/share/opencode/opencode.db`. **Vínculo `opencodeDb` permanece local**; na nuvem só **backup/replicação**. **Pedido anterior “nesta máquina” vs agora “na nuvem”:** por requisito técnico **não** movo `opencode.db`. Banco vivo na nuvem p/ OpenCode exige trocar o OpenCode por backend remoto, não config de repo.
3. **Banco de dados na nuvem = serviço DB remoto**, não GitHub. Opções reais: **Supabase / Postgres (Neon, Render, RDS, Railway), PlanetScale/MySQL, Mongo Atlas, Firebase, Turso/LibSQL, SQL Server** etc. Requer **credenciais + projeto na nuvem + migração + testes por app**.
4. **E-commerce `Motos/Motos02` JÁ está na nuvem!** (app `motos02`, React/Vite + Supabase; GitHub Pages + local; remote `linkportal/Motos02`.) Supabase-compatible `https://lmccsjrbp9hp99d8b1gv.helloreaddy.com`, chaves `VITE_PUBLIC_SUPABASE_URL`, `VITE_PUBLIC_SUPABASE_ANON_KEY`, `@supabase/supabase-js`, `@supabase/ssr`, `firebase`. PostgREST v14.1 `standard public schema`. `.env` + `.env.production` apontam p/ o mesmo host. Leitura read-only confirmada (RLS permitiu) em: `order_headers`, `order_items`, `product_variants`, `product_skus`, `product_categories`, `product_suppliers`, `settings`, `carts`, `cart_recovery`, `coupons`, `promotions`, `payments`… lista PostgREST completa inclui `payable_installments`, `receivable_installments`, `payment_conditions`, `suppliers`, `supplier_listings`, `crm_*`, `marketing_posts`, `videos`, `channel_sites`, `competitors`, `cost_*`, `import_*`, `referrals`. Tabela `_e-commerce` neste repo está vazia; `_Wix`/Wix-API é outro sistema. **`_e-commerce-01`…** ver `_e-commerce\e-commerce-01` (vazia; ver PM2/session `e-commerce-01` apontando p/ pasta local). Honestidade: **“e-commerce já na nuvem” vale p/ Motos02, não p/ TODO e-commerce.**
5. **Migração “todos os sistemas” não é botão único.** Cada projeto tem schema/stack diferente; abaixo lista verificada.

## Já usam nuvem / Supabase / Postgres / Firebase (mas hoje `.env` local ou não verificado)

| Projeto | Stack verificado | Situação | Caminho p/ nuvem |
| --- | --- | --- | --- |
| **Motos/Motos02** (e-commerce + Firebase?) | `@supabase/supabase-js`, `@supabase/ssr`, `firebase`; Supabase cloud | **CLOUD `helloreaddy.com` ativo** (`.env`, `.env.production`) | já na nuvem; migrar só se quiser **Supabase `.supabase.co`** próprio |
| **DeskcommCRM/DeskcommCRM01** | `@supabase/*`, `@supabase/ssr`, `@upstash/redis`; `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_DB_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, Upstash keys | `.env` `@localhost:54321/54322` (**Supabase LOCAL**) | apontar `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_DB_URL`, chaves anon/service_role p/ **Supabase cloud**; `supabase db push`; `SUPABASE_ACCESS_TOKEN`; Upstash cloud `UPSTASH_REDIS_REST_URL/TOKEN`; restart PM2 `e-commerce…`/app |
| **WACRM/WACRM_3** | `@supabase/*`, `@supabase/ssr`; `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | `@127.0.0.1:54321` (**Supabase LOCAL**) | `supabase link` + `supabase db push` p/ cloud; setar URL/chaves cloud; restart `wacrm`/app |
| **_InvistaTop/InvistaTop01** | `render.yaml`, provável backend separado | `_Bak` local; não chegou ao scan de env nesta profundidade | inspecionar `backend/` + `.env*`; identificar DB |

## SQLite local verificado

| Projeto | Arquivo/db | O que precisa p/ nuvem |
| --- | --- | --- |
| **VFP/VFP04** (este app) | `data/vfp.db`, `DB_PATH`, `node:sqlite`; cache `projects/sessions/config/activity` | migrar `server/db.js` p/ **Postgres/Supabase**; `projects`,`sessions`,`config`,`activity`; `sessions` é cache re-derivado do `opencode.db`; sync `replaceSessions`; hoje Admin/Backup só faz backup local `VACUUM INTO` + `integrity_check`; **não** `opencode.db`. |
| **nexo** | `data/nexo.db` | identificar schema + stack server; `sqlite`→Postgres; backup `VACUUM INTO`. |
| **Nexo_novo/Nexo01** | `data/nexo.db` | idem `nexo`. |
| **Realvest** | `realvest.db` | identificar app + schema; `sqlite`→Postgres; backup. |
| **Realvest clone / Realvest demo** | `realvest.db` (indicado) | idem; consolidar evitar db duplicado. |
| **_e-commerce / e-commerce-01** | pasta `_e-commerce\e-commerce-01` **vazia** (2 marcadores); sessão/PM2 `e-commerce-01` aponta p/ pasta | **localizar código real**; e-commerce já verificado em Motos02. |
| **Dolibarr** | `*.db/sqlite` não confirmado (ERP historicamente MySQL/Postgres/MariaDB/SQLite; pasta `data` com `.lock`, docs) | inspecionar `conf/conf.php`; se SQLite→nuvem; se MySQL→MariaDB/MySQL/Postgres cloud + dump/restore. |
| **Odoo-clone** | clone Odoo; Postgres em produção normal | se local SQLite/Postgres local→nuvem Postgres; `odoo-bin -d ...`; dump `pg_dump`. |
| **Whaticket** | CRM/WhatsApp; Postgres+Redis typical | `.env` `DB_*`/`POSTGRES_*`, `REDIS_*`; Postgres cloud + Redis cloud; migrar dump; `npm run db:migrate`. |
| **Izing** | CRM/WhatsApp; Postgres+Redis typical | `.env` `DB_*`, `REDIS_*`; cloud Postgres+Redis; migrate; restart. |
| **CRM / DeskcommCRM / WACRM_1..5** | CRM apps; WACRM_1 FoxPro-ish (`Profiles`,`SysFiles`,`SysFiles`), WACRM_1 CodeCanyon, WACRM_2 Windows exe | inspecionar por app; Supabase/cloud Postgres só se suportado; WACRM_1/2 podem exigir migração custom; não forçar. |
| **Skywork-clone** | app local `.git`, `out`, `_Bak`, `backups`; db não confirmado | inspecionar `package.json`, `.env*`, `server/db`. |
| **Site / DynamicPage / StaticPage / Cacaratiba / Calados / Agix / Dinka / Integrador / MeLi / Motos01/03 / PyZap / Wan / _Wix / fw em Código / VPS / Supabase** | não verificado nesta profundidade | scan individual + cloud target. |

## Supabase project neste repo

- `Supabase/` existe como projeto/marker; **não verificado** linkagem `supabase login` / `SUPABASE_ACCESS_TOKEN`. `supabase` CLI **2.109.1 instalado**. Motos02 usa backend `helloreaddy.com`, **não** `*.supabase.co`, na `.env`. 

## Neon Free — provisionado + verificado (escolha do usuário; deste ponto pra frente Neon)

- **CLI `neon` 9.15.0**; `neon login` OK (profile DEFAULT, org `Link`, `org-raspy-wildflower-24837020`, Free, região `aws-us-east-2`); login `linkportal`. 
- **Skills Neon** instaladas p/ OpenCode. Conta já tinha `motos`. **18 projetos Neon totais** (17 criados grátis + `motos`; org Limita Free até 100): `vfp`, `motos`, `motos02`, `nexo`, `nexo-novo`, `realvest`, `realvest-clone`, `deskcommcrm`, `wacrm`, `odoo`, `dolibarr`, `whaticket`, `izing`, `crm`, `skywork`, `site`, `invista-top`, `wix`. Postgres **18**. 
- **Todos testados** `CREATE TABLE _ping` + `INSERT` + `SELECT` + `DROP`; `OK`. 
- Connection strings **pooled + direct** salvas **fora do repo** em `%TEMP%\opencode\neon-env\<app>.env`, `DATABASE_URL`, `DATABASE_URL_DIRECT`, `NEON_PROJECT_ID`. **Nada impresso; nada commitado; `.gitignore .env*`.** 
- **Cloud db vivo grátis** conforme Neon Free verificado; **não** significa que apps já apontam pra Neon. 

### Piloto verificado `VFP vfp.db` → Neon `vfp`
- `scripts/migrate-vfp-to-neon.cjs` (não destrói local; `ON CONFLICT DO NOTHING`; backup `VACUUM INTO backups/db`; **não imprime segredos**; lote).
- Schema cloud `projects`, `sessions`, `config`, `activity`. 
- `projects` ids `BIGSERIAL`, `port`, PM2, `session_count`, `last_activity`, `time_*`, `notes`, `tags`, `key UNIQUE`, etc.; `sessions` id `TEXT`, `project_key`, `title`, `directory`, `time_updated`, `source`; `config`; `activity`. 
- **Rodado** no projeto Neon `vfp` com `DATABASE_URL_DIRECT`; verificado `local` vs `cloud` contagens + amostra; backup `vfp-cloud-migrate-*.db`. 
- **Cloud counts verificados:** `projects` 24, `sessions` 46, `config` 2, `activity` ~7415+ (`activity` é append-only + `sync` a cada 60s no local; contagem sobe no local + não re-copia automaticamente; verificação match no snapshot). 
- **App VFP ainda roda com `node:sqlite` local `data/vfp.db`**; **não rewired**. Migração cloud = dados + schema + verificação; rewire app requer `node:sqlite`→`pg` + funções síncronas→`async`, migrações, RLS? testes.

### Re-wire por app (honestidade)
- **VFP**: `server/db.js`, `server/api.js`, `server/opencode.js`, `server/admin.js`, `server/opencode-admin.js`; `node:sqlite` síncrono; `DATABASE_URL`; transação `BEGIN IMMEDIATE`→PG `BEGIN`; `?`→`$1`; `INSERT OR IGNORE`→`ON CONFLICT`; `datetime(...)`... auditar. `sessions` cache local/reconstruído pode permanecer local. 
- **nexo**: `node:sqlite`, schema `records`,`users`,`sessions`,`meta`; JSON em `records.data`; async rewrite. 
- **Realvest**: `realvest.db` SQLite; inspecionar schema. 
- **DeskcommCRM**: Supabase app; `SUPABASE_DB_URL`→Neon Postgres serve workers + `pg` + migrations só se Supabase REST/Auth/Storage não forem requeridos; full cloud db Neon NÃO substitui Supabase `@supabase-js`. 
- **WACRM_3**: Supabase; p/ Neon precisa Supabase-compatible PostgREST + Auth + Storage ou rewrite `@supabase-js`→`pg`. 
- **Motos02 e-commerce**: Supabase cloud já; Neon `motos02` provisionado; migração real exige `pg_dump`/`pg_restore` + Supabase→Neon + `@supabase-js`→`pg`/Data API + Auth/Storage + RLS. 
- **Odoo-clone**: Postgres; usar `DATABASE_URL`/`DB_HOST`... + `pg_dump`. 
- **Dolibarr**: conf. DB; mysql/postgres/sqlite; dump. 
- **Whaticket/Izing**: `DB_*`, Redis; migração Postgres + restart + `sequelize`. 
- **CRM/Skywork/Site/Wix/InvistaTop**: inspecionar. 

### Provisionamento reprodutível
```powershell
npm i -g neon@latest
neon login
neon projects list --org-id org-raspy-wildflower-24837020
neon projects create --name vfp --org-id org-raspy-wildflower-24837020 --region-id aws-us-east-2 --no-secrets
neon connection-string --project-id <id> --pooled            # app; NÃO printar/logar
neon connection-string --project-id <id>                     # migration/backup; NÃO printar/logar
```
**Free limits Neon** reconfirmados: 100 projetos; **1 GB/projeto + 20 GB total**; **100 CU-hours/projeto/mês**; 5 GB egress; scale-to-zero; **sem backups Free**; `VACUUM INTO` local + cloud `pg_dump` + testes. 

### Free migration tools
`scripts/migrate-vfp-to-neon.cjs`. Outros apps: `supabase db push` (Supabase→Supabase) OU `pg_dump`/`pg_restore`; SQLite→PG não `VACUUM`; converter schema + testar + FK + counts + sample; **backup antes**. 

### OpenCode `opencode.db`
- **Cloud db vivo para OpenCode NÃO é possível**; SQLite local vivo + WAL + ~9,3 GB + escrita do OpenCode; `opencodeDb` local. Snapshot→Neon/cloud só backup; restore testado; **não** `git push`.

## Backup na nuvem (seguro, sem migração viva)

Caminho reversível p/ “coloca tudo na nuvem” sem quebrar apps: **backup local consistente → nuvem**; db vivo continua local.
- VFP Admin/Backup `VACUUM INTO` + `integrity_check`, `backups/db`, `backups/code`, 30 recentes. Próximo: `backups` num **repo separado `linkportal/VFP-backups`** ou S3/R2/OneDrive + **Git LFS**; **não** no `linkportal/VFP`; `opencode.db` snapshot ~591 MB+ compactado; raw ~9,3 GB; excluir db vivo.
- `vfp.db` ~450 KB snapshot versionado só se quiser; db vivo local.
- `opencode.db` snapshot consistente `VACUUM INTO` + checkpoint + object storage; **OpenCode ainda lê local.**

## Fila sugerida (escolher provider + apps + credenciais)

1. **Supabase/Postgres cloud** p/ `VFP` `vfp.db` (pequeno, simples); testar; `VACUUM INTO` backup antes; dump/restore; manter `opencode.db` local + replicar backup.
2. **DeskcommCRM + WACRM_3** apontar `.env` Supabase local→cloud (+Upstash); `supabase db push`; restart.
3. **Motos02** já cloud; verificar RLS + `SUPABASE_SERVICE_ROLE_KEY` só server; não expor.
4. **nexo / Realvest / Nexo** `sqlite→Postgres`; migração por app.
5. **Odoo-clone / Dolibarr / Whaticket / Izing / WACRM** por app, com dump + restore + teste; cloud Postgres + Redis quando suportado.
6. **Todos**: `.gitignore`, não commitar `.env`/`.db`, backup antes, `PRAGMA foreign_key_check`, testar, Admin/Deploy publicar código, Admin/Backup local + cloud.
