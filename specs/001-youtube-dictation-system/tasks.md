---
description: "Task list for 001-youtube-dictation-system (Phase A)"
---

# Tasks: YouTube Dictation System (Phase A)

**Input**: Design documents from `specs/001-youtube-dictation-system/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md
**Constitution**: v2.0.0

**Tests**: REQUIRED. Constitution Principle IV (Test-First) is non-negotiable for learning logic:
every test task below MUST be written first and MUST fail before its implementation task starts.
Contract and integration tests are included for the api and worker boundaries.

**Organization**: tasks are grouped by user story (spec.md priorities) so each story can be built,
tested and demonstrated on its own.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: US1–US7 from spec.md
- Paths follow plan.md: `apps/api`, `apps/web`, `apps/worker`, `packages/grading`,
  `packages/contracts`, `packages/tsconfig`, `infra/`

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: monorepo skeleton, tooling and CI (research R1, R2)

- [X] T001 Create the repo layout from plan.md (`apps/api`, `apps/web`, `apps/worker`, `packages/grading`, `packages/contracts`, `packages/tsconfig`, `infra/compose`, `infra/launchd`) and a root `.gitignore` that ignores `.env*`, `node_modules`, `dist`, `.venv`, audio files (`*.wav`, `*.m4a`)
- [X] T002 Create root `package.json` with `"workspaces": ["apps/api", "apps/web", "packages/*"]`, Node LTS `engines`, and root scripts `lint`, `test`, `build` that run across workspaces
- [X] T003 [P] Create shared TS and lint config in `packages/tsconfig/` (`tsconfig.base.json`, `eslint.config.js` with `import/no-extraneous-dependencies` as an error, Prettier config)
- [X] T004 [P] Scaffold `packages/grading` (`package.json` name `@dictation/grading`, Vitest, `src/index.ts`, `test/`), no runtime framework dependencies
- [X] T005 [P] Scaffold `packages/contracts` (`package.json` name `@dictation/contracts`), copy `specs/001-youtube-dictation-system/contracts/public-api.openapi.yaml` to `packages/contracts/openapi.yaml` and `contracts/ingest.schema.json` to `packages/contracts/schemas/ingest.schema.json`, add a `generate` script that writes TS types to `packages/contracts/src/generated/`
- [X] T006 [P] Scaffold NestJS app in `apps/api` (TypeScript strict, Jest, `@dictation/grading` and `@dictation/contracts` as `"*"` dependencies, `src/main.ts` with global prefix `/api`)
- [X] T007 [P] Scaffold React + Vite + TypeScript PWA in `apps/web` (PWA plugin with manifest, TanStack Query, React Router, Vitest + Testing Library, Playwright in `apps/web/tests/e2e/`)
- [X] T008 [P] Scaffold Python 3.11 uv project in `apps/worker` (`pyproject.toml` with `httpx`, `pydantic`, `pytest`; package `src/worker/`; `tests/`; console script `worker`)
- [X] T009 [P] Create `infra/compose/docker-compose.dev.yml` with Postgres 16 only (local port, named volume) and `apps/api/.env.example` (DATABASE_URL, JWT secrets placeholders, AI_* variables from research R16, no real values) — NOTE: `.env.example` is blocked by a local deny rule; variable names are documented in `apps/api/README.md` instead
- [X] T010 [P] Create CI workflows with path filters from plan.md: `.github/workflows/api.yml`, `web.yml`, `worker.yml`, `packages.yml` (install, lint, test, build; api/web build Docker image)
- [X] T011 [P] Add `apps/api/Dockerfile` and `apps/web/Dockerfile` that build from the repo root with `npm ci --workspace apps/<app> --include-workspace-root`

**Checkpoint**: `npm install`, `npm run lint` and `npm test` run (empty suites) for all workspaces; `uv run pytest` runs in `apps/worker`.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: data base, auth, scoping, contracts, config, app shells and the hardware spike.

**⚠️ CRITICAL**: no user-story work starts before this phase is done.

### Spike (research "Verify" items — results recorded in `specs/001-youtube-dictation-system/research.md`)

- [ ] T012 Spike: on the Mac mini M4, run `mlx-whisper` (`whisper-large-v3-turbo`, `language=en`) then `whisperx.align()` on one 10-minute video; record word-timing quality, run time and peak RAM in `apps/worker/spikes/asr_align.md`
- [ ] T013 Spike: load 2–3 candidate 7–8B 4-bit models with `mlx-lm` next to the ASR model; record RAM, speed, vocabulary-JSON validity and Vietnamese translation quality on 20 sample sentences in `apps/worker/spikes/local_llm.md` (PRD §12 model choice)
- [ ] T014 [P] Spike: measure YouTube IFrame stop accuracy with a `requestAnimationFrame` loop on desktop Chrome, Safari and Firefox (30 sentences, pad 150/200/250 ms) in `apps/web/spikes/player-accuracy.md`
- [X] T015 [P] Spike: confirm licences of the bundled data lists (contractions, UK→US spelling, function words) and record sources in `packages/grading/data/SOURCES.md`

### Database and API foundation

- [X] T016 Create `apps/api/prisma/schema.prisma` with `users`, `refresh_tokens`, `devices`, `device_auth_requests` and enums from data-model.md §1; first migration; `prisma` scripts in `apps/api/package.json`
- [X] T017 Implement config loading and validation (env + defaults from data-model.md §7) in `apps/api/src/common/config/` — fail fast on missing required variables; never log secrets
- [X] T018 [P] Implement RFC 9457 problem-details exception filter in `apps/api/src/common/http/problem.filter.ts`
- [X] T019 [P] Implement the user-scoped repository helper that requires `userId` for every query in `apps/api/src/common/db/user-scoped.ts`, with a unit test in `apps/api/test/unit/user-scoped.spec.ts` proving a query without `userId` throws (Principle III)
- [X] T020 Set up Testcontainers Postgres for integration tests in `apps/api/test/integration/setup.ts` (migrate once per run, truncate between tests)

### Auth (learner + worker device flow, research R5)

- [X] T021 [P] Write failing integration tests for login, refresh rotation, logout and rate-limited login in `apps/api/test/integration/auth.spec.ts`
- [X] T022 [P] Write failing integration tests for the device flow (`/auth/device/start`, `/auth/device/confirm`, `/auth/device/token` 428→200 once→410, revoke → 401 on ingest) in `apps/api/test/integration/device-flow.spec.ts`
- [X] T023 Implement learner auth (Argon2id, 15-min JWT, rotating hashed refresh token in httpOnly Secure SameSite=Strict cookie, login rate limit) in `apps/api/src/auth/`
- [X] T024 Implement owner seed CLI command `seed:owner` (prompts for password, no public sign-up) in `apps/api/src/auth/seed-owner.ts`
- [X] T025 Implement device flow, `GET /devices`, `POST /devices/{id}/revoke`, and an `IngestDeviceGuard` (SHA-256 token lookup, `revoked_at` check, `last_seen_at` update, `X-Ingest-Contract` current/previous major) in `apps/api/src/devices/`
- [X] T026 [P] Add contract-test helper that validates responses against `packages/contracts/openapi.yaml` in `apps/api/test/contract/openapi-validator.ts`

### Web and worker shells

- [X] T027 [P] Implement web app shell: routing, auth context with silent refresh, typed API client from `@dictation/contracts` in `apps/web/src/app/` and `apps/web/src/api/`
- [X] T028 [P] Implement login page and Settings → Workers page (enter user code, list and revoke workers) in `apps/web/src/features/settings/`
- [X] T029 [P] Implement responsive layout with desktop-first navigation and mobile navigation in `apps/web/src/app/layout/`
- [X] T030 [P] Generate pydantic models from `packages/contracts/schemas/ingest.schema.json` into `apps/worker/src/worker/models/` (generation script in `apps/worker/scripts/gen_models.py`)
- [X] T031 Implement worker API client (bearer device token from macOS Keychain, `X-Ingest-Contract: 1`, retries) and `worker register` CLI (device flow, prints user code) in `apps/worker/src/worker/api_client.py` and `apps/worker/src/worker/cli.py`, with tests against a fake server in `apps/worker/tests/test_api_client.py`

### Shared grading config

- [X] T032 Implement `GradingConfig` and `defaultGradingConfig` (data-model.md §7) in `packages/grading/src/config.ts` and export from `packages/grading/src/index.ts`

**Checkpoint**: owner can log in on the web, register a worker with a user code, and revoke it; spike results are recorded and research.md "Verify" items are updated.

---

## Phase 3: User Story 1 — Add a YouTube video and get a ready lesson (P1) 🎯 MVP

**Goal**: paste a link (web or phone) → job queued → worker prepares transcript, word timings,
sentences and Vietnamese translations → video becomes `ready`; failures show their reason.

**Independent Test**: quickstart V1 — add a 10-minute English video, run `uv run worker run-once`,
see status `ready` with sentences; a private video ends `failed` with a reason.

### Tests for User Story 1 (write first, must fail) ⚠️

- [X] T033 [P] [US1] Write failing unit tests for YouTube URL parsing (watch, youtu.be, shorts, embed, invalid) in `apps/api/test/unit/youtube-id.spec.ts`
- [X] T034 [P] [US1] Write failing integration tests for `POST /videos` (201 new, 200 existing with no new job, 422 invalid) and `GET /videos` status/lastError in `apps/api/test/integration/videos.spec.ts`
- [X] T035 [P] [US1] Write failing integration tests for ingest: claim with `SKIP LOCKED`, 204 when empty, result upsert idempotency (same result twice → no duplicates), empty `vocabItems` accepted, `fail` retryable/non-retryable, 409 for a job held by another device, 422 on schema error, in `apps/api/test/integration/ingest.spec.ts`
- [X] T036 [P] [US1] Write failing integration test for the stuck-job reaper (>2 h → queued; attempts ≥ 3 → failed) in `apps/api/test/integration/jobs-reaper.spec.ts`
- [X] T037 [P] [US1] Write failing pytest tests for sentence segmentation (punctuation split, pause > 0.6 s, ≤ 15 words / 8 s, cut at comma or connector, config-driven) in `apps/worker/tests/test_segment.py`
- [X] T038 [P] [US1] Write failing pytest tests for word-timing interpolation of unaligned words (numbers) and low-confidence index selection in `apps/worker/tests/test_align_post.py`
- [X] T039 [P] [US1] Write failing pytest tests for translation-output validation (schema, idx match, empty → null, never invented) in `apps/worker/tests/test_translate_validate.py`
- [X] T040 [P] [US1] Write failing pytest tests that audio is deleted in `finally` on success and on every failure path, and that the daily limit N and "no parallel jobs" are respected, in `apps/worker/tests/test_run_once.py`

### Implementation for User Story 1

- [X] T041 [US1] Add `videos`, `jobs`, `words`, `segments`, `vocab_items` to `apps/api/prisma/schema.prisma` per data-model.md §2 (incl. `translation_vi`, `low_confidence_word_idx`, `proper_nouns`, unique `(user_id, youtube_id)`) and migrate
- [X] T042 [P] [US1] Implement YouTube ID parser in `apps/api/src/videos/youtube-id.ts`
- [X] T043 [US1] Implement `POST /videos` and `GET /videos` (user-scoped, creates `transcribe` job, F-02 dedupe) in `apps/api/src/videos/`
- [X] T044 [US1] Implement job claim (raw SQL `FOR UPDATE SKIP LOCKED`, research R6) and reaper scheduled task every 10 min in `apps/api/src/jobs/`
- [X] T045 [US1] Implement ingest endpoints `jobs/next`, `jobs/{id}/result`, `jobs/{id}/fail` with JSON Schema validation (Ajv from `@dictation/contracts`), 5 MB body limit, per-device rate limit, transactional upsert that keeps matching `edited_text` (vocabulary re-check is added in US4), in `apps/api/src/ingest/`
- [X] T046 [US1] Keep `videos.status` and `videos.last_error` in sync with job transitions in `apps/api/src/jobs/job-status.service.ts`
- [X] T047 [P] [US1] Implement audio download (`yt-dlp -f bestaudio -x --audio-format wav`, ffmpeg mono 16 kHz, non-retryable error for private/non-embeddable videos) in `apps/worker/src/worker/pipeline/download.py`
- [X] T048 [P] [US1] Implement transcription with `mlx-whisper` behind a `Transcriber` interface in `apps/worker/src/worker/pipeline/transcribe.py`
- [X] T049 [P] [US1] Implement `whisperx.align()` wrapper, interpolation and low-confidence marking (threshold from config) in `apps/worker/src/worker/pipeline/align.py`
- [X] T050 [P] [US1] Implement rule-based segmentation with speech rate per sentence in `apps/worker/src/worker/pipeline/segment.py`
- [X] T051 [P] [US1] Implement proper-noun extraction per sentence with spaCy NER in `apps/worker/src/worker/pipeline/proper_nouns.py`
- [X] T052 [US1] Implement sentence translation with `mlx-lm` (batches of ~10, JSON output, validation, null on failure; model from config per T013) behind an `LlmClient` interface in `apps/worker/src/worker/pipeline/translate.py`
- [X] T053 [US1] Implement `run-once` orchestration (daily limit N with random delay, one job at a time, steps in order, POST result or fail, delete audio in `finally`, daily log file) in `apps/worker/src/worker/runner.py` and `apps/worker/src/worker/cli.py`
- [X] T054 [P] [US1] Implement the video list page with add-by-URL form, status badges and latest error, usable on desktop and phone, in `apps/web/src/features/videos/`
- [X] T055 [US1] Add `infra/launchd/com.dictation.worker.plist` (`RunAtLoad`, `StartInterval=3600`, log paths) and install notes in `apps/worker/README.md`

**Checkpoint**: US1 independently works end to end (quickstart V1); SC-001 can be checked.

---

## Phase 4: User Story 2 — Practise dictation sentence by sentence (P1)

**Goal**: desktop dictation: sentence playback with auto-stop, time-range replay, speed,
shortcuts, Enter-to-check with normalisation and word diff, skip, report, correction,
resume across computers, redo; phone shows "use a computer".

**Independent Test**: spec US2 independent test + quickstart V3, V5, V6, V11, V12-prep;
opening a lesson on a phone shows the desktop-only message (V13 part).

### Setup for User Story 2

- [X] T056 [US2] Create a fixture lesson seed (one ready video with ~10 segments incl. translations, low-confidence indexes, proper nouns and 3 vocabulary items) in `apps/api/prisma/seed-fixture-lesson.ts`, used by US2–US4 tests and local development, so US2 can start before US1 is finished

### Tests for User Story 2 (write first, must fail) ⚠️

- [X] T057 [P] [US2] Write failing Vitest tests for `normalizeTokens` (case, punctuation, contractions, numbers 0–999 999 and ordinals, UK→US spelling; `"I'm twenty!"` ≡ `"I am 20"`) in `packages/grading/test/normalize.test.ts`
- [X] T058 [P] [US2] Write failing Vitest tests for `checkAnswer` at level 0 (exact match only, accuracy) and word states correct/wrong/missing/extra in `packages/grading/test/check-basic.test.ts`
- [X] T059 [P] [US2] Write failing Vitest tests for `vocabStillMatches` (FR-030a) in `packages/grading/test/vocab.test.ts`
- [X] T060 [P] [US2] Write failing Vitest tests for `sentenceScore` (floor 10, skip/reveal = 0, configurable weights) in `packages/grading/test/score.test.ts`
- [X] T061 [P] [US2] Write failing integration tests for `GET /videos/{id}/lesson` (no word timings in response, vocab filtered after correction, 409 when not ready, other user → 404) in `apps/api/test/integration/lesson.spec.ts`
- [X] T062 [P] [US2] Write failing integration tests for sessions and attempts: create returns existing in-progress attempt (FR-032b), PATCH saves counts/hint level/revealed words and rejects any text field, finish recomputes score with `@dictation/grading`, redo creates a new attempt and keeps old ones (FR-032a), `PUT /progress/{videoId}` last-write-wins, in `apps/api/test/integration/practice.spec.ts`
- [X] T063 [P] [US2] Write failing integration tests for `PATCH /segments/{id}` (any word count, `null` clears, only own copy) and `POST /segments/{id}/report` in `apps/api/test/integration/segments.spec.ts`
- [X] T064 [P] [US2] Write failing Vitest tests for the player controller (sentence play with pad, stop at `end + pad`, time-range clamp to sentence and minimum length, speed options = intersection with available rates) using a fake IFrame player in `apps/web/src/player/player-controller.test.ts`
- [X] T065 [P] [US2] Write failing Playwright e2e test (stubbed YouTube player): open lesson, play, type "I'm twenty", Enter → correct, translation shown; skip; correct answer to 6 words; reload in a new context → same sentence, counts restored, empty input; phone viewport → desktop-only message, in `apps/web/tests/e2e/dictation.spec.ts`

### Implementation for User Story 2

- [X] T066 [US2] Add `practice_sessions`, `lesson_progress`, `segment_reports`, `segment_attempts` (status, hint_level, revealed_word_idx, partial_ranges as time ranges, score) and `word_errors` (empty for now) to `apps/api/prisma/schema.prisma` per data-model.md §4 and migrate
- [X] T067 [P] [US2] Implement `normalizeTokens` with bundled data files (`packages/grading/data/contractions.json`, `uk-us.json`) and in-house number-to-words in `packages/grading/src/normalize.ts`
- [X] T068 [US2] Implement LCS token alignment and basic `checkAnswer` (level 0 result, accuracy, word states) in `packages/grading/src/diff.ts`
- [X] T069 [P] [US2] Implement `sentenceScore` in `packages/grading/src/score.ts` and `vocabStillMatches` in `packages/grading/src/vocab.ts`
- [X] T070 [US2] Implement `GET /videos/{id}/lesson` (segments without word timings, effective config, progress with open attempt, segment statuses, vocab filtered by `vocabStillMatches`, gzip) in `apps/api/src/lessons/`
- [X] T071 [US2] Implement `POST /sessions`, `POST /sessions/{id}/end`, `POST /attempts`, `PATCH /attempts/{id}`, `POST /attempts/{id}/finish` (score via `@dictation/grading`, typed text used once and not stored), `PUT /progress/{videoId}` in `apps/api/src/practice/`
- [X] T072 [US2] Implement `PATCH /segments/{id}` and `POST /segments/{id}/report` (stored in `segment_reports`, data-model.md §2) in `apps/api/src/lessons/segments.controller.ts`
- [X] T073 [P] [US2] Implement the YouTube IFrame wrapper and player controller (rAF stop loop, pad from config, `cc_load_policy=0`, speed options, time-range replay) in `apps/web/src/player/`
- [X] T074 [P] [US2] Implement the sentence time bar with two draggable handles (no words, no word count) in `apps/web/src/features/lesson/TimeBar.tsx`
- [X] T075 [US2] Implement the lesson page layout: player with caption cover band and "hide video" toggle, time bar, free-typing input (Enter checks, Shift+Enter new line), result area, translation and low-confidence words after completion, skip/report/correct actions, in `apps/web/src/features/lesson/LessonPage.tsx`
- [X] T076 [US2] Implement attempt state hook: counts replays (first play not counted), debounced PATCH (≤ 1 per 2 s and on page hide), finish, resume from open attempt, redo, current-sentence progress, in `apps/web/src/features/lesson/useAttempt.ts`
- [X] T077 [P] [US2] Implement keyboard shortcuts (replay sentence, replay range, previous/next, check) with an on-screen help panel in `apps/web/src/features/lesson/shortcuts.ts`
- [X] T078 [P] [US2] Implement `useIsDictationCapable()` (viewport width + pointer type) and the "use a computer" screen in `apps/web/src/features/lesson/DesktopOnly.tsx`
- [X] T079 [US2] Implement lesson outline (sentence list with statuses, restart lesson, redo sentence) in `apps/web/src/features/lesson/Outline.tsx`

**Checkpoint**: a learner can practise a ready lesson on desktop end to end with grading at level 0; US1 + US2 = minimum usable product.

---

## Phase 5: User Story 3 — Hint ladder unlocked by replays (P1)

**Goal**: levels 0–4 by replay count, counter "nghe lại N / kiểm tra Y" with colours, ordered and
any-position matching, near-miss marking, single-word reveal, proper-noun chips, score with reveals.

**Independent Test**: quickstart V7 (named grading tests) + spec US3 scenarios 1–9 in the browser
with the stubbed player.

### Tests for User Story 3 (write first, must fail) ⚠️

- [X] T080 [P] [US3] Write failing Vitest tests for `hintLevelForReplays` (with [5,3,3,3]: 0–4→0, 5–7→1, 8–10→2, 11–13→3, ≥14→4; custom config) in `packages/grading/test/ladder.test.ts`
- [X] T081 [P] [US3] Write failing Vitest tests for level 1 ordered matching: `"professor whit"` → slot 0 correct, rest `empty` (not wrong); only up to the last typed position (H-05) in `packages/grading/test/check-level1.test.ts`
- [X] T082 [P] [US3] Write failing Vitest tests for level 2 any-position matching with repeated words: three "the", `"story ship person the"` → 4 words; one more "the" → exactly 2 "the" (H-07) in `packages/grading/test/check-level2.test.ts`
- [X] T083 [P] [US3] Write failing Vitest tests for near-miss marks (≤5 letters: distance 1; longer: 2; wrong letter marked, `‸` for missing, correct letters never revealed) (H-06) and level 3 first letters in `packages/grading/test/check-nearmiss.test.ts`
- [X] T084 [P] [US3] Write failing component tests for the hint panel: counter format and colour per level, "Đã mở thêm gợi ý" message, no thresholds/level names/progress shown, fade + "Enter để kiểm tra lại" after editing, eye icon on hover keeps placeholder width, click reveals in blue, in `apps/web/src/features/lesson/HintPanel.test.tsx`

### Implementation for User Story 3

- [X] T085 [US3] Implement `hintLevelForReplays` in `packages/grading/src/ladder.ts`
- [X] T086 [US3] Extend `checkAnswer` with level 1–4 slot states (ordered fill, any-position with repeat limits, near-miss marks, first letters, revealed words) in `packages/grading/src/diff.ts`
- [X] T087 [US3] Implement the hint panel (placeholders by word length, slot states, proper-noun chips from `properNouns`, counter, unlock message, reveal on click, "Xem cả câu" at level 4) in `apps/web/src/features/lesson/HintPanel.tsx`
- [X] T088 [US3] Wire hint level, reveals and `hintsUsed` into `useAttempt` and the finish payload (score uses revealed words) in `apps/web/src/features/lesson/useAttempt.ts`
- [X] T089 [US3] Add hint-ladder steps to the e2e test (replay to 5/8/11/14, check colours and hints, reveal a word, show full sentence → score 0) in `apps/web/tests/e2e/hint-ladder.spec.ts`

**Checkpoint**: all PRD §4 acceptance criteria pass (SC-007).

---

## Phase 6: User Story 4 — Vocabulary and flashcard notebook (P2)

**Goal**: worker extracts validated vocabulary; learner sees it after completion/skip, saves items or
manual phrases, reviews text flashcards in 5 Leitner boxes (also on phone).

**Independent Test**: spec US4 independent test + quickstart V8; review 10 cards by touch on a phone
viewport (V13 part).

### Tests for User Story 4 (write first, must fail) ⚠️

- [X] T090 [P] [US4] Write failing pytest tests for vocabulary pre-filter (lemma, stopwords, frequency vs level) and output validation (JSON schema, `wordRange` inside sentence and matching text, drop on mismatch) in `apps/worker/tests/test_vocab.py`
- [X] T091 [P] [US4] Write failing unit tests for Leitner scheduling (new card box 1; Remember → box+1, max 5; Forget → box 1; due = reviewed_at + interval[box]; custom intervals) in `apps/api/test/unit/leitner.spec.ts`
- [X] T092 [P] [US4] Write failing integration tests for `POST /notebook` (vocab item, manual phrase, duplicate → 200), `GET /notebook`, `GET /cards/due`, `POST /reviews` in `apps/api/test/integration/notebook.spec.ts`
- [X] T093 [P] [US4] Write failing integration test: ingest re-checks each vocabulary item's `wordRange` (inside the segment) and its text against those words with `normalizeTokens`, drops items that fail and stores the rest (F-22, Principle II), in `apps/api/test/integration/ingest-vocab.spec.ts`
- [X] T094 [P] [US4] Write failing component tests: vocabulary hidden before completion/skip (FR-052), "+" saves, manual selection saves, in `apps/web/src/features/lesson/VocabPanel.test.tsx`

### Implementation for User Story 4

- [X] T095 [US4] Implement vocabulary extraction (spaCy + `wordfreq` pre-filter → `mlx-lm` JSON → validation) in `apps/worker/src/worker/pipeline/vocab.py` and add it to the runner before posting results in `apps/worker/src/worker/runner.py`
- [X] T096 [US4] Add the vocabulary re-check to ingest result handling using `normalizeTokens` from `@dictation/grading` in `apps/api/src/ingest/vocab-recheck.ts`, called from `apps/api/src/ingest/` before the upsert
- [X] T097 [US4] Add `notebook_entries`, `cards`, `reviews` to `apps/api/prisma/schema.prisma` per data-model.md §3 and migrate
- [X] T098 [P] [US4] Implement Leitner scheduling in `apps/api/src/notebook/leitner.ts`
- [X] T099 [US4] Implement notebook, cards and reviews endpoints (card created with entry; reviews count toward `cards_reviewed` later in US7) in `apps/api/src/notebook/`
- [X] T100 [P] [US4] Implement the vocabulary panel (after completion/skip only, "+" to save, select text in the completed sentence to add manually) in `apps/web/src/features/lesson/VocabPanel.tsx`
- [X] T101 [P] [US4] Implement notebook list page (desktop and phone) in `apps/web/src/features/notebook/`
- [X] T102 [P] [US4] Implement touch-friendly flashcard review (front: text; back: meanings + source sentence; Nhớ / Quên buttons; swipe optional) in `apps/web/src/features/flashcards/`

**Checkpoint**: US4 works on its own on top of US1/US2 data; flashcards usable by touch (SC-012 part).

---

## Phase 7: User Story 5 — Practice statistics and error types (P2)

**Goal**: rule-based error classification on finish; statistics screen with error shares, hardest
sentences and weekly trend.

**Independent Test**: spec US5 independent test (known mistakes produce the expected types).

### Tests for User Story 5 (write first, must fail) ⚠️

- [x] T103 [P] [US5] Write failing Vitest tests for `classifyErrors` (rules in order: word_boundary, missing_function_word, missing/extra, inflection, spelling, wrong_word; `recieve/receive` spelling; "go store" for "go to the store" → 2× missing_function_word; `want/wanted` inflection; `alot/a lot` word_boundary; `their/there` spelling; `cat/house` wrong_word) in `packages/grading/test/errors.test.ts`
- [x] T104 [P] [US5] Write failing integration tests: finish stores `word_errors` from the first submit and `first_submit_accuracy`; `GET /stats` returns error-type shares, hardest sentences with speech rate, weekly trend, user-scoped, in `apps/api/test/integration/stats.spec.ts`

### Implementation for User Story 5

- [x] T105 [US5] Implement `classifyErrors` with `packages/grading/data/function-words.json` and suffix rules in `packages/grading/src/errors.ts`
- [x] T106 [US5] Store `word_errors` and `first_submit_accuracy` in attempt finish using `classifyErrors` in `apps/api/src/practice/practice.service.ts`
- [x] T107 [US5] Implement `GET /stats` aggregation queries in `apps/api/src/stats/`
- [x] T108 [P] [US5] Implement statistics page (error-type chart, hardest sentences list with speech rate, weekly trend chart; responsive) in `apps/web/src/features/stats/`

**Checkpoint**: statistics reflect logged practice; history is ready for reports.

---

## Phase 8: User Story 6 — AI evaluation reports (P3)

**Goal**: reports per lesson/week/month = rule insights (code) + AI semantic insight codes (JSON only,
configurable provider) + text rendered in the learner's language.

**Independent Test**: quickstart V9, V9b, V9c.

### Tests for User Story 6 (write first, must fail) ⚠️

- [x] T109 [P] [US6] Write failing unit tests for the report input builder: aggregates, top 20 error pairs with local `ref`, hardest sentences as IDs only, and an assertion that the AI payload never contains email, name, user/device IDs, sentences or transcript text (FR-065b) in `apps/api/test/unit/report-input.spec.ts`
- [x] T110 [P] [US6] Write failing unit tests for each rule insight and its configurable threshold (research R12 table) in `apps/api/test/unit/insight-rules.spec.ts`
- [x] T111 [P] [US6] Write failing unit tests for AI output validation: schema, unknown code dropped, unknown `pairRef` dropped, no text/number fields accepted (FR-066b) in `apps/api/test/unit/ai-insights-validate.spec.ts`
- [x] T112 [P] [US6] Write failing unit tests for rendering vi/en templates with numbers filled from input; switching locale re-renders without an AI call (FR-066c) in `apps/api/test/unit/report-render.spec.ts`
- [x] T113 [P] [US6] Write failing adapter contract tests with recorded fake HTTP responses for Anthropic, OpenAI and Gemini structured output (no paid calls; API key redacted from errors) in `apps/api/test/unit/ai-adapters.spec.ts`
- [x] T114 [P] [US6] Write failing integration tests: lesson completion creates a `ready` report with rule insights at once; AI step with a fake provider fills `ai_insights`; provider failure retries then `unavailable`; `AI_REPORTS_ENABLED=false` → `disabled`; weekly/monthly scheduling in Asia/Ho_Chi_Minh, in `apps/api/test/integration/reports.spec.ts`

### Implementation for User Story 6

- [x] T115 [US6] Add `reports` (input, rule_insights, ai_insights, status, ai_status, provider, model, prompt_version, ai_attempts, ai_error, ai_next_attempt_at) to `apps/api/prisma/schema.prisma` per data-model.md §5 and migrate; add `locale` to the users settings schema
- [x] T116 [US6] Implement the report input builder in `apps/api/src/reports/input-builder.ts`
- [x] T117 [US6] Implement the insight catalogue (codes, source, section, params schema) and rule functions in `apps/api/src/reports/insights/catalog.ts` and `apps/api/src/reports/insights/rules.ts`
- [x] T118 [P] [US6] Implement `AiStructuredProvider` interface, provider factory from env (`AI_PROVIDER`, `AI_MODEL`, `AI_API_KEY`, timeouts; only the configured SDK is loaded) in `apps/api/src/ai/provider.ts`
- [x] T119 [P] [US6] Implement Anthropic adapter with `@anthropic-ai/sdk` structured output in `apps/api/src/ai/anthropic.adapter.ts`
- [x] T120 [P] [US6] Implement OpenAI adapter with `openai` structured output (JSON Schema) in `apps/api/src/ai/openai.adapter.ts`
- [x] T121 [P] [US6] Implement Gemini adapter with `@google/genai` response schema in `apps/api/src/ai/gemini.adapter.ts`
- [x] T122 [US6] Implement the AI step: prompt template `apps/api/src/reports/prompts/report-v1.ts` (a `.ts` file, so it is part of the build), JSON Schema for `ai` codes, validation, retries with backoff, scheduled task every minute, in `apps/api/src/reports/ai-step.service.ts`
- [x] T123 [P] [US6] Write templates `apps/api/src/reports/i18n/vi.json` and `apps/api/src/reports/i18n/en.json` for every catalogue code, and implement the renderer in `apps/api/src/reports/render.ts`
- [x] T124 [US6] Implement report triggers (first lesson completion; weekly Monday 00:30; monthly day 1 00:30, user time zone) and `GET /reports` with rendered insights in `apps/api/src/reports/`
- [x] T125 [P] [US6] Implement reports page (list by scope, sections, AI status note, language follows settings) and a language setting (vi/en) in `apps/web/src/features/reports/` and `apps/web/src/features/settings/`

**Checkpoint**: reports work with any configured provider and with AI turned off (SC-009, FR-068, FR-069).

---

## Phase 9: User Story 7 — Daily streak and heatmap (P3)

**Goal**: active-time tracking, first-completion counting, server-side days, streak and heatmap.

**Independent Test**: spec US7 independent test + quickstart V12.

### Tests for User Story 7 (write first, must fail) ⚠️

- [x] T126 [P] [US7] Write failing unit tests for the client active-time counter (counts only with interaction in the last 120 s, configurable; sends deltas ≤ 120 s) in `apps/web/src/app/activity/activity-counter.test.ts`
- [x] T127 [P] [US7] Write failing integration tests: `POST /activity` assigns the user's local date at receipt; first lesson completion increments `lessons_completed` once (redo does not); 23:50 local completion counts for that day; `qualified` thresholds from config; `cards_reviewed` and `sentences_done` counters, in `apps/api/test/integration/activity.spec.ts`
- [x] T128 [P] [US7] Write failing unit tests for current/longest streak and heatmap from `daily_activity` (gaps, today not yet qualified, time zone) in `apps/api/test/unit/streak.spec.ts`

### Implementation for User Story 7

- [x] T129 [US7] Add `lesson_completions` and `daily_activity` to `apps/api/prisma/schema.prisma` per data-model.md §4 and migrate
- [x] T130 [US7] Implement `POST /activity` and daily counters (sentences done on finish, cards reviewed on review, first completion insert) in `apps/api/src/streak/activity.service.ts`, called from `apps/api/src/practice/` and `apps/api/src/notebook/`
- [x] T131 [US7] Implement `GET /streak` (current, longest, heatmap) in `apps/api/src/streak/`
- [x] T132 [P] [US7] Implement the client active-time counter used by the lesson and flashcard pages (`POST /activity` every 60 s and on page hide) in `apps/web/src/app/activity/`
- [x] T133 [P] [US7] Implement streak card and heatmap page (desktop and phone) in `apps/web/src/features/streak/`

**Checkpoint**: all user stories are independently functional.

---

## Phase 10: Polish & Cross-Cutting Concerns

**Purpose**: production stack, operations, performance and final validation.

- [ ] T134 [P] Create production `infra/compose/docker-compose.yml` (api and web published on `127.0.0.1` only, postgres on internal network without published port, backup; api `TRUST_PROXY=loopback`) and `infra/nginx/dictation.conf`, a sample site for the existing host nginx (Cloudflare Origin Certificate, `real_ip` from `CF-Connecting-IP` limited to Cloudflare ranges, `/api/` → api, `/` → web on one domain, security headers) — changed 2026-12-07: no Caddy (owner decision, research R13)
- [ ] T135 [P] Implement the backup container (daily `pg_dump`, upload to an S3-compatible or SSH target from env, keep 14 daily + 8 weekly) in `infra/compose/backup/`
- [ ] T136 [P] Add structured request logging with secret redaction (Authorization, cookies, `AI_API_KEY`) in `apps/api/src/common/logging/`
- [ ] T137 [P] Add a lesson-open performance test with Playwright 4G throttling (< 1 s, SC-004) and an answer-feedback timing check (< 100 ms, SC-005) in `apps/web/tests/e2e/performance.spec.ts`
- [ ] T138 [P] Add a PWA installability check (manifest, service worker caches app shell only) in `apps/web/tests/e2e/pwa.spec.ts`
- [ ] T139 [P] Run a security review of auth, ingest and AI-provider code (secrets, input validation, scoping) and record findings in `specs/001-youtube-dictation-system/security-review.md`
- [ ] T140 [P] Write the operations runbook (deploy order api → worker on contract changes, migrations need human approval, backup restore drill, yt-dlp weekly update, revoking a worker, rotating AI key) in `docs/runbook.md`
- [ ] T141 Run all quickstart validation scenarios V1–V13 (incl. V9b, V9c) and record results in `specs/001-youtube-dictation-system/validation-report.md`
- [ ] T142 Update `PRD – YouTube Dictation App.md` change log or hand the list of owner decisions (time-range replay, auto-repeat removed, sentence translation, desktop-first, simple error types, cloud AI reports with codes) to the PRD owner — needs owner action

---

## Dependencies & Execution Order

### Phase dependencies

- **Setup (Phase 1)** → **Foundational (Phase 2)** → user stories.
- Spike tasks T012–T015 run early in Phase 2; T052/T095 (local LLM) need the model choice from T013.

### User story dependencies

| Story | Depends on | Why |
|---|---|---|
| US1 (P1) | Foundational | entry point |
| US2 (P1) | Foundational; ready lessons from US1 (or a seed fixture) | needs segments |
| US3 (P1) | US2 lesson page and `checkAnswer` base | extends grading and UI |
| US4 (P2) | US1 pipeline (adds vocab step), US2 completion state | vocab shown after completion |
| US5 (P2) | US2 attempts | classifies first-submit errors |
| US6 (P3) | US5 statistics and `word_errors` | input builder uses them |
| US7 (P3) | US2 (lesson completion), US4 (cards reviewed) | counters |

US2 can start in parallel with US1 by using the fixture lesson seed (T056).

### Within each story

Tests (fail first) → schema/models → shared library → services/endpoints → UI → e2e.

---

## Parallel Examples

**Phase 1**: T003, T004, T005, T006, T007, T008, T009, T010, T011 in parallel after T001–T002.

**US1**: write T033–T040 together; then T042, T047, T048, T049, T050, T051, T054 in parallel;
T043–T046 in sequence (same module chain); T052 after T013.

**US2**: write T057–T065 together; then T067, T069, T073, T074, T077, T078 in parallel;
T068 → T070/T071 → T075 → T076 → T079.

**US6**: write T109–T114 together; adapters T119, T120, T121 and templates T123 in parallel after T118.

---

## Implementation Strategy

### MVP first

1. Phase 1 + Phase 2 (incl. spike).
2. **US1** → validate V1 (videos become ready).
3. **US2** → validate V3, V5, V6, V11 (practice works at level 0).
4. **US3** → validate V7 (hint ladder, PRD §4 criteria). **US1 + US2 + US3 = phase-A MVP**, matching
   the PRD roadmap's "dictation core + logging from the start".

### Incremental delivery

5. US4 (vocabulary, flashcards) → US5 (statistics) → US6 (reports) → US7 (streak).
6. Phase 10 before the first production deploy (human approval required for production deploy
   and migrations, constitution workflow gates).

### Notes

- Never mark a learning-logic implementation task done while its test task is missing or was
  written after the code (Principle IV).
- Every new endpoint gets a contract assertion with `apps/api/test/contract/openapi-validator.ts`.
- Commit after each task or logical group; deploy units independently (research R2).
