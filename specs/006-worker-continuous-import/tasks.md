---
description: "Tasks for 006-worker-continuous-import"
---

# Tasks: Worker — category on import, always-on mode, YouTube playlist and channel import

**Input**: `specs/006-worker-continuous-import/` — plan.md, spec.md, research.md (R1–R12),
data-model.md, contracts/ (ingest-api-delta.md, admin-api.md, worker-cli.md, ui-text.md),
quickstart.md.

**Tests**: REQUIRED. Constitution Principle IV (test-first) and research R11: each test task is
written first and must fail before the implementation task after it.

**Organization**: by user story (spec.md). The Dashboard page (FR-036 to FR-038) is part of
Story 3 because its banners report the worker, the cool-down and the imports (plan Delivery
Order 5).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: US1–US3 from spec.md
- Paths are from the repository root (monorepo: `apps/api`, `apps/web`, `apps/worker`, `packages/*`)

---

## Phase 1: Setup

**Purpose**: check the yt-dlp facts the design depends on, and add configuration.

- [X] T001 Verify R3 on the Mac mini with the installed yt-dlp: run `yt-dlp --flat-playlist --dump-single-json --playlist-end 5 -- <url>` for one public playlist and one channel `/videos` tab; record which of `id`, `title`, `duration`, `live_status`, `availability` are present (and the top-level `title`) as a "Verified" note under R3 in `specs/006-worker-continuous-import/research.md`
- [X] T002 [P] Verify R6: collect the current yt-dlp stderr texts for HTTP 429 and the bot check (yt-dlp source `yt_dlp/extractor/youtube` and its issue tracker; no forced test against YouTube) and record them as a "Verified" note under R6 in `specs/006-worker-continuous-import/research.md`
- [ ] T003 (owner, on the Mac mini during T084; noted in research R2) [P] Verify R2: check that `SIGTERM` reaches Python during a long `mlx` transcription (small local test with a long audio file on the Mac mini) and record the result as a "Verified" note under R2 in `specs/006-worker-continuous-import/research.md`
- [X] T004 [P] Add `PLAYLIST_DAILY_BUDGET` (10, 0…`WORKER_DAILY_JOB_CAP`), `PLAYLIST_MAX_ITEMS` (200, 1…500), `YOUTUBE_COOLDOWN_HOURS` (24, 1…168), `YOUTUBE_COOLDOWN_MAX_DAYS` (7, 1…30), `WORKER_OFFLINE_WARN_MIN` (30, 5…1440) with validation and the start-up check `PLAYLIST_DAILY_BUDGET ≤ WORKER_DAILY_JOB_CAP` to `apps/api/src/common/config/config.ts`, with tests for defaults and invalid values in `apps/api/test/unit/config.spec.ts`
- [X] T005 [P] Add `serve.pollMinS` (60, 10…3600), `serve.pollMaxS` (120, `pollMinS`…3600) and `listSleepRequestsS` (2, 0.5…30) with validation to `apps/worker/src/worker/config.py`, with tests in `apps/worker/tests/test_cli.py` (invalid value → exit 2)

---

## Phase 2: Foundational (blocks every story)

**Purpose**: schema, contracts and generated models, new failure codes and audit kinds.

- [X] T006 Update `apps/api/prisma/schema.prisma` per data-model.md §1–§4: `JobType.list_youtube_source`, `LessonOrigin.admin_playlist`, six `AuditKind` values, enums `PlaylistSourceKind`, `PlaylistImportState`, `PlaylistItemState`, models `PlaylistImport` and `PlaylistImportItem`, `Job.playlistItemId`, `WorkerDayCount.playlistClaimed`, `Device.youtubeCooldownUntil`, `Device.youtubeCooldownStarts`
- [X] T007 Write migration `apps/api/prisma/migrations/<ts>_playlist_import/migration.sql` (enum values, tables, FKs with the stated delete rules, indexes, partial unique index `(source_kind, source_id) WHERE state IN ('listing','awaiting_confirmation','queued','running','paused')`, unique `(import_id, youtube_id)`)
- [X] T008 Migration test (partial unique index refuses a second active import of the same source and allows one after `done`/`cancelled`; item unique per import; `jobs.playlist_item_id` set null when the item is deleted) in `apps/api/test/integration/playlist-import-migration.spec.ts`
- [X] T009 [P] Add to `packages/contracts/schemas/ingest.schema.json` per contracts/ingest-api-delta.md: `LibraryCategoriesOut`, `AudioLessonIn.categoryId` + `createCategory`, `list_youtube_source` envelope payload, `ListYoutubeSourceResult` (limits, `additionalProperties: false`), new fail codes, `FailOut { cooldownUntil }`
- [X] T010 [P] Add the admin endpoints and types of contracts/admin-api.md to `packages/contracts/openapi.yaml` (ingest calls are not in openapi.yaml; `GET /ingest/library/categories` and the `fail` answer live in `ingest.schema.json`, T009)
- [X] T011 Regenerate `packages/contracts/src/generated/` and the worker models `apps/worker/src/worker/models/ingest.py` (`apps/worker/scripts/gen_models.py`); update `apps/worker/tests/test_models.py` and `apps/api/test/unit/ingest-contract.spec.ts` for the new schemas
- [X] T012 [P] Add the new fail codes to `apps/api/src/ingest/ingest-payloads.ts`: final `video_unavailable`, `members_only`, `age_restricted`, `not_embeddable`, `geo_blocked`, `invalid_payload`, `list_not_found`; non-final, not counted `youtube_limited`, `worker_stopped`
- [X] T013 [P] Add the six `playlist_import_*` audit kinds with detail builders (import id, source kind and id, category) to `apps/api/src/audit/audit.service.ts`, with tests in `apps/api/test/unit/audit-detail.spec.ts`

**Checkpoint**: schema migrated, contracts and models generated; stories can start.

---

## Phase 3: User Story 1 — Choose the category when importing audio files (P1) 🎯 MVP

**Goal**: the operator lists the categories, picks one by id or name (or from a terminal list),
creates a new one only on purpose, and an unattended import with no category is refused before
the first file.

**Independent Test**: on a test api with categories "Business" and "Travel": `worker categories`
shows both with ids; `import-audio <folder> --category-id <Travel id>` puts every lesson in
Travel; `--category Bussiness` stops before the first file with "Did you mean: Business?";
`--category Podcasts --create-category` creates it; with no category and no terminal the
command exits 2 and nothing is stored (spec Story 1, SC-001, SC-002).

### Tests (write first)

- [X] T014 [P] [US1] Api tests for `GET /ingest/library/categories` (library device → list in `position` order with `lessonCount` not counting removed rows; non-library device → `403 not_library_device`; no token → 401) in `apps/api/test/integration/ingest-library-categories.spec.ts`
- [X] T015 [P] [US1] Api tests for `PUT /ingest/audio-lessons/{sha256}`: `categoryId` known → stored; unknown → `404 category_not_found`; existing name without `createCategory` → used; unknown name without `createCategory` → `404`, no category created; unknown name with `createCategory: true` → created; `categoryId` + `category` → 422; file already in the library keeps its category, in `apps/api/test/integration/ingest-audio.spec.ts`
- [X] T016 [P] [US1] Worker tests for category resolution (id found / unknown → exit 2 with the "worker categories" hint; name case and outer spaces ignored; unknown name → exit 2 with up to 3 close names; `--create-category` sends the name with `createCategory`; `--create-category` without `--category` → argparse exit 2; `--category-id` and `--category` together → exit 2; TTY picker with a wrong then a valid answer and "0. Không có chủ đề"; Ctrl-C → 130; no TTY and no category → exit 2 before any upload; `--dry-run` prints `Category: "Travel" (id …)`; the check runs after the library-device check and before the first file) in `apps/worker/tests/test_importer.py`
- [X] T017 [P] [US1] Worker tests for `worker categories` output and exit codes (0; 1 for not registered, token rejected, not a library device, api unreachable) in `apps/worker/tests/test_cli.py`

### Implementation

- [X] T018 [US1] Implement `GET /ingest/library/categories` in new `apps/api/src/ingest/library-categories.controller.ts` (device guard, `serves_library` check reused from the audio-lesson controller, read-only query) and register it in `apps/api/src/ingest/ingest.module.ts`
- [X] T019 [US1] Change `apps/api/src/ingest/audio-ingest-payloads.ts` and `apps/api/src/ingest/audio-ingest.service.ts` (`putLesson` → category resolution): accept `categoryId`; create from a name only with `createCategory: true` (use `findOrCreateCategory` only then); `404 category_not_found` otherwise; 422 for both fields
- [X] T020 [P] [US1] Add `library_categories()` to `apps/worker/src/worker/api_client.py` (maps 401/403 to the existing errors)
- [X] T021 [US1] Implement category resolution and the terminal picker in `apps/worker/src/worker/importer.py` (one list call before the first file; NFC + trim + casefold compare; `difflib.get_close_matches` cutoff 0.6; send `categoryId`, or `category` + `createCategory` for a new name; `ImportSummary.category` shows the resolved name; dry run prints it)
- [X] T022 [US1] Add `worker categories`, `--category-id`, `--create-category` (mutually exclusive group with `--category`) and the exit codes of contracts/worker-cli.md to `apps/worker/src/worker/cli.py`
- [X] T023 [P] [US1] Write back to `specs/004-master-library/spec.md`: FR-038e now says a new category name needs the explicit create choice, "changed by spec 006 FR-004"
- [X] T024 [P] [US1] Update the import section of `apps/worker/README.md` (`worker categories`, `--category-id`, `--create-category`, picker, refusal with no terminal)

**Checkpoint**: Story 1 works on its own; T014–T017 pass.

---

## Phase 4: User Story 2 — The worker runs all the time in the background (P1) 🎯 MVP

**Goal**: one always-on worker process under launchd that picks up a new job within 2 minutes,
keeps every limit, waits quietly when idle, gives a job back on stop, restarts after a crash,
and reports its state with `worker status`.

**Independent Test**: install the new launchd template; queue a learner link → it is claimed
within 2 minutes; nothing queued for an hour → only a few log lines; reach the daily limit →
one "daily limit reached" line and no claims until the next day; `launchctl kickstart -k` during
a job → the job is queued again with the same attempt count; kill the process → launchd starts
it again; `worker status` shows running/stopped (spec Story 2, SC-003, SC-004).

### Tests (write first)

- [X] T025 [P] [US2] Api tests for `POST /ingest/jobs/{id}/fail` with `worker_stopped`: job back to `queued`, `attempts` not counted, stage cleared, `204`, repeated call is a no-op; a playlist item stays `processing` (data-model §5) in `apps/api/test/integration/ingest.spec.ts`
- [X] T026 [P] [US2] Worker tests for the `serve` loop with a fake clock and fake api in new `apps/worker/tests/test_serve.py`: wait `pollMinS` after a job, doubling to `pollMaxS` after empty answers, back to minimum after a job; daily limit (local and `X-Daily-Cap-Reached`) logs once per local day and waits `pollMaxS`; api unreachable never ends the loop; `401` logs "run worker register again" once then checks every `pollMaxS`; run lock held by another run → cycle skipped, "waiting for another worker run" logged once; second `serve` exits 5 on `serve.lock`; invalid settings exit 2
- [X] T027 [P] [US2] Worker tests for stopping in `apps/worker/tests/test_serve.py`: signal while idle → exit 0 at once; signal during a job → child processes killed, `fail` sent with `retryable: true, code: "worker_stopped"`, work folder deleted, exit 0
- [X] T028 [P] [US2] Worker tests for the crash-loop rule (`starts.json`: >5 starts in 10 minutes → delay `min(60 × 2^(n−5), 1800)` s with a log line; cleared after 10 minutes of clean running) in `apps/worker/tests/test_serve.py`
- [X] T029 [P] [US2] Worker tests for `status.json` (atomic write, every state of R2, `doneToday`, `limitLeftToday`, `cooldownUntil`, `lastError`) and `worker status` (running when the pid is alive and `serve.lock` is held, exit 0; stopped, exit 3; never calls the api) in new `apps/worker/tests/test_status.py`

### Implementation

- [X] T030 [US2] Treat `worker_stopped` as "queued again, attempt not counted" in `apps/api/src/ingest/ingest.service.ts` (`fail` / `recordFailure`), shared with `youtube_limited` (T063)
- [X] T031 [US2] Split `Runner.run_once` in `apps/worker/src/worker/runner.py` into a one-cycle API (`run_cycle()` → result enum: job done, no job, limit reached, unauthorized, api unreachable, lock busy) that takes the run lock only for the claim and the job; keep `run_once` behaviour unchanged on top of it
- [X] T032 [US2] Add a stop path to `apps/worker/src/worker/runner.py` and `apps/worker/src/worker/pipeline/download.py`: a `WorkerStopping` exception raised by the signal handler, child processes (yt-dlp, ffmpeg, ffprobe) killed, `fail` with `worker_stopped`, work folder deleted in `finally`
- [X] T033 [US2] Implement `apps/worker/src/worker/serve.py`: `serve.lock` for the life of the process, `SIGTERM`/`SIGINT` handlers, idle backoff, log-once rules, crash-loop delay with `starts.json`, atomic `status.json` writes
- [X] T034 [US2] Add `worker serve` and `worker status` (exit codes of contracts/worker-cli.md) to `apps/worker/src/worker/cli.py`
- [X] T035 [P] [US2] Change `infra/launchd/com.dictation.worker.plist`: `ProgramArguments` → `worker serve`; remove `StartInterval`; add `KeepAlive` true, `ThrottleInterval` 60, `ExitTimeOut` 120; keep `RunAtLoad`, `PATH` and log paths
- [X] T036 [P] [US2] Update `apps/worker/README.md`: always-on mode, re-install steps for the plist (quickstart §3), `worker status`, `serve.*` settings, that `run-once` stays for manual tests and that `import-audio` can run while `serve` is running

**Checkpoint**: Stories 1 and 2 work; the worker can run as a service.

---

## Phase 5: User Story 3 — Admin imports a YouTube playlist or channel slowly (P2)

**Goal**: the admin pastes a playlist or channel link and a required category in the admin area,
sees what will be added, confirms, and the worker imports a few videos a day under one shared
budget, single jobs first, one import at a time, stopping at the first sign of YouTube limiting.
The Dashboard page shows warnings.

**Independent Test**: with a fake worker (quickstart §4): create an import of a 12-video playlist
with category "Travel" → listing job → confirm screen shows 12 found, duplicates and live videos
left out; confirm with budget 5 → 5 videos the first day, single learner jobs always claimed
first; a `youtube_limited` failure → no YouTube job for 24 h and a cool-down banner on
`/admin/dashboard`; pause, resume and cancel work; learner and moderator accounts cannot reach
any of it (spec Story 3, SC-005 to SC-008).

### Tests: link parser, create and listing (write first)

- [X] T037 [P] [US3] Unit tests for the link parser (every row of R8: playlist, `watch?v=&list=`, `@handle` with tabs, `channel/UC…`, `c/`, `user/`; refused: `youtu.be`, `watch` without `list`, `shorts`, other hosts, `http`, `music.youtube.com`, `RD…`, `WL`, `LL`, bad ids) in new `apps/api/test/unit/playlist-source-url.spec.ts`
- [X] T038 [P] [US3] Unit tests for the item checks (R5 order: `duplicate` not stored; `already_in_library` for rows not failed or failed with a lasting code; failed with another code → `waiting`; `live`; `unavailable`; `too_long` against `LIBRARY_MAX_DURATION_MIN`; null fields pass) in new `apps/api/test/unit/playlist-item-checks.spec.ts`
- [X] T039 [P] [US3] Api tests for create, list, get and delete in new `apps/api/test/integration/playlist-imports.spec.ts`: create with `categoryId` → `201 listing` + one queued `list_youtube_source` job (payload with `maxItems` = `PLAYLIST_MAX_ITEMS`) + audit row; with `newCategoryName` → category created (existing name case-insensitive reused) + `category_add` audit; both or none → 422; unknown category → 404; `422 not_a_list`; same active source → `409 import_already_active { importId }`; list newest first with `playlistDailyBudget` and `playlistUsedToday`; get with `?state=&page=` (50 per page); delete only from `list_failed`/`awaiting_confirmation`; non-admin session → 401/403
- [X] T040 [P] [US3] Api tests for the listing job in `apps/api/test/integration/playlist-imports.spec.ts`: envelope `list_youtube_source` with the payload; result → items stored with positions, left-out reasons, `found_count`, `truncated`, title, import `awaiting_confirmation`; result over `maxItems` or with unknown fields → 422; repeated result → no-op; final fail `list_not_found` → `list_failed` with the reason
- [X] T041 [P] [US3] Worker tests for the listing in new `apps/worker/tests/test_list_source.py`: URL built only from the payload (playlist and each channel form, `/videos` tab, after `--`); invalid payload → `fail` `invalid_payload`, yt-dlp not called; flat JSON parsed into items with null-tolerant fields; invalid ids dropped; `truncated` when more than `maxItems`; `--sleep-requests` from `listSleepRequestsS`; not found / private → `list_not_found`

### Implementation: link parser, create and listing

- [X] T042 [P] [US3] Implement the link parser in new `apps/api/src/playlist-imports/source-url.ts` (returns kind, canonical id, canonical URL, or `not_a_list`)
- [X] T043 [P] [US3] Implement the item checks in new `apps/api/src/playlist-imports/item-checks.ts`
- [X] T044 [US3] Implement `PlaylistImportsService` create, list, get (counts, `leftOutByReason`, `hasUnseenFailures`) and delete with audit rows in new `apps/api/src/playlist-imports/playlist-imports.service.ts`; create the listing job for the library account with `ref_id` = import id
- [X] T045 [US3] Implement `/admin/playlist-imports` (POST, GET, GET `:id`, DELETE `:id`) with the admin session guard and CSRF in new `apps/api/src/playlist-imports/playlist-imports.controller.ts`; new `apps/api/src/playlist-imports/playlist-imports.module.ts` registered in `apps/api/src/app.module.ts`
- [X] T046 [US3] Add the `list_youtube_source` envelope, result handling (schema check, item checks, state change in one transaction) and the `list_not_found` final failure to `apps/api/src/ingest/ingest.service.ts`
- [X] T047 [US3] Implement the flat listing in new `apps/worker/src/worker/pipeline/list_source.py` (payload validation, URL builder, yt-dlp subprocess reusing the runner and stderr scrub of `download.py`, JSON parsing)
- [X] T048 [US3] Add `list_youtube_source` to `JOB_TYPES` and the result dispatch in `apps/worker/src/worker/runner.py`

### Tests: confirm, scheduling and item states (write first)

- [X] T049 [P] [US3] Api tests for transitions in `apps/api/test/integration/playlist-imports.spec.ts`: confirm only from `awaiting_confirmation` → `queued` (or `running` when the queue is empty) and sets `confirmed_at`; pause from `queued`/`running`; resume from `paused`; cancel from `queued`/`running`/`paused` → `cancelled`, waiting items `dropped`, lessons made stay; other states → `409 invalid_state`; each writes its audit row; `failures-seen` sets `failures_seen_at`
- [X] T050 [P] [US3] Api tests for claim-time scheduling in new `apps/api/test/integration/playlist-claim.spec.ts`: no playlist job while a single job is queued; with an empty queue a `transcribe` envelope is made from the first waiting item (library row `origin = admin_playlist` with the import's category, job with `playlist_item_id`); counts in `claimed` and `playlist_claimed`; stops at `PLAYLIST_DAILY_BUDGET` and at the api cap; only the head import is used, in `confirmed_at` order; a paused head blocks later imports; a queued playlist job for a retry waits behind single jobs; a video added to the library after listing → item `left_out` `already_in_library`, next item used; import `done` when no item is waiting or processing, next import becomes `running`; a non-library device never gets playlist jobs; two parallel claims never pass the budget
- [X] T051 [P] [US3] Api tests for item states following the job in `apps/api/test/integration/playlist-claim.spec.ts`: job done → item `ready` with `video_id`; final lasting code (`too_long`, `video_unavailable`, `not_embeddable`, `age_restricted`, `members_only`, `geo_blocked`) → item `left_out` and the library row deleted; other final code → item `failed` with code and message, row kept; retryable → item stays `processing`; re-import of the same list retries only failures with a non-lasting code
- [X] T052 [P] [US3] Unit tests for the expected start and end dates (items ahead in the queue, own items, budget, today's used budget) in new `apps/api/test/unit/playlist-expected-dates.spec.ts`

### Implementation: confirm, scheduling and item states

- [X] T053 [US3] Add confirm, pause, resume, cancel and failures-seen (state rules, audit) and expected dates / queue position to `apps/api/src/playlist-imports/playlist-imports.service.ts`; routes in `apps/api/src/playlist-imports/playlist-imports.controller.ts`
- [X] T054 [US3] Change `JobsService.claim` in `apps/api/src/jobs/jobs.service.ts`: order `(playlist_item_id IS NOT NULL), created_at`; when no job is found for a library device asking for `transcribe`, in the same transaction check `playlist_claimed` against the budget, take the head import (move `queued` → `running`), lock the first waiting item `FOR UPDATE SKIP LOCKED`, create the library row and the job, claim it, count `claimed` and `playlist_claimed`; count `playlist_claimed` on every claim of a job with `playlist_item_id`; mark `done` and move the queue
- [X] T055 [US3] Make the item state follow its job in `apps/api/src/jobs/job-status.service.ts` (`syncVideo`) and `apps/api/src/ingest/ingest.service.ts` (`recordFailure`): `ready`, `left_out` + library row delete, `failed`, `processing`; set `started_at`/`finished_at`
- [X] T056 [US3] Check every caller of `JobsService.claim` and `JobStatusService.syncVideo` (`trace_path` inbound) and update any that depend on the old claim order or video states, including `apps/api/src/jobs/jobs-reaper.ts` (a re-queued playlist job keeps its `playlist_item_id`)
- [X] T057 [P] [US3] Give codes to the lasting download failures in `apps/worker/src/worker/pipeline/download.py` (`video_unavailable`, `members_only`, `age_restricted`, `not_embeddable`, `geo_blocked`), with tests in `apps/worker/tests/test_download.py`

### Tests: YouTube limiting and cool-down (write first)

- [X] T058 [P] [US3] Worker tests for the detection table (each text from T002 → `youtube_limited`, retryable; similar but different texts not matched) in new `apps/worker/tests/test_youtube_limit.py`
- [X] T059 [P] [US3] Worker tests in `apps/worker/tests/test_run_once.py` and `apps/worker/tests/test_serve.py`: on `youtube_limited` the worker sends `fail` with the code, stores `cooldownUntil` from the answer in `state.json`, then asks only for `transcribe_audio`, `estimate_level`, `enrich_sentences` until it ends; `run-once` honours it too; `status.json` shows `cooldown`
- [X] T060 [P] [US3] Api tests for the cool-down in new `apps/api/test/integration/youtube-cooldown.spec.ts`: fail `youtube_limited` → job `queued`, attempt not counted, `200 { cooldownUntil }` = now + `YOUTUBE_COOLDOWN_HOURS`; a second one within 7 days doubles; capped at `YOUTUBE_COOLDOWN_MAX_DAYS`; starts older than 7 days dropped; while active, claim ignores `transcribe` and `list_youtube_source` for that device but still hands out `transcribe_audio`; other devices not affected

### Implementation: YouTube limiting and cool-down

- [X] T061 [P] [US3] Implement the detection table in new `apps/worker/src/worker/pipeline/youtube_limit.py` and use it in `apps/worker/src/worker/pipeline/download.py` and `apps/worker/src/worker/pipeline/list_source.py` (replaces the "Sign in to confirm you're not a bot" special case)
- [X] T062 [US3] Read `cooldownUntil` from the `fail` answer in `apps/worker/src/worker/api_client.py`; store it in `state.json` and filter the requested job types in `apps/worker/src/worker/runner.py`; show it in `status.json` from `apps/worker/src/worker/serve.py`
- [X] T063 [US3] Set the device cool-down (doubling rule, cap, last-7-days starts) and answer `200 { cooldownUntil }` for `youtube_limited` in `apps/api/src/ingest/ingest.service.ts` and `apps/api/src/ingest/ingest.controller.ts`
- [X] T064 [US3] Remove `transcribe` and `list_youtube_source` from the requested types while the device cool-down is active in `apps/api/src/jobs/jobs.service.ts`

### Tests: category guard, Dashboard warnings (write first)

- [X] T065 [P] [US3] Api test: `DELETE /admin/categories/{id}` → `409 category_in_use_by_import { importId }` while an import in `listing`/`awaiting_confirmation`/`queued`/`running`/`paused` uses it; allowed after `done`/`cancelled`/`list_failed` (existing "in use by lessons" rule unchanged) in `apps/api/test/integration/admin-categories.spec.ts`
- [X] T066 [P] [US3] Api tests for `GET /admin/dashboard/warnings` in new `apps/api/test/integration/dashboard-warnings.spec.ts`: `worker_offline` when no non-revoked library device was seen within `WORKER_OFFLINE_WARN_MIN` and none holds a fresh `processing` lock (also with `lastSeenAt: null` when none ever called); not shown while a long job holds a fresh lock; `youtube_cooldown` with `until`; `import_failures` only for failures after `failures_seen_at`; empty list when all is well; admin only

### Implementation: category guard, Dashboard warnings

- [X] T067 [US3] Refuse category removal while an unfinished import uses it in `apps/api/src/admin/admin-categories.service.ts`
- [X] T068 [US3] Implement `GET /admin/dashboard/warnings` in new `apps/api/src/playlist-imports/dashboard.controller.ts` (query in the service, admin session guard)

### Tests: admin pages (write first)

- [X] T069 [P] [US3] Vitest for the Dashboard page (empty state "Không có cảnh báo."; the three banners with icon, text and `role="status"`; `worker_offline` with and without `lastSeenAt`; `import_failures` links to `/admin/imports/:id`) in new `apps/web/src/admin/DashboardPage.test.tsx`
- [X] T070 [P] [US3] Vitest for the imports list in new `apps/web/src/admin/ImportsPage.test.tsx`: form refuses to submit without a category ("Chọn chủ đề cho import này."); "+ Tạo chủ đề mới…" shows the name field and sends `newCategoryName`; `not_a_list` and `import_already_active` (with "Mở import" link) messages; budget line; table columns and state badges of contracts/ui-text.md
- [X] T071 [P] [US3] Vitest for the import page in new `apps/web/src/admin/ImportPage.test.tsx`: confirm step text (found, to add, left out, days, date) with "Bắt đầu nhập" and "Huỷ bỏ"; truncated note; pause / resume / cancel with the confirm dialog; paused-at-head note; item table with state filter and left-out reason texts; calls `failures-seen` when opened with unseen failures
- [X] T072 [P] [US3] Update `apps/web/src/admin/AdminLayout.test.tsx` and `apps/web/src/admin/AdminLoginPage.test.tsx`: "Tổng quan" first in the navigation, "Nhập từ YouTube" after "Thư viện"; `/admin` and login go to `/admin/dashboard`

### Implementation: admin pages

- [X] T073 [P] [US3] Add Lucide icons `home` and `list-video` to `apps/web/src/admin/ui/Icon.tsx`; add the approved `alert-warning` style (MASTER §2.3 "Warning / pending" colours, light and dark, alert icon) to the Alert row of `design-system/dictation-admin/MASTER.md` §5 and to `apps/web/src/admin/ui/admin-theme.css`
- [X] T074 [P] [US3] Implement the api adapters (imports CRUD, actions, warnings) in new `apps/web/src/admin/importsApi.ts` on `apps/web/src/admin/adminClient.ts`
- [X] T075 [US3] Implement `apps/web/src/admin/DashboardPage.tsx` and `DashboardPage.module.css` (`PageHeader`, warnings with TanStack Query `refetchInterval` 60 s, `alert-warning` for the cool-down, `alert-error` for the other two)
- [X] T076 [US3] Implement `apps/web/src/admin/ImportsPage.tsx` and `ImportsPage.module.css` (form with required category select and "create new" option, budget line, imports table)
- [X] T077 [US3] Implement `apps/web/src/admin/ImportPage.tsx` and `ImportPage.module.css` (summary, confirm step, actions, items table with filter and pages)
- [X] T078 [US3] Add the routes `/admin/dashboard`, `/admin/imports`, `/admin/imports/:id` (lazy) and change the `/admin` index to `/admin/dashboard` in `apps/web/src/app/routes.tsx`; add the two `LINKS` in `apps/web/src/admin/AdminLayout.tsx`; change the login redirect in `apps/web/src/admin/AdminLoginPage.tsx`

### End-to-end

- [X] T079 [US3] Playwright test with a fake worker (ingest calls with a test device token): admin creates an import with a category, the fake worker returns a listing, admin confirms, a single learner link is claimed before the playlist video, a `youtube_limited` failure shows the cool-down banner on `/admin/dashboard`, pause and cancel work; a learner account cannot open `/admin/imports`, in new `apps/web/tests/e2e/playlist-import.spec.ts`

**Checkpoint**: all three stories work; the Dashboard shows the warnings.

---

## Phase 6: Polish & Cross-Cutting

- [X] T082a Keep finished imports when their category is removed (security finding L3): `playlist_imports.category_id` nullable with ON DELETE SET NULL and a check that keeps it set until the import is finished (migration `20261223140000_playlist_import_keep_history`); `PlaylistImport.category` nullable in `packages/contracts/openapi.yaml`; "Chủ đề đã xoá" badge on the imports list and import page; tests in `apps/api/test/integration/admin-categories.spec.ts`, `apps/web/src/admin/ImportsPage.test.tsx`, `apps/web/src/admin/ImportPage.test.tsx`
- [ ] T080 [P] Add the five new api variables with comments to the env table in `apps/api/README.md`; add them to `apps/api/.env.example` (owner task if agents may not edit `.env*` files, as in spec 005 T004)
- [X] T081 [P] Add the YouTube policy rules for operators (recommended caps 20/day at the start, budget 10, no proxies or cookies, what the cool-down does) to `apps/worker/README.md`
- [X] T082 Security review of the change (`speckit:security-auditor`): no free-text URL reaches yt-dlp, admin-only routes, device token limited to `/ingest/*`, listing result limits, no secret in logs or `status.json`
- [X] T083 Run the full suites from `specs/006-worker-continuous-import/quickstart.md` (`npm run test:all -w apps/api`, `npm test -w apps/web`, `npm run e2e -w apps/web`, `cd apps/worker && uv run pytest && uv run ruff check`) and fix regressions
- [ ] T084 Run quickstart §3–§5 on the Mac mini (install the launchd template, check `worker status`, one small real playlist with budget 2) and record the result in `specs/006-worker-continuous-import/quickstart.md`; production migration only after a backup and the owner's approval (quickstart §1)

---

## Dependencies & Execution Order

- **Phase 1** → **Phase 2** → stories. T001–T003 only change notes; T002 must be done before T058/T061.
- **US1 (Phase 3)** and **US2 (Phase 4)** depend only on Phase 2 and can run in parallel.
- **US3 (Phase 5)** depends on Phase 2; it also uses:
  - T030 (attempt not counted) — T063 shares that code path;
  - T031/T033 (one-cycle runner, `serve`) — T059/T062 add cool-down to them.
  So start US3 worker work after US2's T031–T033; US3 api work can start right after Phase 2.
- Inside US3: link parser and create (T037–T048) → confirm and scheduling (T049–T057) →
  cool-down (T058–T064) → guard and warnings (T065–T068) → pages (T069–T078) → E2E (T079).
- Every test task comes before its implementation task and must fail first.
- **Phase 6** after all stories.

## Parallel Examples

- After Phase 2: T014, T015, T016, T017 (US1 tests) together with T025–T029 (US2 tests).
- US3 first tests: T037, T038, T039, T041 together; then T042 and T043 together.
- US3 pages: T069–T072 together; then T073 and T074 together.

## Implementation Strategy

1. **MVP = Phase 1 + 2 + US1 + US2**: correct categories on folder imports and an always-on
   worker. Ship and run it for some days before Story 3.
2. **Then US3** in the order above; keep `PLAYLIST_DAILY_BUDGET` low (10) and the caps at 20/day
   for the first weeks (R10).
3. Each phase ends at its checkpoint with its tests green; commit per task or small group.
4. Open item stays with the owner: the deferred legal question (no task depends on it). The
   `alert-warning` style was approved on 2026-12-23 (T073).
