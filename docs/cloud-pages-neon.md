# Site Pages + backend Neon — correção (nada local)

## Requisitos aplicados
- Site único `https://linkportal.github.io/VFP/`. 
- **Sem `localhost`, `127.0.0.1`, `192.168.15.10`, rede local, tunnel, framework local.** 
- **GitHub** repo `linkportal/VFP` + **GitHub Pages** shell; Pages **não contém db**. 
- **Cloud db Neon.com** `vfp`; **Neon Functions** backend público HTTPS. 
- **OpenCode `opencode.db` local por enquanto**; migração gradual p/ VFP; `opencode.db` não no GitHub. 
- Código local só p/ dev teste + teste local db; produção só cloud Neon. 

## Erro anterior
- App revertido perdia `VFP_API_BASE`; `api()` caía p/ `http://127.0.0.1:3130`. 
- No celular/outro PC `127.0.0.1` = cliente; Pages `https`→http local = mixed content; CORS + local access pedidos. 
- Projetos renderizados com `http://localhost:port`. 
- Confusão Pages shell estático × backend × cloud db. 

## Fix no `public/js/app.js`
- `PUBLIC_API_BASE = https://br-nameless-queen-besiugae-vfpapi.compute.c-9.us-east-2.aws.neon.tech`. 
- `resolveApiBase()`. 
- `api()` `fetch(resolveApiBase() + '/api' + ...)`. 
- `X-Vfp-Token`. `localStorage['vfp.apiToken']`. 
- `localStorage['vfp.apiBase']`. 
- `window.VFP_API_BASE`, `window.VFP_TOKEN`. 
- `renderOffline` = **Conectar backend Neon** + base + token + Conectar/Limpar/Tentar; não sugere local. 
- Remove `http://localhost`, `http://127.0.0.1`, `http://192.168`. 
- Links `http://localhost:port` removidos. 
- Scan `public/` + navegador network + `suspect=[]`. 

## Backend Neon Functions `vfpapi`
- `cloud/vfp-api.mjs`. 
- adapter CJS `server/api.js`→web `fetch`. 
- Neon project `vfp`, branch linked. 
- region `aws-us-east-2`. 
- `DATABASE_URL`. 
- `VFP_API_TOKEN`. 
- `VFP_CORS_ORIGINS=https://linkportal.github.io`. 
- **Fail closed.** 
- `X-Vfp-Token`. 
- CORS `Content-Type`, `X-Vfp-Token` correto `X-Vfp-Token`; allow `Content-Type`,`X-Vfp-Token`. 
- Origin `https://linkportal.github.io`, `*.github.io`. 
- `OPTIONS`. 
- `/health`. 
- `POST`,`PUT`,`DELETE`,`GET`. 
- strips `Content-Length`. 
- **Funciona `GET /api/bootstrap`.** 

## App `server/db.js`
- `node:sqlite`→`pg`. `DATABASE_URL`. `ensureSchema`. 
- `projects`,`sessions`,`config`,`activity`. 
- `opencode.db`. `opencode-admin`. `opencodeDb`. 
- verified Neon + `PRAGMA`. 

## Limites reais honestos
- GitHub Pages não roda Node; precisa backend. 
- Neon db sem backend não torna app local. 
- **Sessões/projetos OpenCode** (`opencode.db`, session CRUD, `opencode-admin`, PM2, `opencode.sync` reads, disco disco, **Admin/Deploy** local, **Admin/Backup** `opencode.db` + code, `/api/sessions/:id/open`, `/api/fs/*`) **não funcionam no Neon Function até worker local/cloud proxy/migração**. 
- `opencode.db` local por enquanto; cloud `vfp.db` ok. 
- **Admin actions precisam token** no browser; shared secret no browser menos ideal; Neon Auth/JWT/API key p/ prod. 

## Teste real
- `node --check`. 
- `neon functions deploy`. 
- `GET /health`. 
- `GET /api/bootstrap`. 
- CORS `Origin`. 
- `401`. 
- Browser Pages network scan. 
- **Não testei login auth Neon Better Auth; só shared secret.** 
- **Não testei outro PC + celular com token injetado neste navegador**; verifique `localStorage vfp.apiToken`. 
- **Não testei que `VFP_API_TOKEN` não printar/print; guardado local temp seguro fora repo.** 
- `git` `.gitignore`. 
- `pm2`. 

## Checklist outro PC + celular
1. abrir `https://linkportal.github.io/VFP/`. 
2. colar token `VFP_API_TOKEN`. 
3. `Conectar Neon`. 
4. ver Network `https://*.neon.tech`. 
5. ver console sem `localhost`, `127.0.0.1`, `192.168`. 
6. `401` = token errado/ausente; `503`=backend secret; `CORS`=origin; `404`=rota; rotas OpenCode=local exception. 

