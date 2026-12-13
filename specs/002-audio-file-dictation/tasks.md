---
description: "Task list for Audio File Dictation Lessons"
---

# Tasks: Audio File Dictation Lessons

**Input**: Design documents from `specs/002-audio-file-dictation/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md

**Tests**: Included. Constitution Principle IV requires tests written first that fail first. The
plan lists the test-first areas: fingerprint/scan, lookup/PUT idempotency, the audio adapter, and
SC-005.

**Organization**: tasks are grouped by user story (spec.md US1–US5), so each story can be built
and tested on its own.

**Updated 2026-12-13 for spec 004 (master library)**: the folder import writes to the library
through a `serves_library` device, learners upload one audio file (US5, new), object keys are
opaque, and limits come from spec 004 configuration (`specs/004-master-library/research.md` R14).
Cross-spec order: 004 Phase 1 and this Phase 1 → this Phase 2 → 004 Phase 2 (library account,
`readableVideoWhere`, config) → stories of both lists (see 004 `tasks.md` "Cross-spec order").

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency on unfinished tasks)
- **[Story]**: the user story the task belongs to (US1–US5)

## Path Conventions

Monorepo (spec 001 plan): `apps/api/`, `apps/web/`, `apps/worker/`, `packages/contracts/`.
api tests: `apps/api/test/{unit,integration,contract}/`; web tests sit next to the source
(`*.test.ts[x]`) and e2e in `apps/web/tests/e2e/`; worker tests in `apps/worker/tests/`.

Existing symbols that change (callers listed so they are not left broken):
- `VideoDto` / `toVideoDto` (`apps/api/src/videos/videos.service.ts`) ← `videos.controller.ts`,
  `lessons/lessons.service.ts`
- `IngestService.storeResult` (`apps/api/src/ingest/ingest.service.ts`) ← `IngestService.result`
- `Runner._build_result` (`apps/worker/src/worker/runner.py`) ← `Runner._process`
- `usePlayer` (`apps/web/src/player/usePlayer.ts`) ← `features/lesson/LessonPage.tsx`

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: confirm the research "Verify" items and add the dependencies.

- [X] T001 Spike: in `apps/worker/spikes/audio_store/` write a short script (S3 keys from environment variables, never committed) and a Node script `apps/api/scripts/spike-audio-store.ts`. Together they (a) create a presigned PUT with `@aws-sdk/s3-request-presigner`, upload a file with `httpx`, (b) create a presigned GET and fetch it with a `Range` header, and (c) check that both fail after expiry, against the Supabase S3 endpoint. Record the SDK version, the results and the fallback decision in `specs/002-audio-file-dictation/research.md` R3 (research R3 Verify)
- [X] T002 [P] Spike: convert 3 sample files (CBR MP3, VBR MP3, WAV) with `ffmpeg -c:a aac -b:a 64k -ac 1 -movflags +faststart`. Play 10 sentence ranges of each in desktop Chrome, Safari and Firefox with an `<audio>` element, and measure the stop and start error. Record the results in `specs/002-audio-file-dictation/research.md` R4 (research R4, SC-007)
- [X] T003 [P] Spike: check on supabase.com whether free-project pausing blocks Storage S3 access, and record it in `specs/002-audio-file-dictation/research.md` R9
- [X] T004 Add `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner` (the version confirmed in T001) to `apps/api/package.json` and update `package-lock.json`. Done with `^3.1189.0`; re-check when T001 runs

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: data model, contracts, storage interface, and shared pipeline code. No user-visible
change; all existing tests must stay green.

**⚠️ CRITICAL**: no user story work can start until this phase is complete.

### Tests first (must fail)

- [X] T005 [P] Unit test for the audio config: missing env vars → `configured=false`; valid env → typed config; secret not present in `toString`/log output. File: `apps/api/test/unit/audio-config.spec.ts`
- [X] T006 [P] Integration test for the migration: an existing YouTube row reads `source='youtube'`; inserting an audio row without `audio_sha256` fails on the check constraint; two audio rows with the same `(user_id, audio_sha256)` fail; two audio rows (null `youtube_id`) for one user succeed. File: `apps/api/test/integration/videos-source.spec.ts`
- [X] T007 [P] Worker test: `build_lesson()` gives the same `TranscribeResult` as the current `Runner._build_result` for the fake steps used in `apps/worker/tests/test_run_once.py`. File: `apps/worker/tests/test_lesson.py`

### Implementation

- [X] T008 Add the enum `LessonSource { youtube audio }` (`@@map("lesson_source")`) and the `Video` fields `source`, nullable `youtubeId`, `audioSha256` (`@db.Char(64)`), `audioKey`, `audioBytes` (`BigInt`), `sourceName`, plus `@@unique([userId, audioSha256])`, in `apps/api/prisma/schema.prisma` (data-model.md §1)
- [X] T009 Create the migration `apps/api/prisma/migrations/<timestamp>_audio_lessons/migration.sql`. It adds the enum and columns with default `youtube`, drops NOT NULL on `youtube_id`, and adds the unique index and the CHECK constraint from data-model.md §1 (raw SQL for the CHECK). Run `npm run prisma:migrate -w apps/api` locally
- [X] T010 Update `VideoDto` / `toVideoDto` (add `source`, make `youtubeId: string | null`) in `apps/api/src/videos/videos.service.ts`. Update callers `apps/api/src/videos/videos.controller.ts` and `apps/api/src/lessons/lessons.service.ts` (type only). In `IngestService.next` (`apps/api/src/ingest/ingest.service.ts`), assert that a claimed job's video has a non-null `youtubeId`
- [X] T011 [P] Update `packages/contracts/openapi.yaml`: `Video.source`, nullable `youtubeId`, `GET /videos/{id}/audio`, `DELETE /videos/{id}` (contracts/public-api-delta.md). Regenerate `packages/contracts/src/generated/public-api.ts`
- [X] T012 [P] Add `AudioLookupRequest`, `AudioLookupResponse`, `AudioUploadUrlRequest`, `AudioUploadUrlResponse` and `AudioLessonIn` to `packages/contracts/schemas/ingest.schema.json` (contracts/ingest-audio-api.md). Regenerate `packages/contracts/src/generated/ingest.ts` and the worker models with `apps/worker/scripts/gen_models.py` → `apps/worker/src/worker/models/ingest.py`
- [X] T013 [P] Add the server defaults `audio.maxBytes=52428800` (stored playback file check; 50 MB is the store's file size limit, 004 research R10), `audio.urlTtlS=1800`, `audio.uploadUrlTtlS=900` to `apps/api/src/common/config/config.ts` (data-model.md §4). No `audio.maxDurationS`: lengths come from `LIBRARY_MAX_DURATION_MIN` / `LEARNER_AUDIO_MAX_DURATION_MIN` (004 research R15, added by 004 T011)
- [X] T014 Create `apps/api/src/audio/audio.config.ts`. It reads `AUDIO_STORE_ENDPOINT`, `AUDIO_STORE_REGION`, `AUDIO_STORE_BUCKET`, `AUDIO_STORE_ACCESS_KEY_ID`, `AUDIO_STORE_SECRET_ACCESS_KEY` and `AUDIO_STORE_FORCE_PATH_STYLE`; when a value is missing it gives `configured=false`; it never logs the secret (makes T005 pass)
- [X] T015 Create the interface `AudioStore` (`presignPut(key, contentType, sizeBytes, ttlS)`, `presignGet(key, ttlS)`, `head(key) → {bytes, contentType} | null`, `delete(key)`, `uploadStream(key, stream, contentType) → {bytes}`, `copy(fromKey, toKey)`) and the error types `AudioStoreUnavailable`, `AudioStoreFull`, in `apps/api/src/audio/audio-store.ts`. Also create the helpers `newAudioKey()` → `audio/{uuid}.m4a` and `uploadKey(userId)` → `uploads/{userId}/{uuid}` (opaque keys, 004 research R10)
- [X] T016 Implement `S3AudioStore` with AWS SDK v3 in `apps/api/src/audio/s3-audio-store.ts` (fallback to Supabase signed-URL REST only if T001 says so); `uploadStream` uses `@aws-sdk/lib-storage` `Upload` and `copy` uses `CopyObjectCommand` (004 T001 confirms both on Supabase). Map network errors to `AudioStoreUnavailable` and quota errors to `AudioStoreFull`. The fake store (T017) supports all six methods
- [X] T017 Create `apps/api/src/audio/audio.module.ts` (provides `AUDIO_STORE`; when not configured, a stub that throws `ProblemException(503, 'audio_store_not_configured')`) and register it in `apps/api/src/app.module.ts`. Create a test fake `apps/api/test/integration/fake-audio-store.ts` (in-memory objects, settable failures)
- [X] T018 Extract the body of `IngestService.storeResult` (words upsert, segment update by `idx`, vocabulary replace, keep `edited_text`) into an exported `storeLessonData(tx, userId, videoId, result)` in `apps/api/src/ingest/store-lesson-data.ts`. `storeResult` calls it; `apps/api/test/integration/ingest.spec.ts` and `ingest-vocab.spec.ts` stay green
- [X] T019 Move everything after `downloader.download()` in `Runner._build_result` into `build_lesson(audio_path, duration_s, title, seg_settings, asr_settings, steps, config, log_prefix) -> TranscribeResult` in `apps/worker/src/worker/lesson.py`. `Runner._build_result` calls it (makes T007 pass; `apps/worker/tests/test_run_once.py` stays green)

**Checkpoint**: the migration is applied, contracts are generated, the storage interface and fake exist, the shared lesson code is extracted, and every existing test passes.

---

## Phase 3: User Story 1 — Import a folder of audio files with one command (Priority: P1) 🎯 MVP

**Goal**: `worker import-audio <folder>` turns every new supported audio file into a ready **library** lesson and prints a summary. Needs 004 Phase 2 (library account) and 004 T024–T026 (`serves_library` device, library writes).

**Independent Test**: a folder with 3 short English audio files and 1 `.txt` → 3 ready lessons, `.txt` skipped, correct counts; a second run skips all 3 (spec US1).

### Tests for User Story 1 (write first, must fail) ⚠️

- [X] T020 [P] [US1] Contract test: the new ingest schemas accept the examples in contracts/ingest-audio-api.md and reject unknown fields, a bad `sha256`, and more than 1000 items. File: `apps/api/test/contract/ingest-audio.contract.spec.ts`
- [X] T021 [P] [US1] Integration test for `POST /api/ingest/audio-lessons/lookup`: a `serves_library` device gets the **library's** imported fingerprints plus `config.segmentation/asr/audio` and `limits.maxDurationS` (`LIBRARY_MAX_DURATION_MIN`); a learner's own lesson with the same hash is not listed; a device without `serves_library` → 403 `not_library_device`; a revoked device → 401; store not configured → 503. File: `apps/api/test/integration/ingest-audio.spec.ts`
- [X] T022 [P] [US1] Integration test for `POST /api/ingest/audio-lessons/upload-url`: it returns a URL from the fake store for an opaque key `audio/{uuid}.m4a`; `sizeBytes > maxBytes` → 422 `audio_too_large`; wrong content type → 422; already imported → 409 with `videoId`. File: `apps/api/test/integration/ingest-audio.spec.ts`
- [X] T023 [P] [US1] Integration test for `PUT /api/ingest/audio-lessons/{sha256}`: object missing → 422 `audio_not_uploaded`; object too large → 422 and the object is deleted; valid → 201, row owned by the library account with `origin=folder_import`, `source=audio`, `status=ready`, title, no quota use, segments/words/vocab stored, a bad vocab item dropped; a repeat PUT → 200 `created:false` and nothing changed (an `edited_text` and an attempt survive); two parallel PUTs → one row; `durationS > LIBRARY_MAX_DURATION_MIN` → 422 `audio_too_long`; store down → 502. File: `apps/api/test/integration/ingest-audio.spec.ts`
- [ ] T024 [P] [US1] Worker test `scan_folder`: keeps top-level files with configured extensions (case-insensitive), skips sub-folders, reports other files as `not a supported audio file`, sorts by name; missing, unreadable or empty folder → `FolderError`. File: `apps/worker/tests/test_importer.py`
- [ ] T025 [P] [US1] Worker test `fingerprint`: streamed SHA-256 equals `hashlib.sha256(bytes)`; file modification time and content unchanged afterwards. File: `apps/worker/tests/test_importer.py`
- [ ] T026 [P] [US1] Worker test for `pipeline/convert.py` with a fake command runner: `probe_duration` parses ffprobe JSON; `to_asr_wav` and `to_playback_m4a` build the expected argument lists (no shell; `-c:a aac -b:a {kbps}k -ac {channels} -movflags +faststart`); the output is in the work folder; a non-zero exit → `PipelineError` with a short reason. File: `apps/worker/tests/test_convert.py`
- [ ] T027 [P] [US1] Worker test for the api client audio calls with `respx`: `audio_lookup`, `audio_upload_url`, `upload_file` (PUT with the given headers; 413/507 or a quota error body → `StorageFull`; network error → `StorageUnavailable`; the URL never appears in log records), `put_audio_lesson` (201/200 handled). File: `apps/worker/tests/test_api_client.py`
- [ ] T028 [P] [US1] Worker test for the `Importer` run with fakes (api, steps, converter): already imported → skipped; too long → skipped with max minutes; `no speech found` → failed, and the run continues; storage full → failed `storage full`, and the run continues; api or storage unreachable mid-run (`StorageUnavailable`) → stop with exit 4, the rest listed as `not processed`; two files with the same content in one run → the second is skipped `already imported` (upload-url answers 409); the work folder is deleted after every file; the daily counter `state.json` is not touched; a held run lock → exit 5; `403 not_library_device` on lookup → stop before the first file with the contract message (004 `contracts/setup-cli.md`). File: `apps/worker/tests/test_importer.py`
- [ ] T029 [P] [US1] Worker test for language detection: `detect_language` returns the ASR language; a non-`en` result → `PipelineError("not English", retryable=False)`; the check is skipped when `audioLanguageCheck=false`. File: `apps/worker/tests/test_transcribe_language.py`
- [ ] T030 [P] [US1] Worker CLI test: `worker import-audio <folder>` and `--dry-run` parse; the exit codes 0/1/2/3/4/5 follow contracts/import-audio-cli.md; the summary lines match the contract format; `--dry-run` makes no `upload_url`/`put` call. File: `apps/worker/tests/test_cli.py`

### Implementation for User Story 1

- [X] T031 [US1] Implement `AudioIngestService` (`lookup`, `uploadUrl`, `putLesson`) following contracts/ingest-audio-api.md and 004 `contracts/ingest-api-delta.md` (library account as owner, `serves_library` required, `origin=folder_import`, optional `levelEstimate` accepted once 004 US7 is built): `HeadObject` check, delete an oversize object, a transaction that creates the `videos` row and calls `storeLessonData`, handle P2002 as `created:false`, and title/sourceName rules from data-model.md §5. File: `apps/api/src/ingest/audio-ingest.service.ts`
- [X] T032 [US1] Add `AudioIngestController` under `/api/ingest/audio-lessons` with the existing `IngestDeviceGuard`, `IngestRateLimitGuard` and contract header check; validate bodies with `validateBody` and the new schemas; register it in `apps/api/src/ingest/ingest.module.ts`. File: `apps/api/src/ingest/audio-ingest.controller.ts` (makes T020–T023 pass)
- [ ] T033 [P] [US1] Add worker settings `audioExtensions`, `audioBitrateKbps` (64), `audioChannels` (1), `audioLanguageCheck` (true) and `ffprobePath` with validation. File: `apps/worker/src/worker/config.py`
- [ ] T034 [P] [US1] Implement `probe_duration`, `to_asr_wav` and `to_playback_m4a` as subprocess calls without a shell (same pattern as `YtDlpDownloader`). File: `apps/worker/src/worker/pipeline/convert.py` (makes T026 pass)
- [ ] T035 [P] [US1] Implement `detect_language(audio_path)` on `MlxWhisperTranscriber` (first 30 s, no forced language). File: `apps/worker/src/worker/pipeline/transcribe.py` (makes T029 pass)
- [ ] T036 [P] [US1] Add `audio_lookup`, `audio_upload_url`, `upload_file` (streamed PUT with `httpx`; the URL is never logged) and `put_audio_lesson`, plus the error types `StorageFull` and `StorageUnavailable`. File: `apps/worker/src/worker/api_client.py` (makes T027 pass)
- [ ] T037 [US1] Implement `scan_folder`, `fingerprint`, `ImportSummary` and `Importer.run()` (run lock via `hold_run_lock`; lookup; per-file loop: skip a fingerprint already seen in this run or answered 409 by upload-url as `already imported`; probe → too long → language check → `to_asr_wav` → `build_lesson` with the lookup config → `to_playback_m4a` → `audio_upload_url` → `upload_file` → `put_audio_lesson`; work folder deleted in `finally`; summary; exit code). File: `apps/worker/src/worker/importer.py` (makes T024, T025, T028 pass)
- [ ] T038 [US1] Add the `import-audio <folder> [--dry-run]` sub-command: reuse `load_settings`, `load_worker_config`, `missing_required`, `setup_logging`, `build_steps` and `KeychainTokenStore`; print progress and the summary; return the exit code. File: `apps/worker/src/worker/cli.py` (makes T030 pass)

**Checkpoint**: running the command on a real folder creates ready audio lessons (visible through `GET /api/videos` with `source: audio`), and a second run creates none.

---

## Phase 4: User Story 2 — Practise dictation on an audio lesson (Priority: P1)

**Goal**: an audio lesson plays sentence by sentence from the stored audio, with a placeholder in the place of the video and the same controls, hints and resume as a video lesson.

**Independent Test**: open an imported audio lesson, complete 3 sentences (correct, skipped, corrected), and reopen in another browser at the right sentence (spec US2).

### Tests for User Story 2 (write first, must fail) ⚠️

- [X] T039 [P] [US2] Integration test for `GET /api/videos/{id}/audio`: the owner gets `{url, expiresAt}` from the fake store with `audio.urlTtlS` and `Cache-Control: no-store`; a learner with library access gets the URL of a library audio lesson; another user (or a learner without access) → 404; a YouTube lesson → 409 `not_audio`; store down → 502; not configured → 503. File: `apps/api/test/integration/videos-audio.spec.ts`
- [X] T040 [P] [US2] Unit test for `createAudioPlayer` with a fake `HTMLAudioElement`: `seekTo` sets `currentTime`, `playVideo`/`pauseVideo` call `play`/`pause`, `setPlaybackRate` sets `playbackRate`, `getAvailablePlaybackRates` → `[0.5, 0.75, 1]`, `destroy` removes the element and its source; an `error` event calls `onError`. File: `apps/web/src/player/audio.test.ts`
- [X] T041 [P] [US2] Test that `createPlayerController` on top of the audio adapter keeps the padding, stop-at-end, range clamp and rate behaviour of the existing `player-controller.test.ts` cases (SC-005). File: `apps/web/src/player/player-controller.audio.test.ts`
- [X] T042 [P] [US2] Hook test for `usePlayer`: for `{kind:'youtube', youtubeId}` it uses the YouTube factory; for `{kind:'audio', videoId}` it fetches `/videos/{id}/audio` and uses the audio factory; on a media error it fetches a new URL once, restores `currentTime`, and goes to `error` after a second failure. File: `apps/web/src/player/usePlayer.test.tsx`
- [X] T043 [P] [US2] Component test for `LessonPage` with an audio lesson: the placeholder image and the title are shown, no YouTube script is loaded, "hide video" hides the placeholder, the error message has audio wording, and the caption cover is not shown. File: `apps/web/src/features/lesson/LessonPage.test.tsx`
- [X] T044 [P] [US2] e2e test: seed an audio lesson (fixture M4A served by a test route that stands in for the store), then run the main dictation, hint-ladder and lesson-control scenarios on it (play stops at sentence end, range replay, speed, shortcuts, resume). File: `apps/web/tests/e2e/audio-lesson.spec.ts` (fixture helper in `apps/web/tests/e2e/support.ts`)

### Implementation for User Story 2

- [X] T045 [US2] Add `audioUrl(userId, videoId)` to `VideosService` and `GET :id/audio` to `VideosController` (lookup through `readableVideoWhere` from 004 T013, 404/409 mapping, `Cache-Control: no-store`). Files: `apps/api/src/videos/videos.service.ts`, `apps/api/src/videos/videos.controller.ts`, and `AudioModule` import in `apps/api/src/videos/videos.module.ts` (makes T039 pass)
- [X] T046 [P] [US2] Add `getAudioUrl(videoId)` to the typed client. File: `apps/web/src/api/client.ts` (and `apps/web/src/api/types.ts` from the regenerated contracts)
- [X] T047 [P] [US2] Implement `createAudioPlayer(host, url, {onError})` → `AudioPlayer extends PlayerLike` with a hidden `<audio preload="auto">` and `destroy()`. File: `apps/web/src/player/audio.ts` (makes T040, T041 pass)
- [X] T048 [US2] Change `usePlayer(source, config)` so that `source` is `{kind:'youtube', youtubeId} | {kind:'audio', videoId}`, pick the adapter, and refresh the URL once on a media error. File: `apps/web/src/player/usePlayer.ts` (makes T042 pass)
- [X] T049 [US2] Add `source` and a nullable `youtubeId` to the lesson model and its tests; for audio, the title fallback is `'Bài học'`. Files: `apps/web/src/features/lesson/lessonModel.ts`, `apps/web/src/features/lesson/lessonModel.test.ts`
- [X] T050 [P] [US2] Add the placeholder image (generic headphones or waveform, neutral colours, 16:9). File: `apps/web/public/audio-placeholder.svg`
- [X] T051 [US2] In the lesson page, call `usePlayer` with the lesson source; for audio, render the placeholder with the title in `playerWrap` (hidden by "hide video"), skip the caption cover, and use audio wording for the loading and error messages. Files: `apps/web/src/features/lesson/LessonPage.tsx` and its CSS module (makes T043 and T044 pass)

**Checkpoint**: US1 + US2 give a full flow: import a folder, then practise any audio lesson on desktop.

---

## Phase 5: User Story 3 — See audio lessons in the lesson list (Priority: P2)

**Goal**: audio lessons appear in the same list with the placeholder, title, duration, status and an "Audio" badge, and a learner's own lessons can be deleted (cancel of waiting lessons is 004 US2).

**Independent Test**: with 1 YouTube and 2 audio lessons, the list shows all 3, and the audio ones are marked; deleting one removes its stored audio, and a new import of that file creates a new lesson.

### Tests for User Story 3 (write first, must fail) ⚠️

- [ ] T052 [P] [US3] Integration test for the audio part of `DELETE /api/videos/{id}` (the route is created by 004 T043) on a learner's own `ready`/`failed` lesson: an audio lesson → 204, the object is deleted in the fake store, the row and cascades (segments, attempts, progress, notebook links) are gone, and a new upload of the same content is allowed; a YouTube lesson → 204 (004 contract); another user's or a library lesson → 404; the quota is not given back; store delete fails → 502 and the row is kept. File: `apps/api/test/integration/videos-delete.spec.ts`
- [ ] T053 [P] [US3] Component test for `VideoListPage`: an audio row shows the placeholder thumbnail, the "Audio" badge, title, duration and status; the delete action asks for confirmation and calls the api on own lessons; library rows have no delete action. File: `apps/web/src/features/videos/VideoListPage.test.tsx`

### Implementation for User Story 3

- [ ] T054 [US3] Fill the `deleteAudioObject` hook of `VideosService.delete` (created by 004 T043): for audio lessons `store.delete(audioKey)` before the row is deleted; map `AudioStoreUnavailable` to 502 and keep the row. File: `apps/api/src/videos/videos.service.ts` Files: `apps/api/src/videos/videos.service.ts`, `apps/api/src/videos/videos.controller.ts` (makes T052 pass)
- [ ] T055 [P] [US3] Add `deleteVideo(id)` to the typed client. File: `apps/web/src/api/client.ts`
- [ ] T056 [US3] In the video list, show the placeholder thumbnail and the "Audio" badge for `source='audio'`; `videoTitle` falls back to `'Bài học'` when `youtubeId` is null; add a delete action with confirmation that invalidates the list query. Files: `apps/web/src/features/videos/VideoListPage.tsx` and its CSS module (makes T053 pass)

**Checkpoint**: the learner can find and remove audio lessons in the web app.

---

## Phase 6: User Story 4 — Learning features work on audio lessons (Priority: P3)

**Goal**: notebook, flashcards, statistics, streak and reports include audio lessons the same way as video lessons. No production code change is expected (research R10); these tests prove it.

**Independent Test**: complete one audio lesson, save a word, and check the notebook source link, the stats and the streak.

- [ ] T057 [P] [US4] Integration test: a notebook entry from an audio sentence returns the source `videoId` and `segmentIdx`, and the lesson endpoint for that video works. File: `apps/api/test/integration/notebook.spec.ts`
- [ ] T058 [P] [US4] Integration test: finishing attempts on an audio lesson counts in the practice data used by stats and daily activity, the same as a YouTube lesson. File: `apps/api/test/integration/practice.spec.ts`
- [ ] T059 [P] [US4] Unit test: the report input built for an audio lesson contains no `audio_*`, `sourceName`, URL or transcript field (US4 scenario 3). Place it next to the report input builder in `apps/api/test/unit/` when spec 001 US6 is built; until then, record it as a pending test in `apps/api/test/unit/report-input-audio.spec.ts` with `it.todo`
- [ ] T060 [US4] If T057–T058 find a YouTube-only assumption (for example a `youtubeId` used to build a link), fix it in the module the test names. Files: as found, under `apps/api/src/` or `apps/web/src/`

---

## Phase 7: User Story 5 — Learner uploads one audio file (Priority: P2)

**Goal**: a learner uploads one audio file from the web page; it is checked, queued, prepared by the worker and becomes their own lesson. Needs 004 Phase 2 and 004 US2 (quota service T040, stage/fail codes T042).

**Independent Test**: as a learner with the default quota, upload one 5-minute MP3 → progress, queue position, ready lesson only this learner sees; a second upload the same day → quota message (spec US5).

### Tests for User Story 5 (write first, must fail) ⚠️

- [ ] T061 [P] [US5] Unit test for `detectAudioFormat(firstBytes)`: MP3 (ID3 and frame sync), M4A/MP4 (`ftyp`), WAV (`RIFF…WAVE`), AAC (ADTS), OGG (`OggS`), FLAC (`fLaC`) → format; PDF, EXE, empty → null. File: `apps/api/test/unit/magic-bytes.spec.ts`
- [ ] T062 [P] [US5] Integration test for `POST /api/videos/audio` with the fake store: quota used → 409 `quota_reached` before the body is read; `Content-Length` over `LEARNER_AUDIO_MAX_MB` → 413 `file_too_large`; a renamed PDF → 422 `not_audio` and no object; two file parts → 422 `one_file_only`; same content as an own lesson → 409 `duplicate_audio` with `videoId` and the new object deleted; the client aborts mid-stream → no object, no row, no quota use (SC-009); store full → 503 `upload_unavailable`; valid MP3 → 201 `Video` `status=queued`, `source=audio`, one `transcribe_audio` job, one quota use, `upload_key` set. File: `apps/api/test/integration/videos-upload.spec.ts`
- [ ] T063 [P] [US5] Integration test for the `transcribe_audio` job: the envelope payload has `audioUrl`, `sha256`, `title`, `limits.maxDurationS` (`LEARNER_AUDIO_MAX_DURATION_MIN`) and no account data; `POST /ingest/jobs/{id}/audio-upload-url` gives a presigned PUT for `audio/{uuid}.m4a` only to the holding device; result → playback object checked with `head`, original upload deleted, `upload_key` NULL, `status=ready`; `fail` with `too_long` / `not_audio` / `no_speech` → `failed`, original deleted, quota use released. File: `apps/api/test/integration/ingest-transcribe-audio.spec.ts`
- [ ] T064 [P] [US5] Worker test for the `transcribe_audio` job with fakes: downloads from `audioUrl` (the URL never appears in log records); `probe_duration` over the limit → `fail` code `too_long` and no transcription; ffprobe error → `not_audio`; otherwise `build_lesson` → `to_playback_m4a` → `audio-upload-url` → `upload_file` → `post_result` with `audioKey` and `durationS`; stage calls in order; the work folder is deleted on every path. File: `apps/worker/tests/test_run_audio_job.py`
- [ ] T065 [P] [US5] Component test for the add page "Audio file" tab: the file input accepts one file; a file over the size limit or of a wrong type is refused before upload with the `ui-text.md` message; upload progress is shown; 409 `quota_reached` / `duplicate_audio` and 503 show their messages; success goes to the list. File: `apps/web/src/features/videos/AddVideoPage.test.tsx`

### Implementation for User Story 5

- [ ] T066 [P] [US5] Implement `detectAudioFormat(buf)` in `apps/api/src/videos/magic-bytes.ts` (makes T061 pass)
- [ ] T067 [US5] Implement `AudioUploadController` `POST /api/videos/audio`: check quota and `Content-Length` before reading; parse the stream with `busboy` (one file part, no memory buffering), check the first bytes, hash with SHA-256 while streaming to `AudioStore.uploadStream(uploadKey(userId))`; on any failure delete the object; then in one transaction (quota use + duplicate check + `videos` row `source=audio`, `status=queued`, `upload_key` + `transcribe_audio` job). Files: `apps/api/src/videos/audio-upload.controller.ts`, `apps/api/src/videos/videos.service.ts`, `apps/api/src/videos/videos.module.ts` (makes T062 pass)
- [ ] T068 [US5] Ingest support for `transcribe_audio`: envelope payload (presigned GET of `upload_key`, 1 h), `POST /ingest/jobs/{id}/audio-upload-url`, result handling (`head` check, store `audio_key`/`duration_s`, delete the original), and original deletion on final fail. Files: `apps/api/src/ingest/ingest.service.ts`, `apps/api/src/ingest/ingest.controller.ts` (makes T063 pass)
- [ ] T069 [US5] Worker: add `transcribe_audio` to `JOB_TYPES`; in `Runner._process` download `audioUrl` to the work folder, `probe_duration` + limit check, `to_asr_wav`, `build_lesson`, `to_playback_m4a`, upload through `audio_upload_url` + `upload_file`, `post_result` with audio fields; api client `audio_job_upload_url(job_id)`. Files: `apps/worker/src/worker/runner.py`, `apps/worker/src/worker/api_client.py` (makes T064 pass)
- [ ] T070 [US5] Web: "YouTube link" / "Audio file" tabs on the add page; one-file input with size/type pre-check from `GET /me/limits`; upload with `XMLHttpRequest` to show progress; error messages from `specs/004-master-library/contracts/ui-text.md`; `uploadAudio(file, onProgress)` in the typed client. Files: `apps/web/src/features/videos/AddVideoPage.tsx`, `apps/web/src/api/client.ts` (makes T065 pass)

**Checkpoint**: a learner can upload one file and practise it; refused or broken uploads leave nothing behind.

---

## Phase 8: Polish & Cross-Cutting Concerns

- [ ] T071 [P] Document the `AUDIO_STORE_*` variables (placeholders only) in `infra/compose/docker-compose.dev.yml` comments and in `apps/api/README.md` (create it if missing); never add real values
- [ ] T072 [P] Document `import-audio`, the new settings and exit codes in `apps/worker/README.md`
- [ ] T073 [P] Run `uv run ruff check` and `uv run pytest` in `apps/worker`, and `npm run lint` and `npm test` in the workspaces; fix any findings in the files of this feature
- [ ] T074 Security check of the diff: no S3 key, presigned URL or token in code, logs or tests; the bucket name comes only from env; `GET /videos/{id}/audio` and `DELETE` are user-scoped (`apps/api/src/videos/`, `apps/worker/src/worker/`)
- [ ] T075 Run every scenario in `specs/002-audio-file-dictation/quickstart.md` §5 on a real Supabase bucket and record the results (pass/fail with notes) in `specs/002-audio-file-dictation/quickstart.md`
- [ ] T076 Update the PRD (`PRD – YouTube Dictation App.md`) with a short "Audio file lessons" note pointing to spec 002 (owner to review)

---

## Dependencies & Execution Order

### Phase dependencies

- **Setup (Phase 1)**: T001 decides the adapter in T016 and the version in T004. T002 and T003 can run in parallel with T001.
- **Foundational (Phase 2)**: depends on T004. It blocks all user stories.
- **US1 (Phase 3)**: depends on Phase 2.
- **US2 (Phase 4)**: depends on Phase 2. It needs at least one audio lesson to test by hand: use US1, or seed one in tests (T044 seeds its own fixture), so US2 can be built in parallel with US1.
- **US3 (Phase 5)**: depends on Phase 2 and on 004 T043 (the `DELETE` route); independent of US2.
- **US4 (Phase 6)**: depends on Phase 2; its tests create audio rows directly.
- **US5 (Phase 7)**: depends on Phase 2, 004 Phase 2 and 004 US2 (quota, stages, fail codes).
- **Polish (Phase 8)**: after the stories you ship.

### Within each story

Tests first, and they must fail → api service → controller → worker modules → CLI or UI.
Within US1, T037 depends on T033–T036; T038 depends on T037.
Within US2, T048 depends on T046–T047; T051 depends on T048–T050.

### Parallel opportunities

- Phase 1: T002, T003 with T001.
- Phase 2: T005–T007 together; T011, T012, T013 together after T008–T010.
- US1: all tests T020–T030 together; T033–T036 together.
- US2: tests T039–T044 together; T046, T047, T050 together.
- US1 (worker) and US2 (web) can be built by different people at the same time after Phase 2.

### Parallel example: User Story 1

```text
# Tests at once:
T021–T023 apps/api/test/integration/ingest-audio.spec.ts   (one file: write in sequence)
T024, T025, T028 apps/worker/tests/test_importer.py         (one file: write in sequence)
T026 apps/worker/tests/test_convert.py
T027 apps/worker/tests/test_api_client.py
T029 apps/worker/tests/test_transcribe_language.py
T030 apps/worker/tests/test_cli.py

# Then worker building blocks at once:
T033 config.py   T034 pipeline/convert.py   T035 pipeline/transcribe.py   T036 api_client.py
```

### Parallel example: User Story 2

```text
T039 apps/api/test/integration/videos-audio.spec.ts
T040 apps/web/src/player/audio.test.ts
T041 apps/web/src/player/player-controller.audio.test.ts
T042 apps/web/src/player/usePlayer.test.tsx
T043 apps/web/src/features/lesson/LessonPage.test.tsx
```

---

## Implementation Strategy

### MVP first (US1 + US2)

US1 alone creates lessons, but they can only be checked through the API. The first useful
release is **Phase 1 → Phase 2 → US1 → US2**: import a folder, then practise.

1. Do the spikes (T001–T003). Stop if presigned PUT fails, and decide the fallback adapter before T016.
2. Phase 2, with every existing test still green.
3. US1: import a real folder of 3–5 files and check the summary and the re-run.
4. US2: practise one audio lesson in Chrome, Safari and Firefox.
5. Deploy (production migration and VPS env vars need human approval).

### Incremental delivery

- Release 1: US1 + US2 (MVP).
- Release 2: US3 (list badge and delete).
- Release 3: US4 tests + US5 (learner upload) + polish.

---

## Notes

- [P] = different files, no dependency on unfinished tasks.
- Commit after each task or logical group. Do not add any Claude attribution line to commit messages.
- Never commit `.env` files, S3 keys or presigned URLs, even in test fixtures.
