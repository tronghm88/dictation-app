# @dictation/api

NestJS modular monolith: learner API (`/api/...`) and ingest API for the worker (`/api/ingest/...`).

## Environment variables

Create `apps/api/.env` for local development (never commit it). Required variables fail the
start-up when missing (`src/common/config`). Secrets are never logged.

| Variable | Required | Default | Notes |
|---|---|---|---|
| `DATABASE_URL` | yes | — | e.g. local Postgres from `infra/compose/docker-compose.dev.yml` |
| `JWT_ACCESS_SECRET` | yes | — | ≥ 32 characters, random (`openssl rand -base64 48`); HS256 |
| `PORT` | no | `3000` | |
| `ACCESS_TOKEN_TTL_S` | no | `900` | 15-minute access token (research R5) |
| `REFRESH_TOKEN_TTL_DAYS` | no | `30` | |
| `WEB_PUBLIC_URL` | no | `http://localhost:5173` | device flow `verificationUrl` = `<WEB_PUBLIC_URL>/settings/workers` |
| `COOKIE_SECURE` | no | `true` | set `false` only for local http |
| `TRUST_PROXY` | no | off | reverse proxy allowed to set `X-Forwarded-For`: `loopback` (nginx on the same VPS), IPs/CIDRs, or a hop count. Off locally. `true` is refused (clients could fake their IP) |
| `LOGIN_RATE_LIMIT_MAX` | no | `5` | failed logins allowed per email + IP in one window, then `429` |
| `LOGIN_RATE_LIMIT_WINDOW_S` | no | `900` | rate-limit window (15 minutes) |
| `INGEST_RATE_LIMIT_MAX` | no | `60` | ingest requests (`/api/ingest/jobs/*`) allowed per worker device in one window, then `429` |
| `INGEST_RATE_LIMIT_WINDOW_S` | no | `60` | ingest rate-limit window |
| `AI_REPORTS_ENABLED` | no | `false` | research R16 |
| `AI_PROVIDER` | when AI on | — | `anthropic` \| `openai` \| `gemini` |
| `AI_MODEL` | when AI on | — | free text model id |
| `AI_API_KEY` | when AI on | — | secret; redacted from logs and errors |
| `AI_TIMEOUT_MS` | no | `60000` | |
| `AI_MAX_OUTPUT_TOKENS` | no | `4000` | |

Server-side defaults that are not environment variables (job retry limits, stuck-job reaper
interval, daily video limit, segmentation, device-flow expiry) live in `SERVER_DEFAULTS` in `src/common/config/config.ts`
(data-model.md §7).

Local Postgres values from the dev compose file:
`DATABASE_URL=postgresql://dictation:dictation_dev_only@localhost:5432/dictation`.

## Commands

```bash
npm run prisma:migrate -w apps/api          # dev migrations (production: human-approved `prisma migrate deploy`)
npm run seed:owner -w apps/api -- --email you@example.com   # prompts for the password (hidden); needs DATABASE_URL
npm run seed:fixture -w apps/api            # one ready fixture lesson (dev / tests)
npm run dev -w apps/api
npm test -w apps/api                        # unit + contract
npm run test:integration -w apps/api        # Testcontainers Postgres (Docker required)
```
