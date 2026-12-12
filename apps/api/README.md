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
| `TRUST_PROXY` | no | off | reverse proxy allowed to set `X-Forwarded-For`: `loopback` (nginx on the same VPS), IPs/CIDRs, or a hop count. Off locally. `true` is refused (clients could fake their IP). With Cloudflare in front, see [docs/trust-proxy.md](../../docs/trust-proxy.md) |
| `LOGIN_RATE_LIMIT_MAX` | no | `5` | failed logins allowed per email + IP in one window, then `429` |
| `LOGIN_RATE_LIMIT_WINDOW_S` | no | `900` | rate-limit window (15 minutes) |
| `INGEST_RATE_LIMIT_MAX` | no | `60` | ingest requests (`/api/ingest/jobs/*`) allowed per worker device in one window, then `429` |
| `INGEST_RATE_LIMIT_WINDOW_S` | no | `60` | ingest rate-limit window |
| `SIGNUP_ENABLED` | no | `false` | spec 003: public sign-up page and `POST /api/auth/signup`. Keep `false` until legal advice (constitution 4.0.0) |
| `SIGNUP_RATE_LIMIT_MAX` | no | `5` | sign-up attempts allowed per IP in one window, then `429` |
| `SIGNUP_RATE_LIMIT_WINDOW_S` | no | `900` | sign-up rate-limit window |
| `SIGNUP_DATA_NOTE_VERSION` | no | `2026-12-1` | version of the data-handling note saved with each sign-up; change it when the note text changes |
| `SHARED_WORKER_ENABLED` | no | `false` | spec 003: a device marked with `device:share` prepares lessons for every active learner. Keep `false` until legal advice |
| `ADMIN_IDLE_TIMEOUT_MIN` | no | `30` | admin session ends after this many minutes without a request |
| `ADMIN_MAX_SESSION_H` | no | `8` | admin session ends this many hours after sign-in |
| `AI_REPORTS_ENABLED` | no | `false` | research R16 |
| `AI_PROVIDER` | when AI on | — | `anthropic` \| `openai` \| `gemini` |
| `AI_MODEL` | when AI on | — | free text model id |
| `AI_API_KEY` | when AI on | — | secret; redacted from logs and errors |
| `AI_TIMEOUT_MS` | no | `60000` | |
| `AI_MAX_OUTPUT_TOKENS` | no | `4000` | |

Server-side defaults that are not environment variables (job retry limits, stuck-job reaper
interval, daily video limit, segmentation, device-flow expiry, waiting videos per learner,
admin page size) live in `SERVER_DEFAULTS` in `src/common/config/config.ts`
(data-model.md §7).

Local Postgres values from the dev compose file:
`DATABASE_URL=postgresql://dictation:dictation_dev_only@localhost:5432/dictation`.

## Commands

```bash
npm run prisma:migrate -w apps/api          # dev migrations (production: human-approved `prisma migrate deploy`)
npm run seed:user -w apps/api -- --email you@example.com   # creates an active learner, or sets a new password (hidden prompt); needs DATABASE_URL
npm run seed:admin -w apps/api -- --email admin@example.com # creates an admin, or sets a new password and ends its sessions
npm run device:share -w apps/api -- --list                  # devices with masked owner email; then:
npm run device:share -w apps/api -- --id <device-uuid> [--off]  # mark (or unmark) the shared worker
npm run seed:fixture -w apps/api            # one ready fixture lesson (dev / tests)
npm run dev -w apps/api
npm test -w apps/api                        # unit + contract
npm run test:integration -w apps/api        # Testcontainers Postgres (Docker required)
```
