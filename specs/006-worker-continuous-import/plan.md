# Implementation Plan: Worker — category on import, always-on mode, YouTube playlist and channel import

**Branch**: `006-worker-continuous-import` | **Date**: 2026-12-23 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/006-worker-continuous-import/spec.md`. Delta on
[specs/005-moderator-lesson-editor/plan.md](../005-moderator-lesson-editor/plan.md) (and through
it on the 004, 003, 002 and 001 plans).

## Summary

Inside the existing api, worker, web app and database (no new deployable, no new third-party
package):

1. **Category on the folder import (Story 1)**: a read-only ingest call lists the library
   categories; the worker gets `worker categories`, `--category-id`, an explicit
   `--create-category`, a terminal picker, and refuses an unattended import with no category.
   The api stops creating a category from a bare name (R1).
2. **Always-on worker (Story 2)**: `worker serve` loops with idle backoff and log-once rules,
   takes the run lock per job, gives a job back cleanly on stop, and writes `status.json` for
   `worker status`. launchd switches from `StartInterval=3600` to `KeepAlive` (R2).
3. **Playlist and channel import (Story 3, admin only)**: the admin creates an import in the admin
   area; a new worker job `list_youtube_source` lists it with one paced flat yt-dlp call; the api
   checks the items and waits for the admin's confirmation (R3, R5, R8). Videos are turned into
   `transcribe` jobs **at claim time**, only when no single job is waiting, under one shared
   `PLAYLIST_DAILY_BUDGET`, one import at a time in confirmation order (R4).
4. **YouTube limiting**: the worker spots 429 / bot-check answers (`youtube_limited`); the api
   sets a per-device cool-down (24 h, doubling within 7 days, max 7 days), stops handing out
   YouTube jobs, and does not count the attempt. No proxies, IP changes or cookies (R6).
5. **Dashboard page**: a new, otherwise empty `/admin/dashboard`, first in the admin navigation,
   with banners for "worker offline", "YouTube cool-down" and "import has failed videos" (R7, R9).

Constitution **v6.1.0**: no amendment needed. Details: [research.md](./research.md).

## Technical Context

**Language/Version**: unchanged — TypeScript (Node.js LTS) for api, web, packages; Python 3.11
for the worker.
**Primary Dependencies**: no new package. Worker uses `yt-dlp` (`--flat-playlist`,
`--sleep-requests`), `argparse`, `difflib`, `signal`, `fcntl` (stdlib). Web reuses TanStack Query,
`admin/ui` primitives (+2 Lucide icon paths).
**Storage**: Postgres 16 — 2 new tables (`playlist_imports`, `playlist_import_items`), `jobs` +1
column, `worker_day_counts` +1, `devices` +2, 3 new enums, new values in `job_type`,
`lesson_origin`, `audit_kind` (one migration, [data-model.md](./data-model.md)). Worker state
folder: `status.json`, `starts.json`, `serve.lock`, `state.json.cooldownUntil`. No object-store
change.
**Testing**: pytest (fakes, fake clock) for category resolution, `serve`, `status`, listing,
limit detection; api Jest unit + integration with Testcontainers (claim-time materialisation and
budget under parallel claims, cool-down, transitions, warnings, URL parser); Vitest for the new
admin pages; Playwright for the admin import flow with a fake worker. Existing suites stay green.
**Target Platform**: unchanged (VPS with Docker Compose; Mac mini M4 worker as a launchd
LaunchAgent; desktop browsers for the admin area).
**Project Type**: web application + background worker, monorepo (unchanged).
**Performance Goals**: a new job is claimed ≤ 2 min after it is queued while the worker is idle
(SC-003; `pollMinS` 60 s, `pollMaxS` 120 s — about 720 small requests a day to the api, well
under the ingest rate limit); claim with materialisation stays one short transaction; Dashboard warnings query < 100 ms.
**Constraints**: all YouTube contact from the worker only, one at a time, with random waits and a
paced listing; single jobs always before playlist videos; never above the worker limit, the api
cap or the playlist budget; device tokens stay limited to `/ingest/*`; admin routes only for
admin accounts; no free-text URL reaches yt-dlp.
**Scale/Scope**: 1 library worker; imports of ≤ 200 videos; a few imports per month; 10 playlist
videos per day by default.

No `NEEDS CLARIFICATION` remains. **Verify** items for the first tasks: yt-dlp flat output fields
(R3), current yt-dlp texts for 429 / bot check (R6), signal delivery during an `mlx` call (R2).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

Constitution **v6.1.0**. Pre-research: **PASS**. Post-design: **PASS**.

| Principle | Gate | Pre | Post-design evidence |
|---|---|---|---|
| I. Privacy and Controlled AI Use | YouTube audio only on the worker, deleted after; no audio or transcript to cloud AI | ✅ | Playlist videos run the existing `transcribe` path (download into the job folder, deleted in `finally`); listing reads metadata only (R3) |
| II. Code Computes, AI Interprets | No new LLM use | ✅ | Item checks, budget, dates and cool-down are code (R4–R6) |
| III. Per-User Isolation | Library rows owned by the library account; admin-only functions; device tokens limited to `/ingest/*`; worker data untrusted | ✅ | New tables carry `user_id` = library account (data-model §2–3); `/admin/playlist-imports` behind the admin session guard; new ingest call for `serves_library` devices only; schema-validated listing result with size limits (contracts) |
| IV. Test-First | New rules tested first | ✅ | R11 list (claim budget, transitions, URL parser, limit detection, category resolution) |
| V. Simplicity First | No new service, broker or scheduler | ✅ | `jobs` table stays the queue; playlist jobs made at claim time (R4); launchd `KeepAlive` instead of a supervisor (R2); no new package |
| VI. Resilient, Idempotent Pipeline | Pull only; idempotent writes; bounded retries | ✅ | Listing is a pulled job; videos upsert by `(library, youtube_id)`; `(import_id, youtube_id)` unique; repeated result/fail no-op; `youtube_limited`/`worker_stopped` re-queue without counting, other failures keep `maxAttempts` (R4–R6) |
| VII. Configuration over Hard-Coding | Budgets, limits, intervals in configuration | ✅ | 5 api variables + 3 worker settings (R10) |
| Administration UI | MASTER.md, status with icon + text, tokens, AA | ✅ | Pages use `admin/ui`, alerts with icon + text; new `alert-warning` style approved by the owner (Clarifications 2026-12-23), added to MASTER.md §5 with the existing warning status colours (R9) |
| Workflow: library private-group only; legal advice | No change to who can see the library | ✅ | Import pages are admin-only; library switch unchanged. Content-rights question deferred by the owner (spec) — see Risks |
| Workflow: human approval | Production migration | ✅ | quickstart §1 (backup, then `prisma:deploy` with approval) |

Changes from the spec found during planning (the playlist order, the category removal guard and the revoked-token behaviour were moved into the spec in Clarifications 2026-12-23; these two stay here):

| Change | Reason |
|---|---|
| A job given back because the worker was stopped (`worker_stopped`) does not count as an attempt | Stopping the service must not fail videos (R2) |
| `worker status` reads local files only | Works when the api is down (R2) |

## Project Structure

### Documentation (this feature)

```text
specs/006-worker-continuous-import/
├── spec.md
├── plan.md                     # this file
├── research.md                 # Phase 0 (R1–R12)
├── data-model.md               # Phase 1 (delta)
├── quickstart.md               # Phase 1
├── contracts/
│   ├── ingest-api-delta.md     # categories call, AudioLessonIn, list_youtube_source, fail codes
│   ├── admin-api.md            # playlist imports, dashboard warnings, category removal
│   ├── worker-cli.md           # categories, import-audio options, serve, status, launchd
│   └── ui-text.md              # routes and Vietnamese UI text
├── checklists/requirements.md
└── tasks.md                    # Phase 2 (/speckit-tasks)
```

### Source Code (files touched or added)

```text
packages/contracts/
├── schemas/ingest.schema.json             # categories, AudioLessonIn, list result, fail codes
├── openapi.yaml                           # admin-api.md + ingest delta
└── src/generated/                         # regenerated

apps/api/
├── prisma/schema.prisma                   # data-model delta
├── prisma/migrations/<ts>_playlist_import/
└── src/
    ├── common/config/config.ts            # PLAYLIST_*, YOUTUBE_COOLDOWN_*, WORKER_OFFLINE_WARN_MIN (R10)
    ├── jobs/jobs.service.ts               # claim: order, cool-down filter, materialisation, playlist_claimed (R4, R6)
    ├── jobs/job-status.service.ts         # item state follows its job (data-model §5)
    ├── ingest/ingest.service.ts           # list_youtube_source envelope + result; fail codes, cool-down (R3, R5, R6)
    ├── ingest/ingest-payloads.ts          # FINAL_FAIL_CODES +5, new schemas
    ├── ingest/library-categories.controller.ts  # NEW GET /ingest/library/categories (R1)
    ├── ingest/audio-ingest.service.ts     # categoryId, createCategory (R1)
    ├── playlist-imports/                  # NEW module
    │   ├── source-url.ts                  # link parser (R8)
    │   ├── item-checks.ts                 # left-out reasons (R5)
    │   ├── playlist-imports.service.ts    # create, list, get, transitions, expected dates
    │   ├── playlist-imports.controller.ts # /admin/playlist-imports*
    │   └── dashboard.controller.ts        # /admin/dashboard/warnings (R7)
    ├── admin/admin-categories.service.ts  # refuse removal while used by an import
    └── audit/audit.service.ts             # new kinds + detail builders

apps/worker/src/worker/
├── cli.py                                 # categories, import-audio options, serve, status
├── importer.py                            # category resolution + picker (R1)
├── serve.py                               # NEW loop, backoff, signals, crash-loop, status.json (R2)
├── runner.py                              # one-cycle API for serve; list_youtube_source; cool-down types
├── api_client.py                          # library_categories(), fail → cooldownUntil
├── config.py                              # serve.*, listSleepRequestsS
├── pipeline/download.py                   # codes for lasting failures; youtube_limited
├── pipeline/youtube_limit.py              # NEW detection table (R6)
├── pipeline/list_source.py                # NEW flat listing (R3)
└── models/ingest.py                       # regenerated

apps/web/src/
├── app/routes.tsx                         # /admin index → dashboard; imports routes
└── admin/
    ├── AdminLayout.tsx                    # LINKS: Tổng quan first, Nhập từ YouTube
    ├── AdminLoginPage.tsx                 # redirect → /admin/dashboard
    ├── DashboardPage.tsx (+ .module.css, test)   # NEW
    ├── ImportsPage.tsx, ImportPage.tsx (+ css, tests)  # NEW
    ├── importsApi.ts                      # NEW adapters
    └── ui/Icon.tsx                        # + home, list-video

infra/launchd/com.dictation.worker.plist   # serve, KeepAlive, ThrottleInterval, ExitTimeOut
apps/worker/README.md, apps/api/README.md, apps/api/.env.example   # docs
specs/004-master-library/spec.md           # writeback: FR-038e changed by FR-004 of this spec
```

**Structure Decision**: no new deployable. One new api module (`playlist-imports`), two new
worker modules (`serve.py`, `pipeline/list_source.py`) plus a small detection module, three new
admin pages.

## Delivery Order (input for /speckit-tasks)

1. **Foundation**: migration + Prisma; config; contracts and generated models; audit kinds.
   Verify R3/R6 yt-dlp outputs on the Mac mini.
2. **Story 1 (P1) Category on import**: ingest categories call; `AudioLessonIn` changes; worker
   `categories`, options, resolution, picker, no-TTY refusal, dry run; spec 004 FR-038e
   writeback; README.
3. **Story 2 (P1) Always-on**: `serve` loop (tests first with a fake clock), stop handling and
   `worker_stopped` in the api, crash-loop delay, `status.json` + `worker status`, launchd
   template, README.
4. **Story 3 (P2) Playlist import**:
   a. URL parser, create/list/get, `list_youtube_source` job + worker listing + result checks;
   b. confirm and claim-time materialisation with the budget and the queue (parallel-claim test);
      item state sync, left-out row delete, re-import rules;
   c. `youtube_limited` detection, cool-down in api and worker;
   d. pause/resume/cancel/delete; category removal guard;
   e. admin pages (imports list, form, detail).
5. **Dashboard (with Story 3)**: warnings endpoint; Dashboard page; nav and redirects; icons.
6. **Docs and E2E**: README tables, `.env.example`, quickstart run on the Mac mini, full
   regression.

## Risks

| Risk | Impact | Mitigation |
|---|---|---|
| **Legal: YouTube terms and content rights (deferred by the owner)** | Access loss, takedown requests; grows with volume | Owner decides before the library leaves the private group (spec open item); low volume by default; YouTube Data API listing kept as a later option (R3) |
| Home IP limited or blocked by YouTube | YouTube stops for the worker and the household | One video at a time, random wait, budget 10/day, paced listing, stop at first sign with doubling cool-down, no evasion (R6); recommended caps 20/day at the start (R10) |
| yt-dlp changes its messages or output | Limiting not detected, or listing fields missing | Detection in one table with tests (R6); null-tolerant listing fields (R3); weekly yt-dlp update (existing rule) |
| Stop signal arrives during a long native `mlx` call | Job not given back within `ExitTimeOut`; launchd kills the process | The api reaper re-queues it after `stuckAfterH`; no data loss (R2 Verify) |
| Two claims overshoot the playlist budget | More YouTube traffic than set | Budget read and counted in the claim transaction under the device row lock and the day-row upsert; parallel-claim test (R4) |
| A paused import blocks the queue for long | Later imports never start | Note on the import page ("các import sau phải chờ"); the admin cancels or resumes (owner's choice, Clarifications) |

## Open items for the owner

1. **Legal question** (deferred in the spec): stays open; no task depends on it.

(The `alert-warning` style was approved on 2026-12-23; see spec Clarifications.)

## Complexity Tracking

No constitution violations. Choices a reviewer might question:

| Choice | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| Playlist jobs made at claim time (not at confirm) | Single jobs first and one shared daily budget, with no scheduler (R4) | All jobs at confirm: hundreds of queued rows, priority column, harder pause/cancel |
| New job type `list_youtube_source` | Only the worker may contact YouTube, and it must pull (Principle VI) | Listing in the api: YouTube traffic from the VPS or a Data API key; listing from a CLI: the import belongs to the admin area |
| Per-device cool-down columns | The limit is per home IP; the api must stop handing out YouTube jobs and show the banner | Worker-only cool-down: lost on reinstall, invisible to the admin |
| `worker serve` loop + launchd `KeepAlive` | Fast pickup, backoff memory, restart after crash (Story 2) | `StartInterval=60`: a Python start every minute, no backoff state; a supervisor tool: new dependency |
