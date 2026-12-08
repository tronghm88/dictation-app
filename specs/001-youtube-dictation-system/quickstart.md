# Quickstart: YouTube Dictation System (Phase A)

How to run the monorepo locally and check the main flows. Commands are the **planned**
interface; they become real when the setup tasks are done.

## Prerequisites

| Tool | For | Notes |
|---|---|---|
| Node.js LTS + npm (7+) | api, web, packages | npm workspaces |
| Docker | local Postgres, api/web images | |
| Python 3.11 + uv | worker | Mac with Apple Silicon for the real pipeline |
| Homebrew: `yt-dlp`, `ffmpeg`, `deno` | worker | update yt-dlp weekly (R-04) |

## Repository layout

```text
apps/api        NestJS backend          → Docker image → VPS
apps/web        React PWA               → Docker image → VPS
apps/worker     Python pipeline (uv)    → launchd on Mac mini
packages/grading    shared grading logic (web + api)
packages/contracts  OpenAPI + JSON Schemas (+ generated TS types)
packages/tsconfig   shared TS/lint config
infra/compose   docker-compose.yml, backup
infra/nginx     sample site config for the existing host nginx
infra/launchd   worker LaunchAgent plist
```

## Local development

```bash
npm install
cp apps/api/.env.example apps/api/.env          # DATABASE_URL, JWT secrets (local values only)
# AI reports (optional locally): AI_REPORTS_ENABLED=true, AI_PROVIDER=anthropic|openai|gemini,
# AI_MODEL=<model id>, AI_API_KEY=<your key> — never commit .env
docker compose -f infra/compose/docker-compose.dev.yml up -d postgres
npm run prisma:migrate -w apps/api
npm run seed:owner -w apps/api -- --email you@example.com  # prompts for a password
npm run dev -w apps/api    # http://localhost:3000/api
npm run dev -w apps/web    # http://localhost:5173
```

Worker (on the Mac mini or any Apple Silicon Mac):

```bash
cd apps/worker
uv sync
uv run worker register --api http://localhost:3000 --name "Mac mini"   # shows a user code
# confirm the code in the web app: Settings → Workers
uv run worker run-once            # one cycle: ≤ N transcribe jobs
```

## Tests

```bash
npm test -w packages/grading                # unit, test-first (Principle IV)
npm test -w apps/api                        # unit + integration (Testcontainers Postgres)
npm test -w apps/web                        # components
npm run e2e -w apps/web                     # Playwright, stubbed YouTube player
cd apps/worker && uv run pytest            # pipeline with fake ASR/LLM
```

## Validation scenarios (map to spec Success Criteria)

| # | Scenario | Expected | SC |
|---|---|---|---|
| V1 | Add a 10-min English video, run `worker run-once` | status `ready`, sentences and translations visible after completion | SC-001 |
| V2 | Play 30 random sentences on 3 videos (real player, desktop Chrome, Safari, Firefox) | > 90% without neighbour words | SC-002 |
| V3 | Select a 1.5 s range inside a sentence, play | plays that range only, stops at its end | SC-003 |
| V4 | Open lesson with Playwright 4G throttling | < 1 s to interactive lesson | SC-004 |
| V5 | Type answer, press Enter | feedback < 100 ms (no network call) | SC-005 |
| V6 | Replay sentence 9×, reveal 1 word, open the lesson in another browser | same sentence, replay 9, level 2, word revealed, empty input | SC-006, FR-032b |
| V7 | Run grading named tests (contracts/grading-lib.md) | all pass | SC-007 |
| V8 | Inspect vocabulary of 3 videos | every item matches words in its sentence | SC-008 |
| V9 | Compare a weekly report with `/stats` for the same week; inspect what is sent to the AI | all numbers equal; AI input has only aggregates + word pairs (no email/name/IDs/audio/sentences) | SC-009, FR-065b |
| V9c | Set `AI_REPORTS_ENABLED=false`, finish a lesson; then switch locale vi → en | report shows rule insights, `aiStatus=disabled`; English text without a new AI call | FR-069, FR-066c |
| V9b | Change `AI_PROVIDER`/`AI_MODEL` (e.g. anthropic → gemini), restart api, finish a lesson | a report is produced by the new provider; `reports.provider/model` updated | FR-068 |
| V10 | Stop the worker, practise a ready lesson | works normally | SC-010 |
| V11 | Correct a sentence from 3 to 6 words | grading uses 6 words; range replay works; non-matching vocab hidden | FR-030, FR-030a |
| V12 | Redo a completed lesson the next day | completed-lesson count unchanged; active minutes added | FR-072 |
| V13 | On a phone: add a video, review 10 flashcards by touch, open a dictation lesson | add and review work; lesson shows "use a computer" | SC-012, FR-082 |

## Deployment (independent per service)

- **api**: build image → push → on VPS `docker compose pull api && docker compose up -d api`
  (runs `prisma migrate deploy` first; production migrations need human approval).
- **web**: build image → push → `docker compose pull web && docker compose up -d web`.
- **worker**: on the Mac mini `git pull && uv sync`, then `launchctl kickstart` the agent.
  Deploy the api before the worker when the ingest contract changes (research R2).
