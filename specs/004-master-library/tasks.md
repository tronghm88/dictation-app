---
description: "Task list for Master Library and Per-User Limits"
---

# Tasks: Master Library and Per-User Limits

**Input**: Design documents from `specs/004-master-library/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md

**Tests**: Included. Constitution Principle IV requires tests written first that fail first;
research R16 lists the test-first areas.

**Organization**: tasks are grouped by user story (spec.md US1–US7) in priority order: US1, US2
(P1) → US3, US4, US6 (P2) → US5, US7 (P3). Spec 002 (audio lessons, changed by this feature)
has its own list in `specs/002-audio-file-dictation/tasks.md`; the two lists are delivered
together on this branch (see "Cross-spec order").

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency on unfinished tasks)
- **[Story]**: the user story the task belongs to (US1–US7)

## Path Conventions

Monorepo: `apps/api/`, `apps/web/`, `apps/worker/`, `packages/contracts/`. api tests in
`apps/api/test/{unit,integration,contract}/`; web tests next to the source (`*.test.ts[x]`),
e2e in `apps/web/tests/e2e/`; worker tests in `apps/worker/tests/`.

Existing symbols that change (callers to update in the same task):
- `userScoped` reads of `videos` → `readableVideoWhere` in `VideosService.list`,
  `LessonsService.getLesson` / `ownSegment`, `PracticeService.readyVideo` (callers
  `startSession`, `restartLesson`, `saveLessonProgress`), `NotebookService` (save from a
  vocabulary item, save a manual phrase), `VideosService.audioUrl` (002 T045)
- `JobsService.claim` ← `IngestService.next`; `ClaimingDevice` ← `IngestDeviceGuard`
- `VideosService.add` ← `VideosController.add`
- `AuthService.login` / `refresh`; `AdminUsersService.list` (003)
- `SERVER_DEFAULTS.worker.dailyVideoLimit` (removed; check `grep -rn dailyVideoLimit apps/api`)
- worker `Runner._run` / `_process`, `ApiClient.next_job` / `post_fail`

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: confirm the Verify items of research R10 and R12; add the dependency.

- [X] T001 Spike (with 002 T001, same script and endpoint): stream a 50 MB file to the Supabase S3 endpoint with `@aws-sdk/lib-storage` `Upload`, abort one upload half-way and check no object remains, and copy an object with `CopyObjectCommand`. Extend `apps/api/scripts/spike-audio-store.ts` (keys from env, never committed). Record SDK version and results in `specs/004-master-library/research.md` R10
- [ ] T002 [P] Spike: on the Mac mini, run one `level-v1`-style prompt (draft in `apps/worker/spikes/level_estimate.md`) with the configured `llmModel` on a 30-minute (~4,500 words) and a 90-minute transcript; record time, peak memory and JSON validity on 20 lessons in `apps/worker/spikes/level_estimate.md` and research R12 (SC-014 budget 2 min). If `llmModel` is not chosen yet (spec 001 T013), do that first
- [X] T003 Add `@aws-sdk/lib-storage` (same major version as `@aws-sdk/client-s3`) to `apps/api/package.json` and update `package-lock.json`

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: migration, configuration, the library account, and one read-access rule for every
lesson route. Requires 002 Phase 2 (audio columns, `AudioStore`, fake store).

**⚠️ CRITICAL**: no user story work can start until this phase is complete.

### Tests first (must fail)

- [X] T004 [P] Unit test for the new configuration (research R15): every variable's default; `LIBRARY_ENABLED` true/false; `WORKER_DAILY_JOB_CAP=0` or `-1`, `LEVEL_ESTIMATE_RUNS=6`, `QUOTA_TIME_ZONE=Mars/Base` → start-up error naming the variable and no value in the message; `LESSON_DAILY_QUOTA_DEFAULT=0` allowed. File: `apps/api/test/unit/config.spec.ts`
- [X] T005 [P] Integration test for the migration: exactly one `kind='library'` user (`status=active`, email `library@system.invalid`); a second library row fails; existing users are `learner` with `library_access=false`, `daily_lesson_quota` NULL; existing videos `origin=learner`, `tags='{}'`; new enum values exist. File: `apps/api/test/integration/master-library-migration.spec.ts`
- [X] T006 [P] Unit test for `quotaDay(now, tz)` and `nextQuotaReset(now, tz)`: 16:59:59Z and 17:00:00Z map to different days for `Asia/Ho_Chi_Minh`; result is independent of `process.env.TZ`. File: `apps/api/test/unit/quota-day.spec.ts`
- [X] T007 [P] Integration test, isolation matrix (SC-002, SC-003): for `GET /videos`, `GET /lessons/{id}`, `POST /segments/{id}/report`, practice start / restart / progress, notebook save from a vocabulary item and from a segment, `GET /videos/{id}/audio`: own lesson → allowed; another learner's lesson → 404; library lesson with the switch off → 404; switch on, no access → 404; switch on and access → allowed; removed library lesson → 404; lesson moved from me → allowed without access and with `LIBRARY_ENABLED=false`. File: `apps/api/test/integration/lesson-access.spec.ts`
- [X] T008 [P] Integration test for the library account: login and refresh with its email → `401 invalid_credentials`; not in `GET /api/admin/users`; `seed:user --email library@system.invalid` exits 1. File: `apps/api/test/integration/library-account.spec.ts`

### Implementation

- [X] T009 Update `apps/api/prisma/schema.prisma` per data-model.md §1–6: enums `UserKind`, `LessonOrigin`, `SuggestionStatus`; `JobType` + `transcribe_audio`, `estimate_level`; `AuditKind` values; `User` (`kind`, `libraryAccess`, `dailyLessonQuota`, `dailyLessonQuotaUnlimited`); `Video` (`origin`, `movedFromUserId`, `removedAt`, `categoryId`, `cefrLevel`, `tags`, `levelEstimate`, `uploadKey`); `Job` (`stage`, `errorCode`); `Device.servesLibrary`; models `LessonQuotaUse`, `WorkerDayCount`, `LibraryCategory`, `LibrarySuggestion`, `LevelEstimate`
- [X] T010 Create `apps/api/prisma/migrations/<timestamp>_master_library/migration.sql` (after 002's `_audio_lessons`): columns with defaults, enum values, partial unique index on `users(kind) WHERE kind='library'`, GIN index on `videos.tags`, list indexes, partial unique `library_suggestions(video_id) WHERE status='pending'`, insert of the library account (`password_hash='!'`). Run `npm run prisma:migrate -w apps/api` locally (makes T005 pass)
- [X] T011 [P] Add the research R15 variables to `AppConfig` and `loadConfig` with the existing `int`/`bool`/`str` helpers (IANA check with `Intl.DateTimeFormat`, `LEVEL_ESTIMATE_RUNS` 1–5); remove `SERVER_DEFAULTS.worker.dailyVideoLimit` and its uses. File: `apps/api/src/common/config/config.ts` (makes T004 pass)
- [X] T012 [P] Implement `quotaDay` and `nextQuotaReset` (SQL helper `quotaDaySql(tz)` = `(now() AT TIME ZONE $tz)::date` too). File: `apps/api/src/common/time/quota-day.ts` (makes T006 pass)
- [X] T013 Implement `loadViewer(prisma, userId) → { userId, libraryAccess }`, `libraryAccountId(prisma)` (cached after first read) and `readableVideoWhere(viewer, config)` (Prisma `where` + raw SQL fragment) per research R2. File: `apps/api/src/common/db/lesson-access.ts`
- [X] T014 Use `readableVideoWhere` in every read path listed under "Existing symbols"; split `LessonsService.ownSegment` into `readableSegment` (lesson read, report) and `ownSegment` (correct); keep writes on `userScoped`. Files: `apps/api/src/videos/videos.service.ts`, `apps/api/src/lessons/lessons.service.ts`, `apps/api/src/practice/practice.service.ts`, `apps/api/src/notebook/notebook.service.ts` (makes T007 pass; existing lesson, practice and notebook suites stay green)
- [X] T015 Library account rules: `AuthService.login` and `refresh` refuse `kind <> 'learner'` with `401 invalid_credentials`; `seed-user.ts` refuses the library email; `AdminUsersService.list` filters `kind='learner'`. Files: `apps/api/src/auth/auth.service.ts`, `apps/api/src/auth/seed-user.ts`, `apps/api/src/admin/admin-users.service.ts` (makes T008 pass)
- [X] T016 [P] Update `packages/contracts/openapi.yaml` with `contracts/public-api-delta.md` and `contracts/admin-api-delta.md`; add `packages/contracts/schemas/level-estimate.json` and the ingest changes of `contracts/ingest-api-delta.md` to `packages/contracts/schemas/ingest.schema.json`; regenerate `packages/contracts/src/generated/*` and `apps/worker/src/worker/models/ingest.py` (`apps/worker/scripts/gen_models.py`)
- [X] T017 [P] Add the new audit kinds and their detail builders (ids, masked emails, changed values; no lesson text). File: `apps/api/src/audit/audit.service.ts`

**Checkpoint**: migration applied, config loads, every read route goes through one access rule, all existing tests pass.

---

## Phase 3: User Story 1 — Practise lessons from the master library (Priority: P1) 🎯 MVP

**Goal**: the admin fills the library (YouTube links, folder import, moved lessons come in US5); learners with access see "Library" lessons next to "Mine" and practise them with private progress.

**Independent Test**: switch on, admin adds one YouTube link, learner A (access) practises it, learner B (no access) cannot see it, learner C's progress is separate from A's (spec US1).

### Tests for User Story 1 (write first, must fail) ⚠️

- [X] T018 [P] [US1] Integration test for `POST /api/admin/library/youtube` and `GET /api/admin/library[/{id}]`: creates a library `videos` row (`origin=admin_link`, `queued`) and a `transcribe` job with `limits.maxDurationS` = `LIBRARY_MAX_DURATION_MIN`; no quota use; duplicate → `409 already_in_library`; detail has `sentences`; list has `learnersStarted`; audit `library_add_link`; learner token → 401; all of this also works with `LIBRARY_ENABLED=false` (FR-010). File: `apps/api/test/integration/admin-library.spec.ts`
- [X] T019 [P] [US1] Integration test for claiming: a `serves_library` device claims its own and library jobs with `SHARED_WORKER_ENABLED=false`; a normal device never gets library jobs; a shared device gets them when shared is on; the result is stored on the library account; envelope key set unchanged (no account data). File: `apps/api/test/integration/library-claim.spec.ts`
- [X] T020 [P] [US1] Integration test for `device:library` (`--id`, `--off`, `--list` with masked email; unknown or revoked id → exit 1; audit row). File: `apps/api/test/integration/device-library.spec.ts`
- [X] T021 [P] [US1] Integration test, two learners on one library lesson: attempts, `lesson_progress`, notebook entries and reports stay per learner; `PATCH /segments/{id}` on a library segment → `403 library_read_only`; `GET /videos` shows the lesson with `origin: library`, `canCorrect: false`; `?origin=mine|library` filters. File: `apps/api/test/integration/library-practice.spec.ts`
- [X] T022 [P] [US1] Component tests: the lesson list shows "Thư viện"/"Của tôi" labels and an origin filter; the lesson page hides the correct action when `canCorrect` is false and shows the `library.readOnly` hint. Files: `apps/web/src/features/videos/VideoListPage.test.tsx`, `apps/web/src/features/lesson/LessonPage.test.tsx`
- [X] T023 [P] [US1] Component test for the admin Library page: list, add-link form with `already_in_library` message, detail with sentences. File: `apps/web/src/admin/LibraryPage.test.tsx`

### Implementation for User Story 1

- [X] T024 [US1] Add `servesLibrary` to `ClaimingDevice` and load it in `IngestDeviceGuard`; in `JobsService.claim` add library-account jobs to the claim set of `serves_library` devices (same `ORDER BY created_at, id`, `FOR UPDATE SKIP LOCKED`). Files: `apps/api/src/devices/ingest-device.guard.ts`, `apps/api/src/jobs/jobs.service.ts` (makes T019 pass)
- [X] T025 [P] [US1] Create the `device:library` CLI and the `package.json` script. Files: `apps/api/src/devices/device-library.ts`, `apps/api/package.json` (makes T020 pass)
- [X] T026 [US1] Provide what 002 T031 needs for library writes: export `libraryAccountId` and `ClaimingDevice.servesLibrary` for `AudioIngestService`, and check after 002 T031 that it uses the library account as owner, `origin=folder_import`, and refuses devices without `serves_library` (`403 not_library_device`). The service itself is written once, in 002 T031. Files: `apps/api/src/common/db/lesson-access.ts`, `apps/api/src/devices/ingest-device.guard.ts` (with 002 T031 makes 002 T021–T023 pass)
- [X] T027 [US1] Admin library back end: `AdminLibraryService` (`list`, `get` with sentences, `addYoutube` creating the row + job in one transaction) and `AdminLibraryController` under `/api/admin/library` with `AdminSessionGuard` and Origin check; register in `admin.module.ts`. Files: `apps/api/src/admin/admin-library.service.ts`, `apps/api/src/admin/admin-library.controller.ts`, `apps/api/src/admin/admin.module.ts` (makes T018 pass)
- [X] T028 [US1] Extend `VideoDto` / `toVideoDto` with `origin` (`mine`/`library`), `canCorrect`, and `GET /videos?origin=`. Files: `apps/api/src/videos/videos.service.ts`, `apps/api/src/videos/videos.controller.ts`
- [X] T029 [US1] `correctSegment` only on own lessons → `403 library_read_only`; lesson DTO `canCorrect`. Files: `apps/api/src/lessons/lessons.service.ts`, `apps/api/src/lessons/segments.controller.ts` (with T028 makes T021 pass)
- [X] T030 [US1] Web learner side: labels and origin filter in the list; hide the correct action and show the read-only hint on library lessons; typed client and types from the regenerated contracts. Files: `apps/web/src/features/videos/VideoListPage.tsx`, `apps/web/src/features/lesson/LessonPage.tsx`, `apps/web/src/api/client.ts` (makes T022 pass)
- [X] T031 [US1] Web admin side: `LibraryPage` (list, add YouTube link) and `LibraryLessonPage` (detail, sentences) in the lazy admin chunk; nav link in `AdminLayout`. Files: `apps/web/src/admin/LibraryPage.tsx`, `apps/web/src/admin/LibraryLessonPage.tsx`, `apps/web/src/admin/AdminLayout.tsx`, `apps/web/src/app/routes.tsx` (makes T023 pass)
- [X] T032 [US1] Worker `import-audio`: on `403 not_library_device` stop before the first file with the message of `contracts/setup-cli.md`; add the case to `apps/worker/tests/test_importer.py`. Files: `apps/worker/src/worker/importer.py`, `apps/worker/src/worker/cli.py`

**Checkpoint**: with `LIBRARY_ENABLED=true`, a library lesson added by the admin is practised by two learners with private progress; learners without access see nothing.

---

## Phase 4: User Story 2 — Fair limits for adding lessons (Priority: P1)

**Goal**: daily quota per learner (admin can change it), a global daily worker cap, length limits checked before download, live stage with queue position, and cancel while waiting.

**Independent Test**: default quota: one video accepted with a queue position, a second refused; a 45-minute video fails before download with the slot back; the admin sets quota 3; cancel a waiting lesson gives the slot back (spec US2).

### Tests for User Story 2 (write first, must fail) ⚠️

- [X] T033 [P] [US2] Integration test for the quota: default 1 → second add `409 quota_reached` with `quota` and `resetsAt` (next 00:00 +07:00); 10 parallel adds with quota 1 → exactly 1 accepted; `unlimited` → no limit; `0` → always refused; custom 3; next quota day (injectable clock) accepted; admin library link and folder import write no use; the 003 waiting limit (3) still applies. File: `apps/api/test/integration/quota.spec.ts`
- [X] T034 [P] [US2] Integration test for releasing the slot: final `fail` → released; `fail` code `too_long` (first attempt) → `failed` at once and released; `DELETE` of a `queued` lesson → 204, job and row gone, released; cancel and claim in parallel → exactly one wins (`409 already_started` for the cancel when the claim wins); `DELETE` of a `ready` lesson → not released. File: `apps/api/test/integration/quota-release.spec.ts`
- [X] T035 [P] [US2] Integration test for the worker cap (SC-006): cap 50 and 60 queued jobs over several devices → 50 claims, then `204` with `X-Daily-Cap-Reached: 1`; a retried job counts again; next day (clock) claims continue in `created_at` order. File: `apps/api/test/integration/worker-cap.spec.ts`
- [X] T036 [P] [US2] Integration test for stage and progress: `POST /ingest/jobs/{id}/stage` → 204, other device → `409 job_not_held`, bad stage → 422; `GET /videos` gives `progress { stage: waiting, queuePosition, capReached }` for queued lessons (position counts library and other learners' queued jobs before it), the worker stage while processing, `cancellable` only when queued and own; `errorCode` on failed. File: `apps/api/test/integration/lesson-stage.spec.ts`
- [X] T037 [P] [US2] Integration + contract test for `PUT /api/admin/users/{id}/daily-quota` and the new list fields (`libraryAccess`, `dailyLessonQuota`); `422 invalid_quota`; audit `quota_set`; update the 003 "no other field" contract test to the new field list. Files: `apps/api/test/integration/admin-users.spec.ts`, `apps/api/test/contract/admin.contract.spec.ts`
- [X] T038 [P] [US2] Worker tests: a YouTube job reads the length from metadata first and posts `fail` code `too_long` (no download call) when over `limits.maxDurationS`; a `204` with the cap header ends the run; stage calls are made in order and a failing stage call does not fail the job; `dailyVideoLimit` default is 50. Files: `apps/worker/tests/test_run_once.py`, `apps/worker/tests/test_download.py`, `apps/worker/tests/test_api_client.py`
- [X] T039 [P] [US2] Web tests: quota line from `GET /me/limits`; `quota_reached` message on add; progress text (waiting with position, cap note, stage), the list refetches every 10 s only while a lesson is not ready; cancel asks for confirmation, shows `cancel.started` on 409. Files: `apps/web/src/features/videos/VideoListPage.test.tsx`, `apps/web/src/features/videos/AddVideoPage.test.tsx`

### Implementation for User Story 2

- [X] T040 [US2] Implement `QuotaService` (`assertAndUse(tx, userId, videoId)` under `pg_advisory_xact_lock(hashtext(userId))`, `release(tx, videoId)`, `limitsFor(userId)`) and call it from `VideosService.add`; add `GET /api/me/limits` in a new `LibraryModule` (`apps/api/src/library/library.controller.ts`). Files: `apps/api/src/videos/quota.service.ts`, `apps/api/src/videos/videos.service.ts`, `apps/api/src/library/library.module.ts`, `apps/api/src/app.module.ts` (makes T033 pass)
- [X] T041 [US2] Worker cap in `JobsService.claim` with `worker_day_counts` (conditional upsert, roll back when full); `IngestController.next` answers `204` + `X-Daily-Cap-Reached: 1`. Files: `apps/api/src/jobs/jobs.service.ts`, `apps/api/src/ingest/ingest.controller.ts` (makes T035 pass)
- [X] T042 [US2] Ingest: `POST /ingest/jobs/{id}/stage`; optional `code` on `fail` (final codes skip retries); release the quota on final failure; clear `stage` on done/failed; payload `limits.maxDurationS` (learner: `YOUTUBE_MAX_DURATION_MIN`, library: `LIBRARY_MAX_DURATION_MIN`). Files: `apps/api/src/ingest/ingest.controller.ts`, `apps/api/src/ingest/ingest.service.ts`, `apps/api/src/jobs/job-status.service.ts`
- [X] T043 [US2] `VideosService.list` progress (`queuePosition` by one SQL count over queued jobs of active accounts ordered by `(created_at, id)`, `capReached`), `cancellable`, `errorCode`; create `DELETE /videos/{id}` for own lessons with all cases of `contracts/public-api-delta.md`: `queued` → cancel (lock job `FOR UPDATE`, delete lesson + job, release, delete `upload_key` object); `processing` → `409 already_started`; `ready`/`failed` (YouTube or audio) → delete the row and cascades, no release, and call the `deleteAudioObject` hook that 002 T054 fills in (a no-op until then). Files: `apps/api/src/videos/videos.service.ts`, `apps/api/src/videos/videos.controller.ts` (with T042 makes T034 and T036 pass)
- [X] T044 [US2] Admin users: list fields and `PUT /api/admin/users/{id}/daily-quota` with audit. Files: `apps/api/src/admin/admin-users.service.ts`, `apps/api/src/admin/admin-users.controller.ts` (makes T037 pass)
- [X] T045 [US2] Worker: `download.py` metadata length check (`yt-dlp --skip-download --dump-json`, no shell) before download; `api_client.py` `post_stage`, `post_fail(code=…)`, cap header on `next_job`; `runner.py` stage calls (best effort) and run end on the cap; `config.py` `dailyVideoLimit` default 50. Files: `apps/worker/src/worker/pipeline/download.py`, `apps/worker/src/worker/api_client.py`, `apps/worker/src/worker/runner.py`, `apps/worker/src/worker/config.py` (makes T038 pass)
- [X] T046 [US2] Web learner: quota line and messages on the add page; list progress texts, `refetchInterval` 10 s while any lesson is not ready, cancel with confirmation; client methods `getLimits`, `cancelVideo`. Files: `apps/web/src/features/videos/VideoListPage.tsx`, `apps/web/src/features/videos/AddVideoPage.tsx`, `apps/web/src/api/client.ts` (makes T039 pass)
- [X] T047 [US2] Web admin: quota column and "Set daily quota" dialog (default / number / no limit) on the users page. File: `apps/web/src/admin/UsersPage.tsx`

**Checkpoint**: limits work for YouTube lessons; 002 US5 (learner upload) can now be built on `QuotaService`.

---

## Phase 5: User Story 3 — Admin manages library access (Priority: P2)

**Goal**: the admin turns library access on or off per learner; off by default.

**Independent Test**: access on → learner sees the library; off → library lessons gone, own lessons stay; on again → progress back (spec US3).

- [ ] T048 [P] [US3] Integration test for `PUT /api/admin/users/{id}/library-access`: on/off with audit; takes effect on the learner's next request; off keeps `lesson_progress` and attempts, on shows them again; library account id → 404; a new sign-up has no access. File: `apps/api/test/integration/admin-users.spec.ts`
- [ ] T049 [P] [US3] Component test for the access toggle on the users page. File: `apps/web/src/admin/UsersPage.test.tsx`
- [ ] T050 [US3] Implement the endpoint and DTO field. Files: `apps/api/src/admin/admin-users.service.ts`, `apps/api/src/admin/admin-users.controller.ts` (makes T048 pass)
- [ ] T051 [US3] Web toggle with confirmation. File: `apps/web/src/admin/UsersPage.tsx` (makes T049 pass)

---

## Phase 6: User Story 4 — Learner suggests a lesson for the library (Priority: P2)

**Goal**: a learner suggests an own ready lesson; the admin reviews, approves (copy) or rejects.

**Independent Test**: suggest one lesson; approve; another learner with access sees the copy; a second suggestion is rejected and the learner sees it (spec US4).

- [ ] T052 [P] [US4] Integration test for suggestions: `POST /videos/{id}/suggest` needs access, switch on, own `ready` lesson (`409 not_ready`), one pending per lesson (`409 already_suggested`), YouTube video already in the library (`409 already_in_library`); admin list shows masked email and `levelEstimate`, `pendingCount`; detail has sentences; approve copies the row, words, segments (with `edited_text` folded into `text`) and vocabulary with new ids, copies the audio object (fake store), applies category/level/tags, leaves the learner's lesson and progress unchanged, auto-rejects other pending suggestions of the same video; reject; `409 status_changed` on a second decision; learner `Video.suggestion` status; audit rows. File: `apps/api/test/integration/suggestions.spec.ts`
- [ ] T053 [P] [US4] Web tests: "Suggest to library" button states (hidden when not ready or no access; "Suggested"; "Added"/"Not added"); admin Suggestions page list and detail with approve/reject. Files: `apps/web/src/features/lesson/LessonPage.test.tsx`, `apps/web/src/admin/SuggestionsPage.test.tsx`
- [ ] T054 [US4] Learner endpoint `POST /videos/{id}/suggest` and `Video.suggestion`. Files: `apps/api/src/videos/videos.service.ts`, `apps/api/src/videos/videos.controller.ts`
- [ ] T055 [US4] `AdminSuggestionsService` / controller: list, detail, approve (one transaction with `INSERT … SELECT` copies; `AudioStore.copy` before commit, delete the copy on rollback; auto-reject), reject. Files: `apps/api/src/admin/admin-suggestions.service.ts`, `apps/api/src/admin/admin-suggestions.controller.ts`, `apps/api/src/admin/admin.module.ts` (with T054 makes T052 pass)
- [ ] T056 [US4] Web: suggest action on the lesson page and status in the list; admin `SuggestionsPage` and `SuggestionPage` (sentences, approve form with optional category/level/tags fields — the fields load their options once US6 exists). Files: `apps/web/src/features/lesson/LessonPage.tsx`, `apps/web/src/admin/SuggestionsPage.tsx`, `apps/web/src/admin/SuggestionPage.tsx`, `apps/web/src/app/routes.tsx` (makes T053 pass)

---

## Phase 7: User Story 6 — Organise and filter the library (Priority: P2)

**Goal**: categories managed by the admin; category, confirmed level and tags on library lessons; learner filters.

**Independent Test**: categories "Business" and "Travel"; two lessons with different category/level/tags; filter "Business" + "B1" shows one (spec US6).

- [ ] T057 [P] [US6] Integration test for categories: add, rename (`409 category_exists`, case-insensitive), reorder (`422 order_mismatch`), delete unused → 204, used → `409 category_in_use { lessonCount }`; `lessonCount` in the list; audit rows. File: `apps/api/test/integration/admin-categories.spec.ts`
- [ ] T058 [P] [US6] Integration test for lesson meta and filters: `PUT /admin/library/{id}/meta` normalises tags (trim, collapse spaces, lower case, dedupe), refuses > 10 or > 40 chars (`422 invalid_tags`), unknown category → 404; `GET /admin/tags?prefix=` (≤ 20, library only); `GET /videos?categoryId&level&tag&tag` matches all; lessons without category/level only without those filters; `GET /library/filters` lists used values only and 404 without access; learners' own lessons cannot get meta; each meta change writes one audit row (FR-037). File: `apps/api/test/integration/library-organise.spec.ts`
- [ ] T059 [P] [US6] Web tests: admin Categories page (add, rename, reorder, in-use message); meta editor with tag suggestions; learner filter bar (category, level, tags) and "Chưa phân loại"/"Chưa có trình độ". Files: `apps/web/src/admin/CategoriesPage.test.tsx`, `apps/web/src/admin/LibraryLessonPage.test.tsx`, `apps/web/src/features/videos/LibraryFilters.test.tsx`
- [ ] T060 [US6] `AdminCategoriesService` / controller. Files: `apps/api/src/admin/admin-categories.service.ts`, `apps/api/src/admin/admin-categories.controller.ts`, `apps/api/src/admin/admin.module.ts` (makes T057 pass)
- [ ] T061 [US6] Meta and tags: `PUT /admin/library/{id}/meta`, `GET /admin/tags`, tag normaliser `apps/api/src/library/tags.ts`; category/level/tags in admin and learner DTOs. Files: `apps/api/src/admin/admin-library.service.ts`, `apps/api/src/admin/admin-library.controller.ts`, `apps/api/src/library/tags.ts`
- [ ] T062 [US6] Learner filters in `GET /videos` and `GET /library/filters`. Files: `apps/api/src/videos/videos.service.ts`, `apps/api/src/library/library.controller.ts` (with T061 makes T058 pass)
- [ ] T063 [US6] Web admin: `CategoriesPage`; meta editor (category select, level select, tag input with suggestions) on `LibraryLessonPage` and in the approve form of `SuggestionPage`. Files: `apps/web/src/admin/CategoriesPage.tsx`, `apps/web/src/admin/LibraryLessonPage.tsx`, `apps/web/src/admin/SuggestionPage.tsx`, `apps/web/src/app/routes.tsx`
- [ ] T064 [US6] Web learner filter bar on the list (only when the learner can see the library). Files: `apps/web/src/features/videos/LibraryFilters.tsx`, `apps/web/src/features/videos/VideoListPage.tsx` (with T063 makes T059 pass)

---

## Phase 8: User Story 5 — Admin removes, moves and returns library lessons (Priority: P3)

**Goal**: remove library lessons while learners keep history; move a learner's lessons into the library; return them on removal.

**Independent Test**: remove a practised library lesson → gone from lists, notebook entries and stats stay; move 6 of the owner's lessons; remove one with "Return to learner" → back in "Mine" with progress (spec US5).

- [ ] T065 [P] [US5] Integration test for remove/move/return: "delete" sets `removed_at`, deletes the audio object and every `lesson_progress` row, keeps sessions, attempts, word errors and notebook entries; the lesson is 404 for learners; a notebook entry shows `sourceRemoved: true`; statistics inputs (minutes, attempts) unchanged; move is all-or-nothing (`409 already_in_library`), only `ready` own lessons, sets `origin=moved`, `moved_from_user_id`; the learner sees moved lessons with progress without library access; "return" restores `user_id`, clears `moved_from_user_id`, deletes other learners' progress rows, keeps the audio; `409 cannot_return` when not moved, and also when the original learner's account was deleted (`moved_from_user_id` NULL), and the admin detail then offers only "Delete completely" (FR-009b); `GET /admin/users/{id}/lessons` gives titles and metadata only; audit rows. File: `apps/api/test/integration/library-remove.spec.ts`
- [ ] T066 [P] [US5] Web tests: admin remove dialog (return default for moved lessons, only delete otherwise); move dialog on the users page; notebook entry of a removed lesson shows `lesson.removed` and no source link; open lesson page gets 404 → message and back to the list. Files: `apps/web/src/admin/LibraryLessonPage.test.tsx`, `apps/web/src/admin/UsersPage.test.tsx`, `apps/web/src/features/notebook/NotebookPage.test.tsx`
- [ ] T067 [US5] Admin back end: `remove` (modes), `move`, `GET /admin/users/{id}/lessons`. Files: `apps/api/src/admin/admin-library.service.ts`, `apps/api/src/admin/admin-library.controller.ts`, `apps/api/src/admin/admin-users.controller.ts`
- [ ] T068 [US5] Notebook: `sourceRemoved` for entries whose lesson is removed or not readable any more. File: `apps/api/src/notebook/notebook.service.ts` (with T067 makes T065 pass)
- [ ] T069 [US5] Web: remove dialog, move-lessons dialog, notebook removed source, lesson page 404 handling. Files: `apps/web/src/admin/LibraryLessonPage.tsx`, `apps/web/src/admin/UsersPage.tsx`, `apps/web/src/features/notebook/NotebookPage.tsx`, `apps/web/src/features/lesson/LessonPage.tsx` (makes T066 pass)

---

## Phase 9: User Story 7 — AI-estimated CEFR level for every new lesson (Priority: P3)

**Goal**: the worker estimates a level for every new lesson with the local model; code measures and validates; the admin confirms library levels; learners see "Estimated level" on their own lessons.

**Independent Test**: one library and one learner lesson get a suggestion with reasons; the admin confirms the library level; the learner sees "Estimated level" (spec US7).

- [ ] T070 [P] [US7] Worker test for `level_metrics`: words per minute, mean words per sentence, unclear share and word count on fixed word-timing fixtures (exact numbers). File: `apps/worker/tests/test_level_metrics.py`
- [ ] T071 [P] [US7] Worker test for `level.py` with a fake `LlmClient`: the prompt has the metrics and all sentences, or an even sample of whole sentences when over `maxWords`; parsing accepts a valid answer; drops a level outside A1–C2, `hardWords` not in the transcript, > 3 reasons or > 200 chars, broken JSON → `None`; `runs=3` returns the middle level; `promptVersion` = `level-v1`. File: `apps/worker/tests/test_level.py`
- [ ] T072 [P] [US7] Worker runner test: with `levelEstimate.enabled` the step runs after vocabulary with stage `estimating_level` and the result carries `levelEstimate`; disabled → no call; an exception or `None` → the job still succeeds without it; `estimate_level` jobs post only `{ levelEstimate }`; `import-audio` prints the level per file. Files: `apps/worker/tests/test_run_once.py`, `apps/worker/tests/test_importer.py`
- [ ] T073 [P] [US7] Integration test (api): a result with a valid `levelEstimate` stores `videos.level_estimate` and one `level_estimates` row with `promptVersion` and `model` (FR-041); an invalid one (re-check of `hardWords` against the stored text) is dropped and the lesson is still `ready`; payload `levelEstimate { enabled, runs, maxWords }` follows config; `POST /admin/library/{id}/estimate-level` → 202, `estimate_level` job with sentences and api-computed metrics, counts toward the cap, no quota, `409 not_ready`; learner DTO: own lesson has `levelEstimate`, library lesson only `level` (confirmed); admin list shows the suggestion; confirming via meta sets `cefr_level` and keeps the estimate. File: `apps/api/test/integration/level-estimate.spec.ts`
- [ ] T074 [P] [US7] Unit test for `level:eval` maths: exact and within-one rates, repeat agreement only for the same prompt and model, no titles in the output. File: `apps/api/test/unit/level-eval.spec.ts`
- [ ] T075 [P] [US7] Implement `level_metrics.py` (pure functions). File: `apps/worker/src/worker/pipeline/level_metrics.py` (makes T070 pass)
- [ ] T076 [US7] Implement `level.py` (`build_prompt`, `parse_estimate`, `estimate_level(llm, sentences, metrics, runs, max_words)`, `PROMPT_VERSION = "level-v1"`, reasons in Vietnamese, `hardWords` in English) reusing `LlmClient` and `_extract_json_array`-style parsing. File: `apps/worker/src/worker/pipeline/level.py` (makes T071 pass)
- [ ] T077 [US7] Worker integration: level step in `build_lesson` / `Runner._process`, `estimate_level` job type, importer per-file level line. Files: `apps/worker/src/worker/lesson.py`, `apps/worker/src/worker/runner.py`, `apps/worker/src/worker/importer.py` (makes T072 pass)
- [ ] T078 [US7] Api: `level-estimate-check.ts` (schema + `hardWords` re-check), store in `IngestService` / `AudioIngestService`, payload config, `estimate_level` job creation and result, DTO rules. Files: `apps/api/src/ingest/level-estimate-check.ts`, `apps/api/src/ingest/ingest.service.ts`, `apps/api/src/ingest/audio-ingest.service.ts`, `apps/api/src/admin/admin-library.service.ts`, `apps/api/src/admin/admin-library.controller.ts`, `apps/api/src/videos/videos.service.ts` (makes T073 pass)
- [ ] T079 [US7] `level:eval` script and `package.json` entry. Files: `apps/api/src/scripts/level-eval.ts`, `apps/api/package.json` (makes T074 pass)
- [ ] T080 [US7] Web: "Estimated level" panel with reasons on own lessons (label `level.estimate`); admin suggested level with reasons, hard words and a "Use this level" button on `LibraryLessonPage` and `SuggestionPage`; "Estimate level" action. Files: `apps/web/src/features/lesson/LevelEstimatePanel.tsx`, `apps/web/src/features/lesson/LessonPage.tsx`, `apps/web/src/admin/LibraryLessonPage.tsx`, `apps/web/src/admin/SuggestionPage.tsx`

---

## Phase 10: Polish & Cross-Cutting Concerns

- [ ] T081 [P] Document the research R15 variables in `apps/api/README.md` (env table) and list them for the owner to add to `apps/api/.env.example` (the owner edits that file); document `device:library` and `level:eval`
- [ ] T082 [P] Document in `apps/worker/README.md`: `dailyVideoLimit` default 50 and "the lower of the worker and api caps applies", the level step, stages, `import-audio` needs `device:library`
- [ ] T083 [P] Add `client_max_body_size` (= `LEARNER_AUDIO_MAX_MB` + 1 MB) for `/api/videos/audio` to the nginx notes in `docs/trust-proxy.md` (or a new `docs/nginx.md`)
- [ ] T084 [P] Data note: add the uploaded-audio sentence from `contracts/ui-text.md` to the sign-up page and change the `SIGNUP_DATA_NOTE_VERSION` default to `2026-12-2`. Files: `apps/web/src/features/signup/SignupPage.tsx`, `apps/api/src/common/config/config.ts`
- [ ] T085 e2e: learner with and without access; quota refusal; cancel; admin adds a link and sets meta; filters; suggestion approve. File: `apps/web/tests/e2e/master-library.spec.ts`
- [ ] T086 Security review of the diff: every learner read path uses `readableVideoWhere`; admin DTOs have no practice data (counts only) and masked emails; no store keys, presigned URLs or tokens in code, logs or tests; job payloads have no account data; uploads never buffered in memory (`apps/api/src/`, `apps/worker/src/worker/`)
- [ ] T087 Run `npm run lint`, `npm run typecheck`, `npm test` (all workspaces), `npm run test:e2e -w apps/web`, `uv run ruff check` and `uv run pytest` in `apps/worker`; fix findings in this feature's files
- [ ] T088 Walk through `specs/004-master-library/quickstart.md` §1–§8 on a local stack (owner runs the migration on their dev database) and record the result in the PR description
- [ ] T089 Update the PRD (`PRD – YouTube Dictation App.md`) with a short "Master library" note pointing to spec 004 (owner to review)
- [ ] T090 Level check set (SC-011–SC-013, owner + developer): the owner sets the level of 20–30 library lessons by hand; run `npm run level:eval -w apps/api` twice; record exact rate, within-one rate (goal ≥ 80%), repeat agreement (goal ≥ 90%) and valid-estimate rate (goal ≥ 95%) in `specs/004-master-library/research.md` R12. If a goal is missed, keep showing estimates to the admin only and raise `LEVEL_ESTIMATE_RUNS` or change the prompt version before trusting them

---

## Dependencies & Execution Order

### Cross-spec order (002 + 004 on this branch)

1. 004 Phase 1 (T001–T003) with 002 Phase 1 (002 T001).
2. 002 Phase 2 (002 T005–T019).
3. 004 Phase 2 (T004–T017).
4. 004 US1 (T018–T032) together with 002 US1 (002 T020–T038; 002 T031 writes `AudioIngestService`, 004 T026 supplies and checks its library parts) and 002 US2 (player).
5. 004 US2 (T033–T047), then 002 US5 (learner upload, 002 T061–T070) which needs `QuotaService`.
6. 004 US3, US4, US6; 002 US3, US4.
7. 004 US5, US7.
8. Polish of both lists.

### Phase dependencies (this list)

- **Setup**: T001 before 002 T016's `uploadStream`/`copy`; T002 before T076 (prompt shape and `maxWords`).
- **Foundational**: needs 002 Phase 2; blocks all stories.
- **US1, US2 (P1)**: after Phase 2; independent of each other.
- **US3**: after Phase 2 (uses the users page of 003).
- **US4**: after US1 (library lessons exist); its approve form gets category/level/tags fields from US6 (the endpoint accepts them from the start).
- **US6**: after US1.
- **US5**: after US1; uses notebook code changed in Phase 2.
- **US7**: after US1 and 002 US1 (folder import path); T002 first.
- **Polish**: after the stories you ship.

### Within each story

Tests first and failing → api service → controller → worker → web. T024 before T026; T027
before T031; T040 before T043 and 002 T067; T043 before 002 T054; T054 before T055; T060–T061 before T063.

### Parallel opportunities

- Phase 2 tests T004–T008 together; T011, T012, T016, T017 together after T009–T010.
- US1 tests T018–T023 together; T025 with T024.
- US2 tests T033–T039 together; worker T045 and web T046–T047 in parallel with api T040–T044 once contracts are generated.
- US3 and US6 can be built in parallel after US1; US4 in parallel with US6.
- US7 worker tasks (T070–T072, T075–T077) in parallel with api T073–T074, T078–T079.

### Parallel example: User Story 2

```text
T033 apps/api/test/integration/quota.spec.ts
T034 apps/api/test/integration/quota-release.spec.ts
T035 apps/api/test/integration/worker-cap.spec.ts
T036 apps/api/test/integration/lesson-stage.spec.ts
T037 apps/api/test/integration/admin-users.spec.ts + contract/admin.contract.spec.ts
T038 apps/worker/tests/test_run_once.py, test_download.py, test_api_client.py
T039 apps/web/src/features/videos/*.test.tsx
```

### Parallel example: User Story 7

```text
T070 apps/worker/tests/test_level_metrics.py
T071 apps/worker/tests/test_level.py
T073 apps/api/test/integration/level-estimate.spec.ts
T074 apps/api/test/unit/level-eval.spec.ts
```

---

## Implementation Strategy

### MVP first

**Phase 1 → 002 Phase 1–2 → Phase 2 → US1 + 002 US1–US2 → US2**: the owner fills the library
(folder import, YouTube links), a private group practises it, and the limits protect the worker.
Keep `LIBRARY_ENABLED=false` in production until the owner opens it to the group (quickstart §7).

### Incremental delivery

- Release 1: MVP above.
- Release 2: US3 (access page), US6 (organise and filter), 002 US5 (learner upload), US4
  (suggestions).
- Release 3: US5 (remove/move/return), US7 (level estimate; trust it only after `level:eval`
  meets SC-011/SC-012), polish.

---

## Notes

- [P] = different files, no dependency on unfinished tasks.
- Production migrations and environment changes need human approval.
- Never commit `.env` files, store keys, presigned URLs or tokens, even in test fixtures.
