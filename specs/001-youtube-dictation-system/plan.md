# Implementation Plan: YouTube Dictation System (Phase A)

**Branch**: `001-youtube-dictation-system` | **Date**: 2026-12-05 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/001-youtube-dictation-system/spec.md`
(+ plan prompt in `spectask-prompts.md`)

## Summary

Build the phase-A dictation product from the PRD: a learner pastes a YouTube link, a home
worker prepares a sentence-by-sentence lesson (transcript, word timings, sentence split,
Vietnamese translation, vocabulary) with local AI, and the learner practises in a PWA with
client-side grading, the replay-based hint ladder, time-range replay, a Leitner notebook,
statistics, AI reports and a streak. AI reports are written by a configurable cloud provider
(Anthropic, OpenAI or Google Gemini): code chooses number-based insights, the AI returns only
JSON insight codes for semantic judgements on word-error pairs, and the api renders the text in
the learner's language (constitution 2.0.0). The PWA is **desktop-first**: dictation runs on desktop
browsers; mobile gets a responsive layout for adding videos, flashcards, notebook, stats,
streak and reports.

Code lives in **one monorepo** with **three independently deployable services** — `apps/api`
(NestJS monolith, VPS), `apps/web` (React PWA, VPS), `apps/worker` (Python, Mac mini) — and
two shared libraries: `packages/grading` (grading rules used by web and api) and
`packages/contracts` (OpenAPI + JSON Schemas used by all three). Details: [research.md](./research.md).

## Technical Context

**Language/Version**: TypeScript (Node.js LTS) for api, web and packages; Python 3.11 for worker
**Primary Dependencies**: api — NestJS, Prisma, Argon2, @nestjs/schedule, official AI SDKs
(`@anthropic-ai/sdk`, `openai`, `@google/genai`) behind one interface; web — React, Vite,
PWA plugin, TanStack Query, YouTube IFrame Player API; worker — yt-dlp, ffmpeg, mlx-whisper,
whisperx (align), spaCy, wordfreq, mlx-lm, httpx, pydantic; monorepo — npm workspaces, uv
**Storage**: Postgres 16 (only store); worker keeps audio only temporarily on local disk
**Testing**: Vitest (packages, web), Jest + Testcontainers (api), Playwright (web e2e), pytest (worker); contract tests against OpenAPI / JSON Schema
**Target Platform**: Linux VPS with Docker Compose (api, web, Postgres, backup) behind the owner's existing host nginx + Cloudflare Origin Certificate (R13);
macOS on Mac mini M4 (worker, launchd); browsers: desktop Chrome, Safari, Firefox for
dictation (primary); mobile Safari/Chrome for the responsive mobile features (flashcards,
add video, lists, stats)
**Project Type**: web application (PWA + API) + background worker, in a monorepo
**Performance Goals**: lesson of a 10-min video opens < 1 s on 4G; answer feedback < 100 ms on client
**Constraints**: audio and full transcripts never leave the worker; only anonymised report
input goes to the configured AI provider; DB not reachable from
the Internet; worker has no inbound port; ≤ N videos/day; learning works with worker off
**Scale/Scope**: 1 learner (phase A), data model ready for more; ~1 video/day; ~150 sentences per 10-min video; ~12 screens

No `NEEDS CLARIFICATION` remains: unknowns were resolved in research.md. Items marked
**Verify** there (library behaviour on M4, player stop accuracy, library licences) are confirmed in
the first spike tasks, not open requirements.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

Constitution v1.0.0. Result: **PASS** (pre-research) and **PASS** (post-design).

| Principle | Gate | Pre | Post-design evidence |
|---|---|---|---|
| I. Privacy and Controlled AI Use (2.0.0) | Audio deleted in `finally`; lesson data built by local AI; reports via configurable provider with anonymised input; no secrets in repo | ✅ | R9 (finally-delete, local mlx-lm for vocab/translation); R12 AI input = aggregates + word pairs only (no account data, sentences, audio; unit-tested); R16 provider/model/key from env, key never logged; Keychain for device token |
| II. Code Computes, AI Interprets | Numbers and error pairs by code; LLM output validated; report input stored | ✅ | R10 simple error rules in code; api re-checks vocab `wordRange`; R12 AI returns only schema-checked codes, numbers rendered by code from `reports.input`; rule insights by code; provider/model/prompt version stored; api recomputes score/errors (R3) |
| III. Per-User Isolation | `user_id` everywhere; device token hashed, revocable, ingest-only; untrusted ingest | ✅ | data-model.md global rules; `devices`, `device_auth_requests`; JSON Schema + size/rate limits |
| IV. Test-First for Learning Logic | Tests before code for grading, ladder, score, errors, Leitner, streak | ✅ | R14; grading-lib.md named tests; tasks phase will order tests first |
| V. Simplicity First | Baseline: 1 NestJS monolith, 1 Python worker, 1 PWA, Postgres + jobs table | ✅ | 3 deployables = the baseline; no broker/cache/vector store; npm workspaces only (no Nx/Turborepo); 2 shared packages with stated reasons (R3). The backup container (NFR-11) is infrastructure, not an application service; HTTPS (NFR-03) uses the existing host nginx, so no extra proxy container |
| VI. Resilient, Idempotent Pipeline | Pull model; idempotent upsert; stuck-job reaper; raw words stored; learning independent of worker | ✅ | R6 claim SQL + reaper; upsert by `(user_id, youtube_id)`; `words` table kept server-side; SC-010 / V10 |
| VII. Configuration over Hard-Coding | Thresholds in config, no code change to tune | ✅ | data-model.md §7 config table; `users.settings` overrides |
| Workflow gates | PRD traceability, human approval for prod deploy & migrations, legal before phase B | ✅ | spec cites PRD IDs; quickstart deployment notes; phase B out of scope |

Deviations from the PRD introduced by clarifications or this plan (not constitution violations):

| Change | Reason |
|---|---|
| Partial replay by time range instead of word range (F-07, F-10 small-segment padding) | Clarification Q4 (owner decision) |
| Sentence translation step added to the worker; `segments.translation_vi` | Clarification Q1 |
| New tables/columns: `refresh_tokens`, `device_auth_requests`, `lesson_progress`, `lesson_completions`, attempt `status/hint_level/revealed_word_idx/score`, `videos.status/last_error`, report `status/period` | Clarifications Q2/Q3, R5, R11, R12 |
| Endpoints added: `/auth/device/token`, `/auth/refresh`, `/attempts/{id}` PATCH, `/attempts/{id}/finish`, `/progress/{videoId}`, `/activity`, `/segments/{id}/report`, `/devices` | Needed by FR-002, FR-032/032b, FR-071, FR-029 |
| Dictation desktop-only; mobile limited to add video, lists, flashcards, notebook, stats, streak, reports (NFR-12, F-09 mobile buttons, H-08 tap) | Clarification 2026-12-05 (owner decision) |
| npm workspaces instead of pnpm | Owner decision 2026-12-05 |
| Auto-repeat of the current sentence removed (F-06) | Owner decision 2026-12-05 (found by /speckit-analyze) |
| `segment_reports` table for wrong-answer / wrong-proper-noun reports | Needed by FR-029 / H-09 (found by /speckit-analyze) |
| Error types by simple rules, no `sound_alike` (F-31) | Owner decision 2026-12-05; sound-alike confusions are commented on by the AI report (R10, R12) |
| AI reports via configurable cloud provider in the api; no worker `evaluation` job (F-37, NFR-05, PRD §12) | Owner decision 2026-12-05; constitution amended to 2.0.0 |
| Report = rule insight codes + AI insight codes (JSON only) + localized templates, instead of AI free text (F-36) | Owner decision 2026-12-05 |
| Host nginx + Cloudflare Origin Certificate instead of a Caddy container (R13); api `TRUST_PROXY` setting | Owner decision 2026-12-07: nginx and the certificate already exist on the VPS |
| Vocabulary and translation stay local (unchanged) | Owner decision 2026-12-05: avoids sending video sentences to a cloud provider (R-02) |

**Recommendation**: update the PRD with these owner decisions (time-range replay, auto-repeat removed, sentence
translation, desktop-first dictation, simple error types, cloud AI reports) so the PRD and the
spec stay consistent.

## Project Structure

### Documentation (this feature)

```text
specs/001-youtube-dictation-system/
├── spec.md
├── spectask-prompts.md
├── plan.md                         # this file
├── research.md                     # Phase 0
├── data-model.md                   # Phase 1
├── quickstart.md                   # Phase 1
├── contracts/
│   ├── public-api.openapi.yaml     # learner API (web ↔ api)
│   ├── ingest-api.md               # worker ↔ api protocol and rules
│   ├── ingest.schema.json          # JSON Schemas for ingest payloads
│   └── grading-lib.md              # shared library interface + required named tests
├── checklists/requirements.md
└── tasks.md                        # Phase 2 (/speckit-tasks)
```

### Source Code (repository root)

```text
package.json                 # root scripts + "workspaces": ["apps/api", "apps/web", "packages/*"]
package-lock.json            # one lock file for all TS workspaces
.github/workflows/
├── api.yml                  # paths: apps/api/**, packages/grading/**, packages/contracts/**
├── web.yml                  # paths: apps/web/**, packages/grading/**, packages/contracts/**
├── worker.yml               # paths: apps/worker/**, packages/contracts/schemas/**
└── packages.yml             # paths: packages/** (tests for shared libs)

apps/
├── api/                     # NestJS modular monolith → Docker image
│   ├── prisma/              # schema.prisma, migrations/, seed
│   ├── src/
│   │   ├── auth/  devices/  videos/  ingest/  jobs/  lessons/
│   │   ├── practice/  notebook/  stats/  reports/  streak/
│   │   ├── ai/              # AiStructuredProvider + adapters: anthropic.ts, openai.ts, gemini.ts (R16)
│   │   ├── reports/         # input builder, insights/catalog.ts (rules + ai codes), i18n/{vi,en}.json
│   │   ├── common/          # user-scoped repository helper, problem details, config
│   │   └── main.ts
│   ├── test/                # unit/, integration/ (Testcontainers), contract/
│   └── Dockerfile
├── web/                     # React PWA → Docker image (static files)
│   ├── src/
│   │   ├── features/        # videos/, lesson/ (player, time bar, input, hint panel),
│   │   │                    # notebook/, flashcards/, stats/, reports/, streak/, settings/
│   │   ├── player/          # YouTube IFrame wrapper, rAF stop loop, range replay
│   │   ├── api/             # typed client from packages/contracts
│   │   └── app/             # routing, auth, PWA registration
│   ├── tests/               # component tests; e2e/ (Playwright)
│   └── Dockerfile
└── worker/                  # Python 3.11, uv project → launchd on Mac mini
    ├── pyproject.toml
    ├── src/worker/
    │   ├── cli.py           # register, run-once
    │   ├── api_client.py    # ingest API, contract header, Keychain token
    │   ├── pipeline/        # download.py, transcribe.py, align.py, segment.py,
    │   │                    # vocab.py, translate.py, validate.py, cleanup.py
    │   ├── models/          # pydantic models generated from packages/contracts/schemas
    │   └── config.py
    └── tests/

packages/
├── grading/                 # @dictation/grading — pure TS (contracts/grading-lib.md)
│   ├── src/  normalize.ts diff.ts ladder.ts score.ts errors.ts vocab.ts config.ts
│   ├── data/                # contractions, numbers, uk-us spelling, function words, word list
│   └── test/
├── contracts/               # @dictation/contracts
│   ├── openapi.yaml
│   ├── schemas/ingest.schema.json
│   └── src/                 # generated TS types (do not edit)
└── tsconfig/                # shared tsconfig + eslint config

infra/
├── compose/                 # docker-compose.yml (prod), docker-compose.dev.yml, backup/
├── nginx/                   # dictation.conf: sample site config for the existing host nginx
└── launchd/                 # com.dictation.worker.plist
```

**Structure Decision**: monorepo with `apps/` (one folder per deployable service) and
`packages/` (shared libraries). Each app has its own Dockerfile or runtime setup, its own CI
workflow with path filters, and its own version, so api, web and worker deploy independently
(research R2). Shared code is limited to `grading` and `contracts` (research R3). The worker is
a uv project outside the npm workspaces because it is Python; it shares only the JSON Schemas.

## Delivery Order (input for /speckit-tasks)

Follows spec priorities; each step is independently testable.

1. **Foundation**: monorepo skeleton, CI per app, Postgres + Prisma schema, auth (owner seed,
   login, refresh), device flow, user-scoped repository helper, contracts package.
2. **Spike (Verify items)**: mlx-whisper + whisperx align on M4; memory with a 7–8B 4-bit model;
   player stop accuracy on desktop browsers; licences of word lists/stemmer.
3. **US1 (P1)**: add video, jobs table + claim/reaper, worker pipeline to segments + words
   (vocabulary and translation can return empty at first), video list with status/error.
4. **US2 (P1)**: lesson endpoint, player + time-range replay, grading package (test-first),
   attempts/progress/resume, corrections, redo.
5. **US3 (P1)**: hint ladder UI on top of `packages/grading`.
6. **US4 (P2)**: worker vocabulary + translation, notebook, Leitner cards.
7. **US5 (P2)**: error classification on finish, stats endpoint and screen.
8. **US6 (P3)**: report input builder, insight catalogue + rule insights (test-first),
   AI provider interface + adapters with JSON Schema output, AI step with validation and
   retries, i18n rendering (vi, en), reports screen.
9. **US7 (P3)**: activity tracking, lesson completions, streak and heatmap.
10. **Operations**: Compose prod stack, host nginx sample config, backups, worker launchd, runbook.

## Risks

| Risk | Impact | Mitigation |
|---|---|---|
| mlx-whisper output does not feed `whisperx.align()` cleanly on M4 | Pipeline blocked | Spike first (step 2); fallback: whisperx transcription on CPU for alignment only |
| Local 7–8B model gives weak Vietnamese translations | Lower learning value | Mark as machine translation; try 2–3 models (PRD §12); translation optional per sentence |
| IFrame stop accuracy differs between desktop browsers | SC-002 fails in one browser | Measure in spike on Chrome/Safari/Firefox; tune `player.padMs`; rAF loop |
| yt-dlp breaks after YouTube changes (R-04) | New videos delayed | Weekly update; retries; learning unaffected (SC-010) |
| Single maintainer for 3 deployables | Operational load | Simple Compose stack, path-filtered CI, runbook in quickstart |

## Complexity Tracking

No constitution violations. The table below records choices a reviewer might question.

| Choice | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| AI provider interface with 3 adapters | Owner requires switching between Anthropic, OpenAI and Gemini without code changes (FR-068) | A single hard-coded provider would need code changes to switch |
| Two shared packages (`grading`, `contracts`) | Same grading on client and server; same contracts across 3 deployables in 2 languages | Duplicating logic would let client and server disagree on scores and statistics |
| Ingest contract accepts current + previous major version | api and worker deploy independently | Lock-step deploys would break the "deploy independently" requirement |
| Backup container in Compose | Off-VPS daily backup (NFR-11) | Not optional: required by the NFR |
