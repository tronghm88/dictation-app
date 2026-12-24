# Tasks: Listening Quiz (listening comprehension)

**Input**: Design documents from `specs/007-listening-comprehension/`
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md),
[data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: included. Constitution IV (test-first) and research R13 require them. Write the tests
of a phase first and see them fail before the implementation tasks of that phase.

**Organization**: by user story. US2 (creating quizzes) comes before US1 (doing the quiz): both
are P1, and US1 needs questions.

## Rules for every task

- Read `.specify/memory/constitution.md` (v7.0.0) before writing code.
- Before changing an existing function, find its callers (`trace_path`, direction inbound) and
  keep them working.
- Never log transcript text, question text, options or answers. Never send lesson text to an
  external service.
- Dictation behaviour must not change (spec FR-033, SC-007).
- UI text comes from [contracts/ui-text.md](./contracts/ui-text.md).
- `.env*` files and production compose files are not edited by the agent; the owner does that.
- Tasks marked **OWNER** need a person. The agent prepares the input and stops.

## Format: `- [ ] ID [P?] [Story?] Description`

- **[P]**: can run in parallel with the other [P] tasks next to it (different files, no
  dependency between them).
- **[US1]–[US5]**: the user story in spec.md.

---

## Phase 1: Setup

- [X] T001 **OWNER** decides what happens to the uncommitted changes that do not belong to this
  feature (`apps/web/src/player/player-controller.ts` and `.test.ts`,
  `apps/worker/src/worker/{cli.py,config.py,lesson.py,pipeline/align.py,pipeline/boundary.py}`,
  `apps/worker/tests/{test_lesson.py,test_boundary.py}`, `specs/001-youtube-dictation-system/`,
  `layout.png`): commit them separately or stash them. This feature edits several of these files.
- [X] T002 Run the existing checks from quickstart.md §2 before any change and write the pass and
  fail counts to `specs/007-listening-comprehension/baseline.md` (reference for SC-007).

---

## Phase 2: Foundational (blocks all user stories)

- [X] T003 Add to `apps/api/prisma/schema.prisma` exactly what data-model.md §1–§7 lists: enums
  `QuizState`, `QuizQuestionType`, `QuizReportReason`, `QuizReportStatus`, `LessonTab`; value
  `create_quiz` on `JobType`; four `AuditKind` values; `Video.quizState` and
  `Video.quizRecreateCount`; models `Quiz`, `QuizQuestion`, `QuizTry`, `QuizQuestionReport`,
  `LessonTabUse` with the listed foreign keys, cascades and unique keys.
- [X] T004 Write `apps/api/test/integration/listening-quiz-migration.spec.ts` (pattern:
  `playlist-import-migration.spec.ts`): existing videos get `quiz_state` null and recreate count
  0; a second active quiz per video, a second open try per user and video, and `answer_idx` 3
  are rejected by the database.
- [X] T005 Create the migration `apps/api/prisma/migrations/<ts>_listening_quiz/migration.sql`,
  adding by hand the partial unique indexes (`quizzes(video_id) WHERE retired_at IS NULL`,
  `quiz_tries(user_id, video_id) WHERE submitted_at IS NULL`) and the `answer_idx` CHECK. Do not
  use the new enum values inside the same migration. T004 passes.
- [X] T006 [P] Add the `quiz` block with every variable and default of research R12 to
  `apps/api/src/common/config/config.ts` (parse `QUIZ_COUNT_BY_DURATION`, `QUIZ_LEVEL_DELTA`,
  `QUIZ_LATER_SPEEDS`; reject invalid values at start), with cases first in
  `apps/api/test/unit/config.spec.ts`.
- [X] T007 [P] Extend `packages/contracts/schemas/ingest.schema.json` per
  `contracts/ingest-api-delta.md`: `QuizSettings`, `QuizQuestionIn`, `QuizResult`,
  `CreateQuizPayload`, `CreateQuizResult`; `create_quiz` in `JobsNextRequest.types` and
  `JobEnvelope.type`; stage `writing_quiz`; optional `quiz` on `TranscribePayload`,
  `TranscribeAudioPayload`, `AudioLookupResponse`, `TranscribeResult` and `AudioLessonIn`.
- [X] T008 Export the new types from `packages/contracts/src/index.ts`, run
  `npm run build -w @dictation/contracts`, and add valid and invalid quiz payload cases to
  `apps/api/test/unit/ingest-contract.spec.ts` and
  `apps/api/test/contract/ingest-envelope.contract.spec.ts`.
- [X] T009 Regenerate `apps/worker/src/worker/models/ingest.py` with
  `uv run python scripts/gen_models.py` and check `--check` and `uv run pytest tests/test_models.py`.
- [X] T010 Add the learner routes and schemas of `contracts/learner-api.md` to
  `packages/contracts/openapi.yaml`: quiz read, tries, result, tab, report, recreate; activity
  kind `quiz`; optional `practice` on `Video`; `writing_quiz` in `JobStage`. Add the label
  `tạo quiz` for `writing_quiz` to `STAGE_LABELS` in
  `apps/web/src/features/videos/VideoListPage.tsx`. Build contracts and run `npm run typecheck`.

**Checkpoint**: database, contracts and config exist; all old tests still pass.

---

## Phase 3: User Story 2 - Quizzes are created by the worker (P1) 🎯 MVP part 1

**Goal**: every prepared or old ready lesson gets a checked quiz fitted to its level.

**Independent test**: prepare lessons of different lengths and levels; check number, mix, 3
options, one correct answer and evidence in the database.

### Tests (write first)

- [X] T011 [P] [US2] `apps/worker/tests/test_quiz.py`: question count table and level change
  (FR-005), clamp 3–10, nothing under 45 s, B1 when no level, mix per FR-006
  (`inference = max(1, round(n/5))`, `main = 1`, rest detail).
- [X] T012 [P] [US2] `apps/worker/tests/test_quiz_build.py` with a fake `LlmClient`: unreadable
  lines skipped; duplicate, empty or equal options dropped; unknown evidence numbers dropped;
  code shuffles options and sets `answerIdx`; wrong confirmation drops the question; a question
  answered correctly in all guess runs is dropped; candidate cap; order and spread by evidence
  time (FR-009); fewer than 3 → empty list; a model error never raises.
- [X] T013 [P] [US2] `apps/api/test/unit/quiz-store.spec.ts`: api-side checks of
  `contracts/ingest-api-delta.md` "Api checks"; evidence text copied from api sentences, never
  from the worker.
- [X] T014 [P] [US2] `apps/api/test/integration/quiz-creation.spec.ts`: transcribe result with a
  quiz stores it; an invalid quiz never rejects the lesson; `create_quiz` claim, payload and
  result; repeated result is a no-op; final failure → `unavailable`, or stays `ready` when an
  older quiz exists; with `QUIZ_ENABLED=false` no `create_quiz` job is claimed; the learner quota
  is not used.
- [X] T015 [P] [US2] `apps/api/test/integration/quiz-lessons.spec.ts`: the sweeper queues each
  ready lesson once and skips removed ones; move and return drop queued and processing
  `create_quiz` jobs and reset `queued` to null; approving a suggestion copies the quiz;
  deleting an own lesson removes its quiz.

### Worker

- [X] T016 [US2] Add an optional per-call token limit: `complete(prompt, max_tokens=None)` in
  `LlmClient` and `MlxLmClient` (`apps/worker/src/worker/pipeline/translate.py`); update the fake
  clients in `apps/worker/tests/`.
- [X] T017 [US2] Create `apps/worker/src/worker/pipeline/quiz.py` with the pure parts: settings,
  target count, mix, sentence windows, sampling to `maxWords`. T011 passes.
- [X] T018 [US2] In `pipeline/quiz.py` add generation (research R1 steps 1–3): prompts, JSON
  Lines `{type, correct, wrong[2], question, evidence[]}`, one token limit per call, code
  checks, shuffle, candidate cap. Prompt version `quiz-v1`.
- [X] T019 [US2] In `pipeline/quiz.py` add the confirm step, the guess check (`guessRuns`, 0 =
  off), selection with one more round when short, and `build_quiz(sentences, level,
  duration_s, settings, llm, model, log_prefix) -> QuizResult`. Tune the short check-call prompt
  so the answer is readable (research R1: only 15 of 30 were). T012 passes.
- [X] T020 [US2] Call `build_quiz` in `build_lesson` (`apps/worker/src/worker/lesson.py`) after
  the level step, with stage `writing_quiz` and level = estimate or B1; set `result.quiz` only
  when it ran; a failure never fails the lesson. Add cases to `apps/worker/tests/test_lesson.py`.
- [X] T021 [US2] In `apps/worker/src/worker/runner.py` add `create_quiz` to `JOB_TYPES`, pass the
  payload `quiz` settings into `build_lesson` for both transcribe jobs, and build a
  `CreateQuizResult`; add `post_quiz_result` to `apps/worker/src/worker/api_client.py` and the
  `JobSource` protocol. Missing or invalid settings mean off. Cases in
  `apps/worker/tests/test_run_once.py`.
- [X] T022 [US2] In `apps/worker/src/worker/importer.py` pass the `quiz` settings of the lookup
  answer into `build_lesson` and send `result.quiz` with the audio lesson. Cases in
  `apps/worker/tests/test_importer.py`.

### Api

- [X] T023 [US2] Create `apps/api/src/quiz/quiz-store.ts`: `quizSettings(config)`,
  `splitQuiz(body)` (pattern: `ingest/level-estimate-check.ts`) and `storeQuiz(tx, userId,
  videoId, result)`: check, copy evidence `{text,start,end}`, order by first evidence time,
  retire the old quiz (open tries on it then answer `quiz_changed` and are deleted at the next
  start), set `quiz_state` (`unavailable` under the
  minimum, but keep `ready` when an older quiz exists). T013 passes.
- [X] T024 [US2] Send settings and jobs: add `quiz` to the `transcribe`, `transcribe_audio` and
  audio lookup payloads and an explicit `create_quiz` branch with `createQuizPayload` in
  `apps/api/src/ingest/ingest.service.ts` (`envelope()`), `audio-ingest.service.ts` and
  `ingest-payloads.ts`; a removed or missing lesson returns null so the job completes. In
  `apps/api/src/jobs/jobs.service.ts` do not offer `create_quiz` while `QUIZ_ENABLED=false`
  (so a rollback does not mark lessons unavailable).
- [X] T025 [US2] Store results: split the quiz off in `IngestService.result()` and in the audio
  lesson `PUT` (`audio-ingest.service.ts`), call `storeQuiz` in the same transaction, and add an
  explicit `create_quiz` result branch (it must not fall through to `TranscribeResult`).
- [X] T026 [US2] In `apps/api/src/jobs/job-status.service.ts` handle a finally failed
  `create_quiz` job: `quiz_state` = `ready` if an active quiz exists, else `unavailable`;
  `videos.status` never changes.
- [X] T027 [US2] Create `apps/api/src/quiz/quiz-sweeper.ts` (pattern: `jobs/jobs-reaper.ts`,
  `jobs/enrich-queue.ts`) and `apps/api/src/quiz/quiz.module.ts`; register the module in
  `apps/api/src/app.module.ts`. Every `QUIZ_SWEEP_INTERVAL_MIN`, only when enabled, queue one
  job per ready, non-removed lesson with `quiz_state IS NULL`, setting `queued` in the same
  transaction with that condition.
- [X] T028 [US2] In `apps/api/src/admin/admin-library.service.ts` `move()` and `remove('return')`
  delete queued **and processing** `create_quiz` jobs of the lessons and set `quiz_state` null
  where it was `queued`. Update the same rule in `data-model.md` §8.
- [X] T029 [US2] In `apps/api/src/admin/admin-suggestions.service.ts` `copyLesson()` copy the
  active quiz, its active questions (new ids) and `quiz_state`; no tries. T014 and T015 pass.

### Quality gate (needed before `QUIZ_ENABLED=true`, not before Phase 4)

- [X] T030 [US2] Create `apps/api/src/scripts/quiz-export.ts` and the script `quiz:export` in
  `apps/api/package.json` (pattern: `level-eval.ts`): read-only, writes id, level, duration and
  active sentences of chosen lessons to a JSON file at a path given by the operator, and refuses
  a path inside the repository. Prints counts only.
- [X] T031 [US2] Create `apps/worker/src/worker/pipeline/quiz_eval.py`
  (`--input <export.json> --out <folder outside the repo>`): runs `build_quiz` per lesson, writes
  a readable review file (question, options, marked answer, evidence, dropped reason) and prints
  counts and timings only. Update `quickstart.md` §3 with both commands.
- [ ] T032 [US2] Run both on at least 10 lessons of different levels, plus one lesson of about 30
  minutes (**OWNER** adds one: none that long exists locally). Record counts, minutes per lesson
  and the share of lessons with no quiz in `research.md` R1 (SC-002, SC-005). No lesson text in
  the repository.
- [ ] T033 [US2] **OWNER** reviews at least 100 questions against the audio (SC-003 ≥ 90%,
  SC-004 ≥ 80%) and decides how strict the guess check stays, or whether to try a larger model.
  Record the result and decision in `research.md`; change `spec.md` FR-012 / SC-002 if the
  decision changes them.

**Checkpoint**: quizzes are created and stored; quality is measured.

---

## Phase 4: User Story 1 - Do the listening quiz (P1) 🎯 MVP part 2

**Goal**: two limited listens, short replays, submit, two scores and feedback, on desktop and
phone.

**Independent test**: on a lesson with a quiz, do one try with two listens, change answers in
listen 2, submit, and check both scores.

- [ ] T034 [US1] Check on a real phone and desktop browser, with a small throwaway page under
  `apps/web/spikes/`: YouTube `onStateChange` end event with `controls:0` and a click-blocking
  layer; playback start inside a tap on iOS Safari; whether captions can be covered. Also read
  the YouTube API Services terms about covering the player. Record results in `research.md` R6.
  **OWNER** does the phone run.

### Tests (write first)

- [X] T035 [P] [US1] `apps/api/test/unit/quiz-scoring.spec.ts` (first and final score, blanks,
  removed questions, no score with 0 left) and `quiz-short-parts.spec.ts` (20–40 s parts, long
  sentence, short last part).
- [X] T036 [P] [US1] `apps/api/test/integration/quiz-tries.spec.ts`: every route and error code
  of `contracts/learner-api.md` "Try lifecycle"; limits hold under parallel calls (SC-008);
  resume uses no listen; `positionS` only moves forward; first answers fixed at listen 2; submit
  idempotent; blank confirm; another user's try → 404; replaced quiz → `quiz_changed`; submit
  does not change the streak (FR-030).
- [X] T037 [P] [US1] `apps/api/test/contract/quiz.contract.spec.ts`: responses match
  `openapi.yaml`; no response before submit contains `answerIdx`, `correct` or `evidence`
  (FR-021).
- [X] T038 [P] [US1] `apps/web/src/player/player-controller.test.ts` and
  `player-controller.audio.test.ts`: `playFull`, pause, resume, end event, no seek, resume after
  the audio link is refetched.
- [X] T039 [P] [US1] `apps/web/src/features/quiz/QuizPanel.test.tsx`: every state in the "Quiz
  tab" table of `contracts/ui-text.md`; no transcript before submit; right/wrong shown with icon
  and text.

### Api

- [X] T040 [P] [US1] `apps/api/src/quiz/scoring.ts` (pure, research R4 formulas).
- [X] T041 [P] [US1] `apps/api/src/quiz/short-parts.ts` (pure, research R7). T035 passes.
- [X] T042 [US1] `apps/api/src/quiz/quiz.service.ts`: the quiz read. Access by
  `readableVideoWhere`; states `off`/`preparing`/`unavailable`/`ready`; questions without answer
  or evidence; `openTry`; `hasDictationProgress`; `lastTab` null and `canRecreate` false for now.
- [X] T043 [US1] In `quiz.service.ts`: start or return the try, listens, save, short plays;
  counters changed only under a row lock; all queries `user_id` scoped.
- [X] T044 [US1] In `quiz.service.ts`: submit (fix answers, idempotent, `blank_answers`) and
  `GET /quiz-tries/{tryId}` with scores, evidence and transcript without translations or
  vocabulary.
- [X] T045 [US1] `apps/api/src/quiz/quiz.controller.ts` with `JwtAuthGuard`; register it in
  `quiz.module.ts`; add `quiz` to the activity kinds in
  `apps/api/src/streak/streak.controller.ts`. T036 and T037 pass.

### Web

- [X] T046 [P] [US1] Add the quiz calls and types to `apps/web/src/api/client.ts` and
  `types.ts`.
- [X] T047 [US1] Add `playFull(fromS, rate, {onProgress, onEnded})`, `pause()`, `resume()` to
  `apps/web/src/player/player-controller.ts`, end events in `youtube.ts` and `audio.ts`, and
  expose them in `usePlayer.ts` (end detected by player events, not animation frames). T038
  passes.
- [X] T048 [P] [US1] In `apps/web/src/app/activity/useActiveTime.ts` add kind `quiz` and an
  option that counts an interaction every 30 s while audio plays (off for all other users of the
  hook); cases in `useActiveTime.test.tsx` (research R9).
- [X] T049 [P] [US1] Add an `active` prop to `apps/web/src/features/lesson/Practice.tsx`: when
  false, no document shortcuts, no focus, no auto-play, playback stopped.
- [X] T050 [US1] Lesson page shell: move today's lesson body from
  `apps/web/src/features/lesson/LessonPage.tsx` into `DictationPanel.tsx` (keep the exported
  names the tests import), add `LessonTabs.tsx` (two ARIA tabs with arrow/Home/End keys,
  `?tab=`), move `DesktopOnly` inside the dictation panel, mount a panel when first opened and
  keep it. Until US3: dictation is the default on desktop, the quiz on phones. **When the quiz
  state is `off`, show no tabs and the page exactly as today** (add this state to
  `contracts/ui-text.md`).
- [X] T051 [US1] `apps/web/src/features/quiz/quizText.ts` and `QuestionList.tsx` (3 options per
  question, keyboard and touch, answers editable during playback).
- [X] T052 [US1] `apps/web/src/features/quiz/useQuizTry.ts`: load, autosave answers, send
  position while playing, `listenEnded`, resume after refresh, `quiz_changed`, retry a failed
  submit without losing answers. The click starts the player at once and sends the request
  beside it; a refusal stops the player (research R5).
- [X] T053 [US1] `apps/web/src/features/quiz/ListenControls.tsx`: listen 1 and 2, pause and
  resume, elapsed / total, speeds from `limits`, short parts by time with the plays left, no seek
  bar, click-blocking layer and caption cover on YouTube, placeholder on audio lessons.
- [X] T054 [US1] `apps/web/src/features/quiz/ResultView.tsx`: two scores, listens used, per
  question first and final answer with icon and text, correct answer, evidence with "Nghe đoạn
  này", transcript, free listening with seek and speed (FR-020, FR-028).
- [X] T055 [US1] `apps/web/src/features/quiz/QuizPanel.tsx` and `quiz.module.css`: states,
  blank-confirm dialog (`app/Modal.tsx`), responsive layout for phones, `useActiveTime`. T039 and
  the existing `LessonPage.test.tsx` pass.

**Checkpoint**: MVP. A learner can do a quiz; dictation works as before.

---

## Phase 5: User Story 3 - Two exercises on one lesson page (P2)

**Goal**: right tab by default, remembered tab, progress of both exercises on lesson tiles.

**Independent test**: switch tabs on a lesson, reload, and check the tab, the separate state of
each tab and the tile status.

- [X] T056 [P] [US3] `apps/api/test/integration/lesson-tabs.spec.ts`: `PUT
  /videos/{videoId}/tab` (access rules, per user), `lastTab` in the quiz read, `practice` in
  `GET /videos` for own and library lessons.
- [X] T057 [P] [US3] In `apps/web/src/features/lesson/LessonPage.test.tsx` add the default-tab
  rules of FR-032, `?tab=` override, stop of playback on a tab switch, and the phone case.
- [X] T058 [US3] Api: `PUT /videos/{videoId}/tab` in `quiz.controller.ts` / `quiz.service.ts`
  and `lastTab` in the quiz read.
- [X] T059 [US3] Api: add `practice: {dictation, quiz, quizScore}` to each list item in
  `apps/api/src/videos/videos.service.ts` (one query per list, not per lesson). T056 passes.
- [X] T060 [US3] Web: default tab per FR-032, save the tab when opened, stop playback and keep
  the listen resumable on a switch (`LessonPage.tsx`, `LessonTabs.tsx`); level badge above the
  tabs, confirmed level for library lessons. T057 passes.
- [X] T061 [US3] Web: show "Nghe hiểu" and "Nghe chép" status on
  `apps/web/src/features/listening/LessonTile.tsx` as used by `VideoListPage.tsx` and
  `LibraryCategoryPage.tsx`; update their tests.

---

## Phase 6: User Story 4 - Retake and see past results (P2)

**Goal**: do the quiz again; see first and latest result.

**Independent test**: submit, retake, submit; both tries are stored and shown, the second as
"Làm lại".

- [X] T062 [US4] In `apps/api/test/integration/quiz-tries.spec.ts` add: a new try after submit
  gets `number` + 1, empty answers and fresh limits; old tries are unchanged; `results.first`
  and `results.latest`.
- [X] T063 [US4] Fill `results.first` and `results.latest` in `apps/api/src/quiz/quiz.service.ts`
  (scores computed on read). T062 passes.
- [X] T064 [US4] Web: "Làm lại" button, "Lần đầu" and "Làm lại" summaries that open each result,
  in `QuizPanel.tsx` and `ResultView.tsx`; cases in `QuizPanel.test.tsx`.

---

## Phase 7: User Story 5 - Report and fix bad questions (P3)

**Goal**: learners report; moderators and admins accept, edit, delete, recreate; learners can
recreate the quiz of their own lesson.

**Independent test**: report a question, accept it as moderator; it is gone for the next learner
and old scores are calculated without it.

- [X] T065 [US5] Add the routes of `contracts/staff-api.md` to `packages/contracts/openapi.yaml`
  and build contracts.
- [X] T066 [P] [US5] `apps/api/test/integration/quiz-reports.spec.ts`: report rules (submitted
  try, library only, once), grouping, accept / dismiss / reopen, `report_final`, scores after
  accept, counts, **no answers or scores in any staff response** (FR-043), learner and non-
  moderator refused.
- [X] T067 [P] [US5] `apps/api/test/integration/quiz-editor.spec.ts`: moderator and admin read,
  edit (new row, old results unchanged), delete all versions, recreate; learners' own lessons
  → 404; learner recreate with the limit, `not_owner`, `quiz_job_open`; audit rows.
- [X] T068 [US5] Add the four audit kinds and their detail builders (ids and changed field names
  only, no question text) to `apps/api/src/audit/audit.service.ts`; cases in
  `apps/api/test/unit/audit-detail.spec.ts`.
- [X] T069 [US5] `apps/api/src/quiz/quiz-reports.service.ts`: create (learner), list, set status.
  Set `reported` and `reportable` in the result.
- [X] T070 [US5] Add open quiz reports to `open` and `byVideo` of both report counts in
  `apps/api/src/lesson-editor/reports.service.ts`.
- [X] T071 [US5] `apps/api/src/quiz/quiz-editor.service.ts`: staff read (`outOfDate`,
  `levelDiffers`, `jobOpen`), edit, delete, recreate; learner recreate on their own lesson
  (`quiz_recreate_count`, `canRecreate`).
- [X] T072 [US5] `apps/api/src/quiz/moderation-quiz.controller.ts` (`ModeratorGuard`),
  `admin-quiz.controller.ts` (`AdminSessionGuard`), learner report and recreate routes in
  `quiz.controller.ts`; register in `quiz.module.ts`. T066 and T067 pass.
- [X] T073 [P] [US5] Web learner: "Báo câu hỏi lỗi" with reason and note in `ResultView.tsx`;
  "Tạo quiz mới" for own lessons in `QuizPanel.tsx`; tests in `QuizPanel.test.tsx`.
- [X] T074 [US5] Web staff: add the quiz and report calls to
  `apps/web/src/features/lesson-editor/editorApi.ts` and `apps/web/src/admin/adminEditorApi.ts`
  (tests in their `.test.ts` files).
- [X] T075 [US5] `apps/web/src/features/lesson-editor/QuizTab.tsx` and the third section
  `?section=quiz` "Câu hỏi" in `EditorPage.tsx`, with the two notices; admin styles follow
  `design-system/dictation-admin/MASTER.md` (icon and text, AA contrast); tests in
  `QuizTab.test.tsx` and `admin/AdminEditorPage.test.tsx`.
- [X] T076 [US5] Group "Câu hỏi quiz" with accept (confirm dialog) and dismiss in
  `apps/web/src/features/lesson-editor/ReportsPage.tsx` and `apps/web/src/admin/AdminReportsPage.tsx`;
  update their tests.

---

## Phase 8: Polish and release

- [X] T077 [P] `apps/web/tests/e2e/listening-quiz.spec.ts`: one full try on desktop and one on a
  phone viewport, with a seeded quiz (extend `tests/e2e/support.ts`).
- [ ] T078 [P] Document the `QUIZ_*` variables, `quiz:export` and `quiz_eval` in
  `apps/api/README.md` and `apps/worker/README.md`, with a ready-to-copy block for
  `.env.example`. **OWNER** adds it to `apps/api/.env.example` and to the deployment files if
  they list variables one by one.
- [X] T079 Run all checks of `quickstart.md` §2 and compare with `baseline.md`; existing
  dictation tests pass with no change of expected behaviour (SC-007).
- [X] T080 Security review of `apps/api/src/quiz/`, `apps/api/src/ingest/` and
  `apps/web/src/features/quiz/` (agent `speckit:security-auditor`): answer leakage before submit,
  per-user scoping of tries, reports and tabs, staff routes on library lessons only, untrusted
  worker data. Fix findings.
- [ ] T081 Run `quickstart.md` §4 manual checks 1–11 on the local stack and record the results in
  `specs/007-listening-comprehension/baseline.md`.
- [ ] T082 **OWNER** release, following `quickstart.md` §1: back up, migrate, deploy api and web
  with `QUIZ_ENABLED=false`, then the worker; set `QUIZ_ENABLED=true` only after T033 passes.
  The backfill of about 118 lessons takes about 3 days at 50 jobs a day.

---

## Dependencies & Execution Order

```text
Phase 1 ─▶ Phase 2 ─▶ US2 (Phase 3) ─▶ US1 (Phase 4) ─┬─▶ US3 (Phase 5) ─┐
                                                      ├─▶ US4 (Phase 6) ─┼─▶ Phase 8
                                                      └─▶ US5 (Phase 7) ─┘
T033 (owner review) blocks only T082's QUIZ_ENABLED=true
```

- US1 can be built on seeded quiz rows; a real run needs US2.
- US3, US4 and US5 do not depend on each other. They share `quiz.service.ts`, `QuizPanel.tsx`
  and `ResultView.tsx`, so do not run their tasks on those files at the same time.
- Inside a phase: tests, then pure logic, then services, then routes, then screens.
- T034 comes before T047 and T053.

## Parallel Examples

```text
Phase 2:  T006 (config) · T007 (ingest schema)
US2:      T011 · T012 · T013 · T014 · T015 (tests), then worker (T016–T022) beside api (T023–T029)
US1:      T035 · T036 · T037 · T038 · T039 (tests); T040 · T041; T046 · T048 · T049
US3:      T056 · T057
US5:      T066 · T067
Phase 8:  T077 · T078
```

## Implementation Strategy

**MVP** = Phase 1, 2, US2 and US1 (T001–T055). Stop and check: the owner review (T033) tells
whether the questions are good enough; the MVP checkpoint tells whether the flow is usable.

**Then** add US3, US4 and US5 one at a time, each tested on its own. US5 should be done before
the feature is switched on for the library, so bad questions can be removed.

**Release** with the feature off, and switch it on when the review has passed. Rollback is
`QUIZ_ENABLED=false`.

Commit after each task or small group, only when the owner asks for commits.
