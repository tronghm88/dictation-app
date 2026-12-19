---
description: "Tasks for 005-moderator-lesson-editor"
---

# Tasks: Moderators and the Lesson Editor

**Input**: `specs/005-moderator-lesson-editor/` — plan.md, spec.md, research.md (R1–R13),
data-model.md, contracts/ (editor-api.md, ingest-api-delta.md, ui-text.md), quickstart.md.

**Tests**: REQUIRED. Constitution Principle IV (test-first) and plan R13: each test task is
written first and must fail before the implementation task after it.

**Organization**: by user story (spec.md). US6 (P3) is placed right after US2 because a timeline
save is not safe to ship without it (plan Delivery Order 4).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: US1–US6 from spec.md
- Paths are from the repository root (monorepo: `apps/api`, `apps/web`, `apps/worker`, `packages/*`)

---

## Phase 1: Setup

**Purpose**: new package, config and checks that the rest depends on.

- [X] T001 Create workspace package `packages/timeline` (package.json `@dictation/timeline`, tsconfig.json, tsconfig.build.json, vitest.config.ts, eslint.config.js, `src/index.ts`, `test/`) by copying the layout of `packages/grading`; add it as a dependency of `apps/api/package.json` and `apps/web/package.json`
- [X] T002 [P] Verify R4: search all readers of `segments.word_from/word_to` (`wordFrom`, `wordTo`, `word_from`, `word_to`) in `apps/api/src` and `apps/worker/src`, and record the list and the decision (keep "raw range by time" or change) as a note under R4 in `specs/005-moderator-lesson-editor/research.md`
- [X] T003 [P] Add the `EDITOR_*` variables (data-model §9, R12) with validation and defaults to `apps/api/src/common/config/config.ts`, plus tests for invalid values in `apps/api/test/unit/config.spec.ts`
- [ ] T004 [P] Add the `EDITOR_*` variables with comments to `apps/api/.env.example` and the env table in `README.md` (README table done in `apps/api/README.md`; `.env.example` left for the owner: agents may not edit `.env*` files)

---

## Phase 2: Foundational (blocks every story)

**Purpose**: schema, the shared timeline rules, retired-sentence handling on every read path,
audit and contracts.

### Schema

- [X] T005 Update `apps/api/prisma/schema.prisma` per data-model.md §1–§8: `User.isModerator`; `Video.timelineVersion`, `timelineSavedAt`, `timelineSavedByAdminId`, `timelineSavedByUserId`, `infoUpdatedAt`; `Segment.retiredAt`, `timelineVersion`, `words`, `enrichPending` (remove `@@unique([videoId, idx])`); `LessonProgress.timelineVersion`; `SegmentReport` status/snapshot/status-change columns and `videoId` relation; new enum `SegmentReportStatus`; new model `TimelineVersion`; `AuditEvent.actorUserId`; new `AuditKind` and `JobType.enrich_sentences` values
- [X] T006 Write migration `apps/api/prisma/migrations/<ts>_moderator_lesson_editor/migration.sql`: columns, enums, partial unique index `segments(video_id, idx) WHERE retired_at IS NULL`, index `segments(video_id) WHERE enrich_pending AND retired_at IS NULL`, `users` CHECK and partial index, `segment_reports` backfill of `video_id/snapshot_*` from `segments` then NOT NULL, index `segment_reports(video_id, status, created_at DESC)`, `timeline_versions` table with unique `(video_id, version)`
- [X] T007 Migration test (backfill, partial unique index allows a retired and an active row with the same idx, CHECK refuses a moderator library account) in `apps/api/test/integration/moderator-editor-migration.spec.ts`

### `@dictation/timeline` (test-first, R5)

- [X] T008 [P] Tests for operations `split`, `merge`, `moveFirstWordToPrevious`, `moveLastWordToNext`, `setStart`, `setEnd`, `deleteSentence`, `editWords` (times from word timings, added-word time inside the gap with `minWordS`, changed word `score = null`, sentence start/end unchanged by word edits) in `packages/timeline/test/operations.test.ts`
- [X] T009 [P] Tests for `validateTimeline` (end ≤ start, overlap, outside media, no words, no sentences, word > 50 chars, words out of time order, touching sentences allowed; a cut word or a word outside `[start, end]` is NOT a problem) in `packages/timeline/test/validate.test.ts`
- [X] T010 [P] Tests for `flags` (`empty`, `silence` > `silenceS` inside or at edges, `too_long` by seconds or words, `overlap`, `gap` > `gapS`, `cut_word`, `word_outside`; no word is ever moved by a flag) in `packages/timeline/test/flags.test.ts`
- [X] T011 [P] Tests for `diffTimelines` (unchanged = same words, start, end to the millisecond; changed; added; retired; summary counts incl. splits, merges, deletes, word edits) in `packages/timeline/test/diff.test.ts`
- [X] T012 [P] Tests for `mapPosition` (old start inside a new sentence; in a deleted gap → next; after the end → last; empty old list) in `packages/timeline/test/position.test.ts`
- [X] T013 Implement types and operations in `packages/timeline/src/types.ts` and `packages/timeline/src/operations.ts`
- [X] T014 [P] Implement `validateTimeline` in `packages/timeline/src/validate.ts`
- [X] T015 [P] Implement `flags` in `packages/timeline/src/flags.ts`
- [X] T016 [P] Implement `diffTimelines` in `packages/timeline/src/diff.ts`
- [X] T017 [P] Implement `mapPosition` in `packages/timeline/src/position.ts`; export all from `packages/timeline/src/index.ts`

### Retired sentences on every read path (R3)

- [X] T018 Isolation test: create a library lesson with one retired and one active sentence of the same idx, and assert the retired id never appears in `GET /videos/{id}/lesson`, `POST /segments/{id}/report` (404), `POST /attempts` (409 `lesson_updated`), `PUT /progress/{videoId}`, stats "practise again" list, admin library detail, suggestion copy, in `apps/api/test/integration/retired-segments.spec.ts`
- [X] T019 Create `activeSegmentWhere` (Prisma) and `activeSegmentSql(alias)` in `apps/api/src/common/db/active-segments.ts`
- [X] T020 Use active sentences in `getLesson`, `readableSegment` and `vocabRows` in `apps/api/src/lessons/lessons.service.ts`
- [X] T021 Use active sentences in `startAttempt` (retired → `409 lesson_updated`), `lessonCompleted` and the progress idx check in `apps/api/src/practice/practice.service.ts`
- [X] T022 [P] Use active sentences in the "practise these sentences" query in `apps/api/src/stats/stats.service.ts` and `apps/api/src/stats/aggregates.ts` (history aggregates keep reading retired rows, R3)
- [X] T023 [P] Use active sentences in the lesson detail of `apps/api/src/admin/admin-library.service.ts` and in the copy of `apps/api/src/admin/admin-suggestions.service.ts` (copy `words`, `timeline_version` not copied)
- [X] T024 Test (must fail first): `storeLessonData` does not touch segments or vocabulary of a lesson with `timeline_version > 0` (updates words/title only, logs a warning) in `apps/api/test/integration/ingest.spec.ts`
- [X] T024a Guard in `apps/api/src/ingest/store-lesson-data.ts` so T024 passes

### Audit, masking, contracts

- [X] T025 [P] Tests (must fail first): audit kinds and detail builders `moderatorOn/Off`, `lessonInfoSet` (title old/new allowed), `timelineSave`, `timelineRestore`, `reportStatusSet`, and `actorUserId` on `record`, in `apps/api/test/unit/audit-detail.spec.ts`
- [X] T025a Implement them in `apps/api/src/audit/audit.service.ts` so T025 passes
- [X] T026 [P] Tests (must fail first): `maskEmailForModerator` (2 chars + `***@domain`; 1-char local part; no `@`) and `reporterLabel(displayName, email)` / `savedByLabel(actor, viewer)` (FR-034, FR-034a) in `apps/api/test/unit/email.spec.ts`
- [X] T026a Implement them in `apps/api/src/auth/email.ts` so T026 passes
- [X] T027 Add `contracts/editor-api.md` paths and schemas (role, editor, info, timeline, history, restore, reports, count, status, admin users moderator, learner `timelineVersion` and `409 lesson_updated`) and the `enrich_sentences` ingest schemas to `packages/contracts/openapi.yaml` and `packages/contracts/schemas/`; regenerate `packages/contracts/src/generated/`

**Checkpoint**: `npm run typecheck && npm test` green; nothing visible to users changed.

---

## Phase 3: User Story 1 — Admin makes a learner a moderator (P1) 🎯 MVP

**Goal**: the admin gives and removes the role; it applies at the next request and includes
library access.
**Independent test**: spec US1 — make one of two learners a moderator, check only they get the
moderator tools, remove the role, check they are gone.

- [X] T028 [P] [US1] Integration tests: `PUT /admin/users/{id}/moderator` on/off, `409 not_active` for pending/disabled, kept when disabled, audit rows, `?moderator=true` filter, `isModerator` in rows, in `apps/api/test/integration/admin-users.spec.ts`
- [X] T029 [P] [US1] Integration tests: `GET /me/role`; `ModeratorGuard` → 403 on the next request after removal and for disabled accounts; moderator with `library_access=false` reads library lessons; `/moderation/*` 404 when `LIBRARY_ENABLED=false`; learner token on `/admin/*` refused, in `apps/api/test/integration/moderator-role.spec.ts`
- [X] T030 [P] [US1] Unit test for `loadViewer` / `readableVideoWhere` with the role in `apps/api/test/integration/lesson-access.spec.ts`
- [X] T031 [US1] Extend `Viewer` with `isModerator`, read `status` and `is_moderator`, and include the role in `libraryAccess` in `apps/api/src/common/db/lesson-access.ts`
- [X] T032 [US1] Create `ModeratorGuard` (after `JwtAuthGuard`; 403 `not_moderator`; 404 when the library is off) in `apps/api/src/auth/moderator.guard.ts`
- [X] T033 [P] [US1] Create `GET /me/role` in `apps/api/src/me/role.controller.ts` and a `MeModule` registered in `apps/api/src/app.module.ts`
- [X] T034 [US1] Add `setModerator`, the list filter and `isModerator` field to `apps/api/src/admin/admin-users.service.ts` and `PUT :id/moderator` + `moderator` query to `apps/api/src/admin/admin-users.controller.ts`
- [ ] T035 [P] [US1] Admin UI: "Moderator" column, "Chỉ moderator" filter, "Đặt làm moderator"/"Bỏ quyền moderator" with confirm text (ui-text.md) in `apps/web/src/admin/UsersPage.tsx` and `apps/web/src/admin/adminClient.ts`, tests in `apps/web/src/admin/UsersPage.test.tsx`
- [ ] T036 [P] [US1] Learner role hook `useRole()` (TanStack Query on `GET /me/role`, refetch on window focus) in `apps/web/src/app/role.ts`, next to `apps/web/src/app/meta.ts` and outside the lazy editor chunk (the lesson page and nav import it), with a test in `apps/web/src/app/role.test.ts`

**Checkpoint**: US1 independent test passes (UI shows the role; moderator tools are added by US2/US4).

---

## Phase 4: User Story 2 — Fix the sentence timeline (P1) 🎯 MVP

**Goal**: moderators (and the admin through US5) split, merge, move words, trim, delete and edit
words, then save atomically.
**Independent test**: spec US2 — delete a silent sentence, split a long one, move a word, edit a
word, save, check as a learner.

### Tests (write first)

- [ ] T037 [P] [US2] Integration tests for `GET /moderation/lessons/{id}`: library ready lessons only (own lessons of others 404, removed 404, not ready 404), words from `words.data` or `segments.words`, `openReports`, `config`, in `apps/api/test/integration/lesson-editor.spec.ts`
- [ ] T038 [P] [US2] Integration tests for `PUT /moderation/lessons/{id}/timeline`: split/merge/move/trim/delete/word edit results; unchanged rows keep id and attempts; changed rows retired, new rows inserted with `enrich_pending`; idx 0..n-1; `422 invalid_timeline` problems; `409 timeline_conflict` with `savedBy`; body > 2 MB → 413; version row and audit row; server forces `score = null` on changed words; lesson removed from the library during a save → `404 not_found` and nothing written, in `apps/api/test/integration/lesson-editor-timeline.spec.ts`
- [ ] T039 [P] [US2] Atomicity test: a failure injected after retiring rows leaves the old timeline and version unchanged (SC-003) in `apps/api/test/integration/lesson-editor-timeline.spec.ts`
- [ ] T040 [P] [US2] Integration tests for `enrich_sentences`: one queued job per lesson after several saves; claim payload built at claim time (≤ 500, no account data); result written only to active same-text rows, vocab rechecked, `enrich_pending` cleared; retired/unknown ids ignored; counts toward the worker cap, in `apps/api/test/integration/enrich-sentences.spec.ts`
- [X] T041 [P] [US2] Worker tests: `enrich_sentences` job builds translations and vocab for the given texts and posts the result; invalid payload fails non-retryable, in `apps/worker/tests/test_run_enrich_job.py`

### API

- [ ] T042 [US2] Create the `lesson-editor` module skeleton (`apps/api/src/lesson-editor/lesson-editor.module.ts`, `EditorActor` type, library-lesson lookup `ready + not removed + library account`) and register it in `apps/api/src/app.module.ts`
- [ ] T043 [US2] Implement `LessonEditorService.load` (words per sentence from `segments.words` or `words.data[word_from..word_to]`, open report counts, config, `savedBy` masked for moderators) in `apps/api/src/lesson-editor/lesson-editor.service.ts`
- [ ] T044 [US2] Implement `timeline-writer.ts` (`FOR UPDATE` on the video, version check, `validateTimeline`, `diffTimelines`, retire/insert, two-step idx rewrite, derived fields per data-model §3, version 0 snapshot on first save, `timeline_versions` row, `videos.timeline_*`, `enrich_pending`, audit) in `apps/api/src/lesson-editor/timeline-writer.ts`
- [ ] T045 [US2] Implement `LessonEditorService.saveTimeline` and `history` using the writer in `apps/api/src/lesson-editor/lesson-editor.service.ts`
- [ ] T046 [US2] Create `ModerationController` with `GET lessons/:id`, `PUT lessons/:id/timeline`, `GET lessons/:id/history` (JwtAuthGuard + ModeratorGuard, body schemas and size limit) in `apps/api/src/lesson-editor/moderation.controller.ts`
- [ ] T047 [US2] Queue the coalesced `enrich_sentences` job after a save (advisory lock like `estimate_level`) in `apps/api/src/lesson-editor/timeline-writer.ts`; build the claim payload at claim time in `apps/api/src/jobs/jobs.service.ts`
- [ ] T048 [US2] Handle the `enrich_sentences` result (validation, `recheckVocabItems`, active same-text write, vocab insert) in `apps/api/src/ingest/ingest.service.ts` and payload types in `apps/api/src/ingest/ingest-payloads.ts`

### Worker

- [X] T049 [P] [US2] Add `EnrichSentencesJob`/`EnrichSentencesResult` models in `apps/worker/src/worker/models/ingest.py` and `post_enrich_result` in `apps/worker/src/worker/api_client.py`
- [X] T050 [US2] Add `enrich_sentences` to `JOB_TYPES` and `_build_enrich_result` (existing `translate_sentences` and vocabulary step of `lesson.py` on the given texts) in `apps/worker/src/worker/runner.py`

### Web (editor chunk)

- [ ] T051 [P] [US2] Tests for `editorReducer` (apply each operation, undo/redo, discard all, dirty flag, flags recomputed, validation problems) in `apps/web/src/features/lesson-editor/editorReducer.test.ts`
- [ ] T052 [US2] Implement `editorReducer` over `@dictation/timeline` in `apps/web/src/features/lesson-editor/editorReducer.ts`
- [ ] T053 [P] [US2] Editor API adapter interface with the moderator implementation (`load`, `saveTimeline`, `history`, `saveInfo`, reports calls) in `apps/web/src/features/lesson-editor/editorApi.ts`
- [ ] T054 [US2] `EditorPage` (DesktopOnly, header, two tabs from `?section`, `?sentence` selection, unsaved guard with `useBlocker` and texts from ui-text.md) in `apps/web/src/features/lesson-editor/EditorPage.tsx` and `apps/web/src/features/lesson-editor/editor.module.css`
- [ ] T055 [US2] `SentenceList` (left column: one scrolling list of compact rows — number, flag chips, report count, start–end, length, words as text; "Chỉ hiện câu cần xem"; select by click or ↑/↓, selected row highlighted and kept in view; `content-visibility: auto`) in `apps/web/src/features/lesson-editor/SentenceList.tsx`
- [ ] T056 [US2] `ZoomTimeBar` (sentence ±3 s, word blocks from timings, draggable start/end handles, click a word gap to split, playhead, cut-word warning; neighbours' words dashed; a word too narrow for its block shows on hover/focus) reusing styles of `apps/web/src/features/lesson/TimeBar.tsx`, in `apps/web/src/features/lesson-editor/ZoomTimeBar.tsx`
- [ ] T057 [US2] `SentencePanel` (right column, fixed, ≥ 720 px at 1440 px: `ZoomTimeBar`, `WordEditor`, warnings, play / play 2 s before/after through `apps/web/src/player/player-controller.ts` using the draft neighbours for padding, ±nudge, type a time, set to play position, merge with next, delete) in `apps/web/src/features/lesson-editor/SentencePanel.tsx`
- [ ] T058 [US2] `WordEditor` (word chips: click to change, ✕ delete, "+ từ" add, ⇤ move first word to the previous sentence, ⇥ move last word to the next; ≥ 1 word; ≤ 50 chars; no whitespace or punctuation-only word; cut-word and word-outside warnings, never blocking) in `apps/web/src/features/lesson-editor/WordEditor.tsx`
- [ ] T059 [US2] `TimelineTab` (sticky player at top, two-column layout `SentenceList` | `SentencePanel`, playback follows the selected sentence, keyboard shortcuts ↑/↓, Space, `[` `]` `{` `}`, `S`, Ctrl+Z / Ctrl+Shift+Z, Save with problem list, conflict message keeping the draft, saved message, "Đang tạo bản dịch…") in `apps/web/src/features/lesson-editor/TimelineTab.tsx`
- [ ] T060 [P] [US2] Component tests for TimelineTab (selecting a row fills the panel, split by gap click, word chip edit/delete/move, delete, save refused with problems, conflict keeps draft, `404` on save shows "Bài học này không còn tồn tại.", a YouTube video that cannot play still shows the timeline and the learner page's player error) in `apps/web/src/features/lesson-editor/TimelineTab.test.tsx`
- [ ] T061 [US2] Route `/videos/:videoId/edit` (lazy chunk) in `apps/web/src/app/routes.tsx`; "Sửa bài học" button with report badge for moderators on the lesson page header in `apps/web/src/features/lesson/LessonPage.tsx` and in the library tile menu in `apps/web/src/features/library/LibraryPage.tsx` and `apps/web/src/features/library/LibraryCategoryPage.tsx`
- [ ] T062 [US2] Playwright e2e: moderator splits, trims, deletes, edits a word, saves; learner sees the new sentences and playback times, in `apps/web/tests/e2e/lesson-editor.spec.ts`
- [ ] T063 [US2] Verify SC-007: open the editor on a 30-minute lesson (~400 sentences) and record open time and scroll smoothness in `specs/005-moderator-lesson-editor/research.md` (R10 note); fix before continuing if it fails

**Checkpoint**: US2 independent test passes for a moderator.

---

## Phase 5: User Story 6 — Learners keep a sensible state (P3, ships with US2)

**Goal**: positions move, unchanged sentences stay completed, open pages reload.
**Independent test**: spec US6 — complete 1–10, stop at 11, moderator splits 5 and deletes 9,
learner reopens.

- [ ] T064 [P] [US6] Integration tests: the save does not write `lesson_progress`; on the learner's next `GET /videos/{id}/lesson` the position is remapped and `timeline_version` updated, only for that learner (another learner's row unchanged until they open the lesson); a learner two versions behind is mapped in one step; progress mapped (deleted sentence before → same spoken sentence), unchanged completed stay completed, split sentence not completed, past stats/streak/notebook unchanged, `409 lesson_updated` on stale `timelineVersion` for attempts and progress, in `apps/api/test/integration/lesson-editor-learners.spec.ts`
- [ ] T065 [US6] Lazy remap in `getLesson` (scoped by `user_id`): when `lesson_progress.timeline_version` < `videos.timeline_version`, map the position with `mapPosition` from the `timeline_versions.snapshot` of the learner's version to the active sentences and update `current_segment_idx` and `timeline_version`; store the current version in `PUT /progress/{videoId}`, in `apps/api/src/lessons/lessons.service.ts` and `apps/api/src/practice/practice.service.ts` (schema column from T005/T006)
- [ ] T066 [US6] Add `timelineVersion` to `LessonDto` in `apps/api/src/lessons/lessons.service.ts`; accept optional `timelineVersion` and answer `409 lesson_updated` in `apps/api/src/practice/practice.service.ts` and `apps/api/src/practice/practice-schemas.ts`
- [ ] T067 [US6] Web: send `timelineVersion` with attempt and progress calls and, on `409 lesson_updated`, show "Bài học vừa được cập nhật. Đang tải lại…" and refetch the lesson in `apps/web/src/features/lesson/useAttempt.ts` and `apps/web/src/features/lesson/LessonPage.tsx`, with tests in `apps/web/src/features/lesson/useAttempt.test.tsx`

**Checkpoint**: MVP (US1 + US2 + US6) can be demonstrated and released to a private group.

---

## Phase 6: User Story 3 — Edit the lesson information (P2)

**Goal**: title, level, category, tags in their own section with their own Save.
**Independent test**: spec US3 — change title, level and a tag; library tile, lesson page and
filter show them.

- [ ] T068 [P] [US3] Integration tests for `PUT /moderation/lessons/{id}/info` (title 1–200, tags rules of spec 004, category not found, `409 info_conflict`, audit `lesson_info_set` with old/new values, timeline untouched) in `apps/api/test/integration/lesson-editor-info.spec.ts`
- [ ] T069 [US3] Implement `LessonEditorService.saveInfo` (moves the rules of `AdminLibraryService.setMeta` + title + `info_updated_at` conflict) in `apps/api/src/lesson-editor/lesson-editor.service.ts` and add `PUT lessons/:id/info` to `apps/api/src/lesson-editor/moderation.controller.ts`
- [ ] T070 [US3] Remove `PUT /admin/library/{id}/meta` and `AdminLibraryService.setMeta` (its rules now live in `saveInfo`; keep `LibraryMetaInput` for the suggestion approval) in `apps/api/src/admin/admin-library.controller.ts` and `apps/api/src/admin/admin-library.service.ts`; move the single-lesson cases of `apps/api/test/integration/library-organise.spec.ts` to `apps/api/test/integration/lesson-editor-info.spec.ts` (admin actor, `PUT /admin/library/{id}/editor/info`, audit `lesson_info_set`) and keep its bulk-category cases; remove the path from `packages/contracts/openapi.yaml`
- [ ] T071 [US3] `InfoTab` (title, level with AI estimate and reasons via `apps/web/src/admin/LevelSuggestion.tsx` pattern, category, tags reusing `apps/web/src/admin/MetaFields.tsx` logic, own Save/Discard, unsaved guard when switching tab) in `apps/web/src/features/lesson-editor/InfoTab.tsx`, tests in `apps/web/src/features/lesson-editor/InfoTab.test.tsx`

**Checkpoint**: US3 independent test passes.

---

## Phase 7: User Story 4 — Read and resolve wrong-answer reports (P2)

**Goal**: a reports view for library lessons with masked reporters, open-in-editor and status.
**Independent test**: spec US4 — two learners report a sentence; moderator sees "2 báo cáo",
opens it, fixes it, marks it resolved.

- [ ] T072 [P] [US4] Integration tests: report creation stores `video_id` and snapshot; list groups by sentence, newest first, filters, 50 per page, library lessons only (own lessons excluded); moderator sees `reporterLabel` (name, or masked email when no name) and never an email or user id; admin sees `reporterName` and `reporterEmail`; status change + reopen + note ≤ 500 + audit; counts endpoint; retired sentence shows snapshot and `retired: true`, in `apps/api/test/integration/moderation-reports.spec.ts`
- [ ] T073 [US4] Store `video_id` and `snapshot_*` in `reportSegment` in `apps/api/src/lessons/lessons.service.ts`
- [ ] T074 [US4] Implement `ReportsService` (list, count, setStatus, masking per actor) in `apps/api/src/lesson-editor/reports.service.ts`
- [ ] T075 [US4] Add `GET reports`, `GET reports/count`, `PUT reports/:id/status` to `apps/api/src/lesson-editor/moderation.controller.ts`; add `openReports` to library list items for moderators in `apps/api/src/library/library.controller.ts` (or its service)
- [ ] T076 [US4] `ReportsPage` (filters, grouped rows, masked reporter, "Mở trong trình sửa" → `/videos/:videoId/edit?section=timeline&sentence=…` selecting the active sentence covering `snapshotStart`, status actions with note) in `apps/web/src/features/lesson-editor/ReportsPage.tsx`, tests in `apps/web/src/features/lesson-editor/ReportsPage.test.tsx`
- [ ] T077 [US4] Route `/moderation/reports` and nav item "Báo lỗi bài học" for moderators in `apps/web/src/app/routes.tsx` and `apps/web/src/app/layout/`; report marks on rows in `apps/web/src/features/lesson-editor/SentenceList.tsx`
- [ ] T078 [US4] Playwright e2e for the reports flow in `apps/web/tests/e2e/moderation-reports.spec.ts`

**Checkpoint**: US4 independent test passes.

---

## Phase 8: User Story 5 — Admin edits lessons without the role (P2)

**Goal**: the admin uses the same editor and reports from the admin dashboard, plus history and
restore.
**Independent test**: spec US5 — as admin, edit timeline and info of a library lesson, check as a
learner; restore a previous version.

- [ ] T079 [P] [US5] Integration tests: admin editor/info/timeline/history routes work with `LIBRARY_ENABLED=false`; admin reports show full emails; restore creates a new version with `restoredFrom`, moves learners (US6 rules), audit `timeline_restore`; admin cookie refused on `/moderation/*`, in `apps/api/test/integration/admin-editor.spec.ts`
- [ ] T080 [US5] Implement `LessonEditorService.restore` (snapshot of version N as the desired list through the writer) in `apps/api/src/lesson-editor/lesson-editor.service.ts`
- [ ] T081 [US5] Create `AdminEditorController` (`/admin/library/:id/editor`, `/info`, `/timeline`, `/history`, `/restore`, `/admin/reports`, `/count`, `/:id/status`) with `AdminSessionGuard` in `apps/api/src/lesson-editor/admin-editor.controller.ts`
- [ ] T082 [P] [US5] Admin implementation of the editor API adapter in `apps/web/src/admin/adminEditorApi.ts` (uses `apps/web/src/admin/adminClient.ts`)
- [ ] T083a [US5] Replace the meta form of `apps/web/src/admin/LibraryLessonPage.tsx` with a "Sửa bài học" link to `/admin/library/:id/edit?section=info` (keep the lesson details, level suggestion and other actions); update `apps/web/src/admin/LibraryLessonPage.test.tsx` (no more `PUT …/meta` calls)
- [ ] T083 [US5] Admin routes `library/:id/edit` and `reports` in `apps/web/src/admin/AdminRoot.tsx`, nav "Báo lỗi bài học" in `apps/web/src/admin/AdminLayout.tsx`, "Sửa bài học" + badge in `apps/web/src/admin/LibraryPage.tsx` and `apps/web/src/admin/LibraryLessonPage.tsx`
- [ ] T084 [US5] History panel with "Khôi phục phiên bản {n}" (admin adapter only) in `apps/web/src/features/lesson-editor/HistoryPanel.tsx`, tests in `apps/web/src/features/lesson-editor/HistoryPanel.test.tsx`

**Checkpoint**: all stories independently testable.

---

## Phase 9: Polish & Cross-Cutting

- [ ] T085 [P] Contract tests for the new routes against `packages/contracts/openapi.yaml` in `apps/api/test/contract/editor.contract.spec.ts`
- [ ] T086 [P] Security review of the moderator surface (role check on every route, no email/user id in moderator DTOs, word timings only on editor routes, library-only queries) with the `speckit:security-auditor` agent; record findings in `specs/005-moderator-lesson-editor/checklists/security.md`
- [ ] T087 [P] Update the moderator/editor sections of `README.md` (roles, routes, `EDITOR_*`) and the data-handling note if its text mentions who can see reports (`apps/web/src/app/meta.ts` or the note's source)
- [ ] T087a Usability check (SC-001, SC-002, SC-006): prepare a 10-minute library lesson with 5 bad sentences (silence, too long, wrong word, extra word, empty); run a timed session with 2–5 real moderators on a dev stack, no help given; record per person the time for one split/trim, the total time for the lesson and first-try success, plus the main problems, in `specs/005-moderator-lesson-editor/usability.md`; fix the worst problems before release
- [ ] T088 Run `specs/005-moderator-lesson-editor/quickstart.md` §1–§7 on a dev stack and fix any gap
- [ ] T089 Full regression: `npm run lint && npm run typecheck && npm test`, `cd apps/worker && uv run pytest`, `npx playwright test` in `apps/web`

---

## Dependencies & Execution Order

- **External**: the fast change `fast/20261219-113633-learner-name` (`users.display_name`) must be merged into `main` before T026, T043 and US4 (T072–T078).
- **Phase 1 → Phase 2 → stories.** T005–T006 block everything that touches the database; T008–T017 block T044 and T052.
- **T070 and T083a** remove the admin meta endpoint and its form: ship them together with US5 (T081 admin info route, T083 admin editor route), or the admin loses the single-lesson meta edit in between.
- **US1 (Phase 3)** depends on Phase 2. **US2 (Phase 4)** depends on US1 (guard, viewer). **US6 (Phase 5)** depends on US2 (writer and `timeline_versions` snapshots). **US3, US4** depend on US1 and the editor page shell (T053–T054). **US5** depends on US2 (writer), US3 (`saveInfo`) and US4 (`ReportsService`) for its admin routes; its restore uses US6 rules.
- Inside each story: tests → api → worker → web → e2e.

```text
Setup → Foundational → US1 → US2 → US6 ─┬→ US3 ─┐
                                         └→ US4 ─┴→ US5 → Polish
```

## Parallel Examples

- Phase 2: T008–T012 together (five test files), then T014–T017 together after T013; T022, T023, T025, T026 in parallel.
- US1: T028, T029, T030 together; T033, T035, T036 together after T031–T032.
- US2: T037–T041 together; T049 with T042–T048; T051 and T053 together.
- US3 and US4 can be built by two people at the same time after US6.

## Implementation Strategy

1. **MVP** = Phase 1, 2, US1, US2, US6 — moderators can fix timelines safely. Release to the
   private library group (library stays off for everyone else).
2. Then US3 (info) and US4 (reports) in either order; then US5 (admin editor, history, restore).
3. Stop at each checkpoint and run that story's independent test; a production migration needs
   human approval (quickstart §1).
