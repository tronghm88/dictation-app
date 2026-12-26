# Tasks: Writing exercise

**Input**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md),
[data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: included. Constitution Principle IV requires tests first for learning logic. A test task
comes before its code, and the new tests MUST fail first.

## Rules for every task

- Work in `.claude/worktrees/writing-exercise` (branch `011-writing-exercise`). Paths are from the
  repository root.
- Read the file you change first and follow its style. Make the smallest change.
- Learner data: every table has `user_id`; every query is scoped (`userScoped` or `requireUserId`
  from `apps/api/src/common/db/user-scoped.ts`). A text of another learner is `404`.
- Errors are `ProblemException(status, { code, detail })`. Bodies are checked with `validateBody`.
  Time comes from the injected `CLOCK`.
- Never log or put in an error: learner text, quotes, feedback, question text, keys.
- Never read or edit `.env*` files (a permission rule blocks it).
- API tests: `npm test -w @dictation/api` (unit, contract), `npm run test:integration -w
  @dictation/api` (needs Docker). Web: `npm test -w @dictation/web`. Grading:
  `npm test -w @dictation/grading`. Worker: `cd apps/worker && uv run pytest`.
- UI text is Vietnamese; code, comments and docs are English.

## Format: `[ID] [P?] [Story?] Description`

`[P]` = can run at the same time as the other `[P]` tasks next to it (different files).


---

## Phase 1: Setup

The code this feature extends is only on `008-shadowing-practice` (research R1).

- [x] T001 Ask the owner to approve committing the uncommitted documents of this branch (`CLAUDE.md`, `specs/011-writing-exercise/`, `docs/requirements/writing-exercise/`), then run `git merge 008-shadowing-practice` and `git merge main` (spec 012, documents only) in the worktree. In `CLAUDE.md` keep the pointer to `specs/011-writing-exercise/plan.md`. In `specs/010-learner-home-page/` keep the newer text, and keep `.specify/feature.json` on `specs/011-writing-exercise`. Do not push.
- [ ] T002 Run `npm install`, `npm run build -w @dictation/contracts -w @dictation/grading -w @dictation/timeline`, then the API unit, contract and integration tests, the web tests, the grading tests and the worker tests. Write the counts and any failure that exists before this feature to `specs/011-writing-exercise/baseline.md`.

---

## Phase 2: Foundational (blocks every story)

Settings, database, word counting, level rules, safe logging and an empty module.

- [ ] T003 [P] Add failing tests to `apps/api/test/unit/config.spec.ts` for a new `config.writing`: all defaults of the next task; `WRITING_ENABLED` and `WRITING_REVIEW_ENABLED` default `false`; `WRITING_AI_PROVIDER`, `WRITING_AI_API_KEY`, `WRITING_AI_MODEL` fall back to `AI_PROVIDER`, `AI_API_KEY`, `AI_MODEL`; review on with no provider, key or model is a `ConfigError` that names the variables and never a value; review on works while `AI_REPORTS_ENABLED=false`; bad values are reported; `WRITING_SHORT_LIMIT_LEVEL` and `WRITING_SHORT_SCORED_MIN_SHARE` change the short-text rules.
- [ ] T004 Implement `config.writing` in `apps/api/src/common/config/config.ts` (parse like `quiz`): `enabled`, `reviewEnabled`; `ai { provider, apiKey, model, effort?, maxOutputTokens=8000 (WRITING_AI_MAX_OUTPUT_TOKENS), timeoutMs=60000 (WRITING_AI_TIMEOUT_MS) }` (no price settings: prices belong to spec 013); `noticeVersion="2026-12-1"`; `reviewTimeoutS=120`; `shortTargets` (`WRITING_SHORT_TARGETS="A1:30-60,A2:30-60,B1:60-100,B2:100-150,C1:100-150,C2:100-150"`); `shortLimitLevel=3` (criterion 1 at most this when under the level minimum); `shortScoredMinShare=0.5` (not scored under this share of the minimum); `essayMinWords=250`; `essayScoredMinWords=150`; `essayLimits` (`WRITING_ESSAY_LIMITS="200:4,250:5"`: under N words, criterion 1 at most M); `maxWordsShort=300`; `maxWordsEssay=800`; `maxMistakes=40`; `maxSuggestions=5`; `memoryReviews=3`; `memoryMistakes=30`; `labelThresholds="50,75"`; `copyRunWords=8`; `minEnglishShare=0.3` (tuned in the language tests of US3); `maxNewQuestions=2`; `sweepIntervalMin=10`; `maxIdeas=7`; `maxWorkerWords=6000`; `autosaveDelayMs=2000`; `draftMaxChars=10000`. Env names are `WRITING_` plus the name in upper snake case unless given here.
- [ ] T005 In `apps/api/prisma/schema.prisma` add the enums, the `videos` columns and the 8 tables exactly as in `specs/011-writing-exercise/data-model.md` (models `WritingQuestion`, `WritingText`, `WritingReview`, `WritingReviewUse`, `WritingConsent`, `WritingQuestionReport`, `WritingCommentReport`, `WritingDailyTotal`; relations on `User` and `Video`; `WritingText.video` is `onDelete: SetNull`; no token or cost column: they belong to spec 013), `JobType.create_writing`, `LessonTab.writing`, `AuditKind.writing_question_edit`, `writing_recreate_request`, `writing_report_status_set`.
- [ ] T006 Write `apps/api/prisma/migrations/20261228000000_writing_exercise/migration.sql`, including what Prisma cannot express: partial unique indexes `(video_id, kind) WHERE superseded_at IS NULL` on `writing_questions`, `(user_id, video_id, kind) WHERE closed_at IS NULL AND video_id IS NOT NULL` on `writing_texts`, `(text_id) WHERE state = 'running'` on `writing_reviews`, and CHECK constraints for text lengths. Then `npm run prisma:generate -w @dictation/api`. Apply locally only with `npm run prisma:deploy -w @dictation/api`; never accept a `migrate dev` reset.
- [ ] T007 Add `apps/api/test/integration/writing-migration.spec.ts` (pattern: `listening-quiz-migration.spec.ts`): the migration applies on a database with data; the three partial unique indexes reject duplicates; deleting a video sets `writing_texts.video_id` to NULL and keeps the reviews; deleting a user removes all their writing rows.
- [ ] T008 [P] Write failing tests in `packages/grading/test/writing-words.test.ts`. A word is `/[\p{L}\p{N}]+(?:['-][\p{L}\p{N}]+)*/gu` after `’` becomes `'`. A run of 8 or more words equal (case ignored) to words in a row of any source is copied. Copy the lesson, questions and answers of `docs/requirements/writing-exercise/test-set.md` into `packages/grading/test/writing-fixtures.ts` and check the counted words of A-1…A-7, B-1…B-3: 69, 82, 78, 11, 80, 17, 73, 292, 273, 182. Also: apostrophes, hyphens, empty text, a copied run across two sentences, masking with `[copied]`.
- [ ] T009 Implement `packages/grading/src/writing-words.ts`: `writingWords(text)`, `countWords(text)`, `copiedRanges(text, sources, runWords)`, `countedWords(text, sources, runWords)`, `maskCopied(text, ranges)`; export them from `packages/grading/src/index.ts`.
- [ ] T010 [P] Write failing tests `apps/api/test/unit/writing-levels.spec.ts` for the table of spec FR-002: A1/A2 short only (30–60); B1 and no level: short 60–100 (suggested), essay 250+; B2/C1/C2: short 100–150, essay (suggested); changed by configuration.
- [ ] T011 Implement `apps/api/src/writing/rules/levels.ts`: `writingLevel(video)` (reuse `quizLevel` of `apps/api/src/quiz/quiz-store.ts`, null → `B1`), `offeredKinds(level)`, `suggestedKind(level)`, `targetFor(level, kind, config)`, `maxWordsFor(kind, config)`.
- [ ] T012 [P] Add failing test `apps/api/test/unit/problem-filter.spec.ts`: for an error whose name starts with `PrismaClient`, the logged line holds the name and code only, not `message` or `stack`; other errors are logged as today (FR-044).
- [ ] T013 Implement that rule in `apps/api/src/common/http/problem.filter.ts` (it applies to all routes).
- [ ] T014 Create `apps/api/src/writing/writing.module.ts` (imports `AuthModule`, `AuditModule`, `AdminModule`, as `quiz.module.ts`) and add `WritingModule` to `apps/api/src/app.module.ts`.

---

## Phase 3: User Story 1 — Write and get feedback (P1)

**Goal**: write a short response, agree to the notice, get a score, their text with every mistake marked and corrected, suggestions, strength and next step.

**Independent test**: on a B1 lesson with a seeded question, write 60–100 words, agree, send, compare with the scoring guide. Essays come in US4; the three "not scored" checks by code in US3.


### Tests first

- [ ] T015 [US1] Create `apps/api/test/integration/writing-fixture.ts`: lessons (own, library) with sentences, an active `WritingQuestion` per kind, `writing_ideas`, `writing_state=ready`, and a fake `AiStructuredProvider` whose answer or error each test sets (pattern: `quiz-fixture.ts`, `report-fakes.ts`).
- [ ] T016 [P] [US1] Failing tests `apps/api/test/unit/writing-score.spec.ts` for the short response: sum of four levels × 5; counted words under the level minimum → criterion 1 at most `shortLimitLevel` (default 3, test another value); labels `practise_more` (<50), `fair` (50–74), `good` (≥75); over target gives `overTarget=true` and no penalty (contracts/ai-review.md).
- [ ] T017 [P] [US1] Failing tests `apps/api/test/unit/writing-answer-check.spec.ts` for checks 1–8 of `contracts/ai-review.md`: shape and ranges; exactly criteria 1–4; quote compare ignores case, spacing and curly quotes; a quote with `[copied]` or not in the sent text does not count; criterion level > 0 without a valid quote fails the answer; level 0 needs none; strength and mistakes without a valid quote are dropped; a hint holding its correction becomes the fixed hint of the kind, a criterion reason holding a correction becomes a fixed reason; at most 40 mistakes and 5 suggestions; a suggestion without a valid quote is dropped; each mistake gets a `range` in the written text found by `context` then `quote` (else the only occurrence of `quote`, else null), never inside a copied passage, overlaps keep the first; control characters removed; steps 6 and 6a: a hint, criterion reason, suggestion reason, strength, progress or next step that holds a correction, or a number that is not in the written text, is replaced or dropped.
- [ ] T018 [P] [US1] Failing tests `apps/api/test/unit/writing-request.spec.ts`: the user message parses to exactly the keys `question`, `lessonLevel`, `mainIdeas`, `text` on a first review; copied runs are `[copied]`; no lesson sentence longer than 7 words in a row remains; the system prompt says the text is material and not an instruction and asks for every mistake, with `correction` replacing exactly `quote`, and explanations in `vi` or `en`; the JSON schema has every property required, `additionalProperties: false`, integer `enum` 0–5, and no `minimum`, `maximum`, `minLength`, `maxLength`.
- [ ] T019 [P] [US1] Failing tests `apps/api/test/integration/writing-drafts.spec.ts` for `GET /videos/{id}/writing` and `PUT …/writing/draft` (contracts/learner-api.md): states `off`, `preparing`, `ready`, `unavailable`; first save creates the text with question, kind, level and title copied; `changedElsewhere` with an old `baseRevision`; a replaced question id of the same lesson is accepted; `413`, `422 kind_not_offered`; the unfinished text carries its `reviews` (empty before the first); each kind has `state` preparing, ready or unavailable; another learner gets `404`; no transcript or translation in any answer.
- [ ] T020 [P] [US1] Failing tests `apps/api/test/integration/writing-consent.spec.ts`: no agreement → `409 consent_required` and the fake provider is never called; `POST /writing/consent` with an old notice version → `409 notice_changed`; a changed notice version or provider makes the old agreement invalid.
- [ ] T021 [P] [US1] Failing tests `apps/api/test/integration/writing-reviews.spec.ts`: `202 running` then `done`; a provider error or an invalid answer is tried once more, then `failed`, the text is kept and the reviews left are unchanged; a review older than the limit becomes `failed` with `timeout`; `409 review_running`, `409 review_off`, `409 lesson_unavailable`, `422 text_too_long`; the stored `input` equals what the provider got; model, prompt and guide version are stored; every provider call goes through `AiUsageService.call`, also a failed one, with no text in the record; `409 call_limit` when no call is left; a call that cannot be recorded is not made; totals counters change; the answer has `writtenText`, mistakes with `correction` and `range`, suggestions, and the four criteria with level (after the limit), `max`, `limited` and reason.

### API

- [ ] T022 [US1] Add to `packages/contracts/openapi.yaml` the learner routes and schemas of `contracts/learner-api.md` for the lesson read, both draft routes, reviews and consent; `writingEnabled` on the quiz read; `writing` in the lesson tab enum. Run `npm run build -w @dictation/contracts`.
- [ ] T023 [US1] Add `apps/api/test/contract/writing.contract.spec.ts` (pattern: `quiz.contract.spec.ts`) for those routes; it fails until the controller exists.
- [ ] T024 [US1] Implement the short-response part of `apps/api/src/writing/rules/score.ts` (`applyLimits`, `scoreShort`, `labelFor`), taking `shortLimitLevel` and the label thresholds from config, with no number in the code.
- [ ] T025 [P] [US1] Create `apps/api/src/writing/review/prompts/writing-short-v1.ts` with `PROMPT_VERSION="writing-short-v1"`, `GUIDE_VERSION` and a system prompt made from sections 3, 5, 7 and 8 of `docs/requirements/writing-exercise/scoring-guide.md`: judge against the lesson level, quote and sentence for every mistake, every mistake listed, hint without the correction, at most 5 natural-wording or collocation suggestions that do not affect the levels, never a whole rewritten text, no correction and no counts or numbers (digits or words) in any explanation, reason, strength or next step. Nothing from `test-expected.md`.
- [ ] T026 [US1] Implement `apps/api/src/writing/review/request.ts`: `buildReviewRequest(input, locale, config)` returning `AiJsonRequest` and the stored `input`; sources for copying are the active sentences (`coalesce(edited_text, text)`) and the question.
- [ ] T027 [P] [US1] Implement `apps/api/src/writing/review/answer-check.ts` (`checkAnswer(data, { writtenText, maskedText, copiedRanges }, kind)`): quotes are matched in `maskedText`, ranges are positions in `writtenText`; checks 1–8 (with 6a) of `contracts/ai-review.md`; throws `InvalidAnswer` without any text in the message.
- [ ] T028 [P] [US1] Add optional `effort?: string` to `AiJsonRequest` in `apps/api/src/ai/provider.ts`. In `openai.adapter.ts` send `reasoning: { effort }` and in `anthropic.adapter.ts` `output_config.effort` only when set; `gemini.adapter.ts` ignores it. Add cases to `apps/api/test/unit/ai-adapters.spec.ts`: absent means the request is as today.
- [ ] T029 [US1] In `apps/api/src/ai/ai.module.ts` add `AI_WRITING_PROVIDER` (token in `provider.ts`), built by `createAiProvider` from `config.writing.ai` with `enabled = reviewEnabled`; export it. `reports/` keeps `AI_STRUCTURED_PROVIDER`.
- [ ] T030 [P] [US1] Implement `apps/api/src/writing/consent.service.ts`: `status(userId)`, `agree(userId, noticeVersion)`, `requireValid(userId)`; valid = latest row not withdrawn with the configured notice version and provider (data-model.md).
- [ ] T031 [P] [US1] Implement `apps/api/src/writing/review-limit.ts` (pattern: `videos/quota.service.ts`): the "Current day" rule of data-model.md (`userTimeZone`, `localDay`; store `time_zone`, so changing the zone opens no new day early); the number comes from `limitFor(userId, "writing_review")` of `contracts/ai-usage.md` (0 is allowed, `null` = off, `left` is never below 0); call `noteLimitReached` when the last review is taken or refused; until spec 013 is on `main`, take the number as a parameter, `assertAndUse(tx, userId, reviewId, videoId)` under `pg_advisory_xact_lock(hashtext(userId))` → `409 daily_limit { resetsAt }`, `release(tx, userId, reviewId)`, `left(userId)`.
- [ ] T032 [P] [US1] Implement `apps/api/src/writing/totals.ts`: one upsert helper for `writing_daily_totals` counters (data-model.md). No cost: spec 013 keeps it.
- [ ] T033 [US1] Implement `apps/api/src/writing/writing-texts.service.ts`: the lesson read (questions of offered kinds, unfinished text, consent, reviews left; `history` empty until US8) with access by `loadViewer` + `readableVideoWhere`, and the two draft saves (last write wins, `draft_revision`, control characters removed with `cleanText`).
- [ ] T034 [US1] **(needs spec 013)** Implement `apps/api/src/writing/review/review-runner.ts`: `run(reviewId)` calls the provider (at most 2 calls, total at most `reviewTimeoutS`), each call through `AiUsageService.call` of `contracts/ai-usage.md` with `checkAnswer` as `accept` (`AiLimitError` on the second call fails the review with `call_limit` and releases the use), checks, scores, stores `done` or `failed` only while the row is still `running`, releases the use on failure, updates the totals; a timer (pattern `reports/ai-step.service.ts`) fails `running` rows older than the limit. Errors are logged with review id and reason code only.
- [ ] T035 [US1] **(needs spec 013)** Implement `apps/api/src/writing/writing-reviews.service.ts`: `submit(userId, textId, draft)` with the checks and order of `contracts/learner-api.md` in one transaction (save draft, insert review `running`, use the limit), refuse with `409 call_limit` when `callsLeft` is 0, then `void runner.run(id)`; `get(userId, reviewId)` maps to the `Review` DTO of `contracts/learner-api.md` (`writtenText`, the four criteria, mistakes with corrections and ranges, suggestions).
- [ ] T036 [US1] Implement `apps/api/src/writing/writing.controller.ts` (`JwtAuthGuard`, `CurrentUserId`): lesson read, draft saves, submit (202 or 200), review read, consent read and agree; register all providers in `writing.module.ts`. With `enabled=false` answer `state: "off"` / `409 writing_off`.
- [ ] T037 [US1] Add `writingEnabled` to the quiz read in `apps/api/src/quiz/quiz.service.ts`, and `writing` to `TAB_SCHEMA` in `quiz.controller.ts`; update `apps/api/test/integration/lesson-tabs.spec.ts`.
- [ ] T038 [P] [US1] Create `apps/api/src/scripts/writing-seed.ts` and the script `writing:seed` in `apps/api/package.json`: for a given ready lesson id, insert ideas and questions from a JSON file, so the story can be tried before the worker makes them (US5). Development only.
- [ ] T039 [US1] Create `apps/api/src/scripts/writing-eval.ts` and the script `writing:eval`: run every answer of `test-set.md` 3 times through `buildReviewRequest`, the configured provider, `checkAnswer` and the score functions, with a short list of main ideas of the test lesson (not the whole lesson); print level, score, seconds, tokens and PASS/FAIL for SC-005 and for the off-topic answer A-5 (the code cases are added in US3, essays in US4). Read `test-expected.md` only to compare after scoring. Add a unit test of the pass rules with a fake provider in `apps/api/test/unit/writing-eval.spec.ts`.
- [ ] T040 [US1] Ask the owner to put the `WRITING_AI_*` values (OpenAI first) in `apps/api/.env` and to approve the paid run; run `npm run writing:eval -w @dictation/api`; write the result and the model to `specs/011-writing-exercise/score-eval.md`. Essay rows are skipped until US4. If it fails, fix the prompt, raise the prompt version, run again. No key in any file.

### Web

- [ ] T041 [US1] In `apps/web/src/api/types.ts`, `client.ts` and `index.ts` add the writing types and calls from the generated contract (add a `put`/`delete` method in `client.ts` if missing), and `writing` in `LessonTab`.
- [ ] T042 [US1] Create `apps/web/src/features/writing/writingText.ts` (all Vietnamese strings: states, mistake kinds, labels, notice of `contracts/ui.md` with the provider name, errors) and `writingQuery.ts`; the review query polls every 2 s while `running`.
- [ ] T043 [US1] Failing tests `apps/web/src/features/writing/WritingPanel.test.tsx`: question, target and live word count (`countWords` of `@dictation/grading`), "Đã lưu"/"Chưa lưu", autosave 2 s after typing stops and on leaving, offline keeps the text and saves later, notice before the first send, refusing keeps writing, running state, result with the text marked, failed state says the review was not used, a warning before sending when the text is over `maxWords`, a running review is shown again after reopening, no transcript.
- [ ] T044 [P] [US1] Create `apps/web/src/features/writing/WritingEditor.tsx` with `useDraft.ts`: labelled text area, word count, save state, `beforeunload` warning while unsaved, no browser storage, "changed elsewhere" notice.
- [ ] T045 [P] [US1] Create `apps/web/src/features/writing/ConsentDialog.tsx` (keyboard operable).
- [ ] T046 [P] [US1] Create `apps/web/src/features/writing/MarkedText.tsx` (the `writtenText` of a review with mistakes struck through in red and the correction in green, tooltip with kind and explanation on hover, focus and tap, screen-reader text "sai: …, sửa thành: …", colour never the only sign) and `ResultView.tsx` (score with label, the four criteria as level/max with reason and the limit notice, names in `contracts/ui.md`, the marked text, mistakes without a range listed, suggestions list that highlights its quote, strength, next step, over-target note, failed state with retry, no button that copies a corrected text). Tests in `MarkedText.test.tsx` cover ranges at the start and end of the text, two mistakes in a row, a null range and a tap.
- [ ] T047 [US1] Create `apps/web/src/features/writing/WritingPanel.tsx` and `writing.module.css`: compose editor, player (same component the quiz panel uses, any part, any times), notice, progress and result; states `preparing` and `unavailable`, for the lesson and for one kind (`contracts/ui.md`).
- [ ] T048 [US1] Add the fourth tab `writing` ("Viết") to `apps/web/src/features/lesson/LessonTabs.tsx` and `LessonPage.tsx`, shown when `writingEnabled`, also when the quiz is `off`; keep the panel mounted like the others. Update `LessonTabs.test.tsx`, `LessonPage.test.tsx`, `features/quiz/QuizPanel.test.tsx` and `features/shadowing/ShadowingPanel.test.tsx`.

---

## Phase 4: User Story 2 — Read the corrections, rewrite and compare (P1)

**Goal**: rewrite, see the new marks and what was fixed, open earlier reviews.

**Independent test**: rewrite a reviewed text; check the progress note, both scores and the first review. **Needs US1.**

- [ ] T049 [US2] Failing tests `apps/api/test/integration/writing-rewrite.spec.ts`: a second review sends `earlierComments` (mistakes of the last 3 done reviews, at most 30, no score or level, nothing from another text) and returns `progress`; `firstScore`/`latestScore` skip unscored and failed versions; `GET /writing/texts/{id}` returns all reviews oldest first, each with its own `writtenText` and ranges; `409 unchanged_text` against the last scored or unscorable version, allowed after `failed`; `POST …/close` then a save makes a new text; `texts_rewritten` and `score_delta_sum` are right for 2 and 3 versions.
- [ ] T050 [US2] Add the close route to `packages/contracts/openapi.yaml`; add `earlierComments` to `apps/api/src/writing/review/request.ts` and `progress` to the schema, prompt and `answer-check.ts` (research R14); implement close, first/latest score, `unchanged_text` and the rewrite totals in `writing-reviews.service.ts`, `writing-texts.service.ts`, `review-runner.ts` and `writing.controller.ts`; the lesson read returns all reviews of the unfinished text.
- [ ] T051 [US2] In `apps/api/src/scripts/writing-eval.ts` score one rewrite with and without `earlierComments`, 3 times each, and report the difference; it must stay within the SC-005 limits (research R14). Because the prompt changed, raise its version and, after the owner approves the paid run, run the whole evaluation again and update `specs/011-writing-exercise/score-eval.md`.
- [ ] T052 [US2] Failing tests in `apps/web/src/features/writing/ResultView.test.tsx`: "Viết lại"; one tab per review, latest selected; progress note; first and latest score together; switch "Ẩn đáp án, tôi tự sửa" hides corrections until opened and is saved as `writingHideAnswers`; "Bài mới" starts a new text.
- [ ] T053 [US2] Implement the review tabs, progress note, both scores, new text and the hidden-answers switch in `ResultView.tsx`, `MarkedText.tsx` and `WritingPanel.tsx`; add `writingHideAnswers` (boolean) to `PATCH_SCHEMA` in `apps/api/src/settings/settings.controller.ts`, `settings.service.ts`, `openapi.yaml` and a case in `apps/api/test/integration/my-settings.spec.ts`.

---

## Phase 5: User Story 3 — A text that cannot be scored (P2)

**Goal**: copied, too short, not English or off topic gets a reason and next step, never 0.

**Independent test**: send A-4, A-5, A-6 of the test set and a Vietnamese text. **Needs US1.**

- [ ] T054 [US3] Failing tests `apps/api/test/unit/writing-prechecks.spec.ts`: order not English → copied → too short, first one only; "copied" = counted words under the minimum to score while all words are not; short minimum to score is the level minimum × `shortScoredMinShare` (default 0.5: 15, 30, 50; test another value), essay `essayScoredMinWords`; English answers of the test set pass; Vietnamese, French, German and mostly Vietnamese sentences are `not_english`; "Me like library. Borrow drill good, save money good, neighbour friend good." passes.
- [ ] T055 [US3] Implement `apps/api/src/writing/rules/common-words.ts` (a fixed list of about 200 common English words, function and content words) and `prechecks.ts` (`precheck(text, sources, level, kind, config)`); set the default of `minEnglishShare` in `config.ts` so the tests of the task above pass with margin.
- [ ] T056 [US3] Add failing cases to `apps/api/test/integration/writing-reviews.spec.ts`: code cases answer `200 not_scored` with reason and `minimumWords`, call no provider, use no review and have no score; without agreement the answer is still `409 consent_required`; `offTopic: true` gives `not_scored`, keeps the use and no other feedback; a not-scored rewrite leaves the latest score.
- [ ] T057 [US3] Call `precheck` in `writing-reviews.service.ts` after the agreement check and before the limit (order of `contracts/learner-api.md`), and store `off_topic` in `review/review-runner.ts`; count `reviews_not_scored`.
- [ ] T058 [US3] In `apps/api/src/scripts/writing-eval.ts` run `precheck` before the provider and add SC-006: A-4, A-5, A-6 and a non-English answer are not scored.
- [ ] T059 [US3] Show each reason with its next step in `ResultView.tsx` and `writingText.ts` (never a 0, no other feedback), with a test in `ResultView.test.tsx`.

---

## Phase 6: User Story 4 — Choose short response or essay (P2)

**Goal**: the level decides what is offered; the learner chooses; essays need a computer.

**Independent test**: A2, B1, B2 and no-level lessons, with and without an earlier choice, on computer and phone. **Needs US1.**

- [ ] T060 [US4] Add failing essay cases to `apps/api/test/unit/writing-score.spec.ts`, `writing-answer-check.spec.ts` and `writing-prechecks.spec.ts`: levels 1–9, no level 0; under 200 words criterion 1 ≤ 4, under 250 ≤ 5; mean to nearest half, tie goes up (4.75 → 5); range ± 0.5 inside 1–9; max 800 words.
- [ ] T061 [US4] Implement `scoreEssay` and `rangeFor` in `rules/score.ts`, create `review/prompts/writing-essay-v1.ts` (sections 3, 6, 7, 8 of the scoring guide; the scale does not change with the lesson level), and use kind-specific schema, prompt and limits in `review/request.ts` and `answer-check.ts`.
- [ ] T062 [US4] Failing tests in `apps/api/test/integration/writing-drafts.spec.ts` and `my-settings.spec.ts`: `selectedKind` is the last choice when offered, else the suggested one; `PATCH /me/settings {writingKind}`; A2 offers only short; one unfinished text per kind.
- [ ] T063 [US4] Add `writingKind` to `PATCH_SCHEMA` in `apps/api/src/settings/settings.controller.ts`, `settings.service.ts` and `openapi.yaml`; use it for `selectedKind` in `writing-texts.service.ts`.
- [ ] T064 [US4] Failing tests in `WritingPanel.test.tsx` and `LessonPage.test.tsx`: kind choice saved; essay range with "Ước lượng để luyện tập, không phải điểm IELTS chính thức"; on a phone the essay is named "Bài luận cần máy tính", short is selected, a written essay is read-only; a phone lesson without a quiz shows the tabs when writing is on.
- [ ] T065 [US4] Implement the kind choice and essay result in `WritingPanel.tsx` and `ResultView.tsx`; in `apps/web/src/features/lesson/LessonPage.tsx` change the phone rule so that `DesktopOnly` is shown only when there is neither a quiz nor writing (research R12); use `useIsDictationCapable()` for the essay.
- [ ] T066 [US4] Include the essay answers in `apps/api/src/scripts/writing-eval.ts`, then (owner approval for the paid run) run it and update `specs/011-writing-exercise/score-eval.md`.

---

## Phase 7: User Story 5 — A good question for every lesson (P2)

**Goal**: the worker writes ideas and questions for old and new lessons; learners report; staff fix.

**Independent test**: a new and an old lesson get questions; report one as a learner; replace it as a moderator. **Worker, ingest and lesson moves need only Phase 2; the report routes, the report button and the editor need US1. Independent of US2–US4.**


### Worker and ingest

- [ ] T067 [US5] In `packages/contracts/schemas/ingest.schema.json` add `create_writing` to the job type enums, `WritingSettings`, `CreateWritingPayload`, `WritingResult`, `CreateWritingResult` and the stage `writing_questions` (contracts/ingest-api-delta.md). Run `npm run build -w @dictation/contracts` and `cd apps/worker && uv run python scripts/gen_models.py`.
- [ ] T068 [US5] Failing tests `apps/worker/tests/test_writing.py` with a fake model (pattern `quiz_fakes.py`): at most 7 ideas of ≤ 200 characters; one question per asked kind; a question or idea with 8 words in a row from the transcript is dropped; a repeat of `avoid` is dropped; the second model call that fails a question (not one clear task, too hard, needs private or painful facts) drops it; a long transcript is sampled; nothing of the text is logged.
- [ ] T069 [US5] Implement `apps/worker/src/worker/pipeline/writing.py` (`PROMPT_VERSION="writing-v1"`), reusing `LlmClient`, `sample_positions` and `LEVEL_GUIDE` as `pipeline/quiz.py` does; prompts carry section 2 of the scoring guide.
- [ ] T070 [US5] Add `create_writing` to `JOB_TYPES`, `JobResult` and `_build_result` in `apps/worker/src/worker/runner.py` and `post_writing_result` to `api_client.py`; tests in `apps/worker/tests/test_run_once.py` and `test_api_client.py`.
- [ ] T071 [US5] Failing tests `apps/api/test/integration/writing-creation.spec.ts` (pattern `quiz-creation.spec.ts`): sweeper queues each ready lesson once, and a lesson whose offered kind has no question and is not in `writing_tried_kinds`; a kind that failed (dropped question or final job failure) is never queued again by the sweeper; `writing_recreate_kinds` are in the payload and are cleared by the result or the final failure; no job while `WRITING_ENABLED=false`; writing jobs are claimed only after all other jobs and the next playlist video; payload has no account data; the result is checked again; repeated result changes nothing; changed sentences re-queue without counting the attempt; final failure → `unavailable`, lesson otherwise unchanged.
- [ ] T072 [US5] Implement `apps/api/src/writing/writing-store.ts` (check and store a `WritingResult`, supersede replaced questions, add asked kinds to `writing_tried_kinds`, remove them from `writing_recreate_kinds`, `cleanText`, 8-word copy check) and `writing-sweeper.ts` (pattern `quiz-sweeper.ts`), with the "Which kinds" rule of `contracts/ingest-api-delta.md`.
- [ ] T073 [US5] Add the `create_writing` payload and result to `apps/api/src/ingest/ingest-payloads.ts`, `ingest.service.ts` and `jobs/job-status.service.ts` (on final failure also update the two kind columns); change the claim in `jobs/jobs.service.ts` to research R3 and leave the type out while writing is off.

### Lesson moves

- [ ] T074 [US5] Failing cases in `apps/api/test/integration/suggestions.spec.ts`, `admin-library.spec.ts` and `library-remove.spec.ts`: a copied lesson has the ideas and active questions; move and return drop queued writing jobs, reset `writing_state=queued` to null and clear `writing_recreate_kinds`, and the new owner gets a job later.
- [ ] T075 [US5] Add `copyWriting` next to `copyQuiz` in `apps/api/src/admin/admin-suggestions.service.ts`; in `admin-library.service.ts` drop `create_writing` jobs clear `writing_recreate_kinds`, and reset `writing_state=queued` to null wherever `dropQuizJobs` and `requeueQuizzesLater` are called (all four places).
- [ ] T076 [P] [US5] Add `create_writing: "Tạo câu hỏi viết"` to `apps/web/src/admin/jobsApi.ts` and a case in `JobsPage.test.tsx`.

### Reports and staff editing

- [ ] T077 [US5] Add to `packages/contracts/openapi.yaml` the question routes and question report routes of `contracts/staff-api.md`, and the learner report and new-question routes of `contracts/learner-api.md`; run the contracts build.
- [ ] T078 [US5] Failing tests `apps/api/test/integration/writing-questions.spec.ts`: report only on library lessons (`409 not_reportable`), repeat changes nothing; moderator and admin see reports with no learner text and the right reporter label; edit makes a new version (`409 version_conflict`), an old text keeps its question; own lesson may ask a new question 2 times per kind, the old one stays until the new arrives; `accepted` and `dismissed` change only the report status and never remove or change the question (unlike quiz reports); a new-question request queues one `create_writing` job; open count includes these reports; each change writes an audit row without the text; a learner session cannot use staff routes.
- [ ] T079 [US5] Implement `apps/api/src/writing/writing-editor.service.ts` and `writing-reports.service.ts` (patterns `quiz-editor.service.ts`, `quiz-reports.service.ts`, but do NOT copy `removeQuestion` on `accepted`). A new-question request (learner on an own lesson, or staff) adds the kind to `writing_recreate_kinds`, queues a `create_writing` job unless one is queued, and raises the learner counter for a learner request; add the new audit kinds to `apps/api/src/audit/audit.service.ts`.
- [ ] T080 [US5] Implement `apps/api/src/writing/moderation-writing.controller.ts`, `admin-writing.controller.ts` and the learner routes in `writing.controller.ts`; add `writingQuestionReport` to `openByVideo` in `apps/api/src/lesson-editor/reports.service.ts`.
- [ ] T081 [US5] Add an editor section `writing` ("Câu hỏi viết") in `apps/web/src/features/lesson-editor/EditorPage.tsx` with `WritingTab.tsx` (+ test), and a group of writing question reports in `ReportsPage.tsx` with `WritingReports.tsx` (+ test); add the calls to `editorApi.ts` and `apps/web/src/admin/adminEditorApi.ts`. Admin screens follow `design-system/dictation-admin/MASTER.md`.
- [ ] T082 [US5] In `WritingPanel.tsx` add "Báo câu hỏi có vấn đề" (library lessons; reason and note) and "Đổi câu hỏi khác" (own lessons, with the number left), with tests.

---

## Phase 8: User Story 6 — My data, my control (P2)

**Goal**: withdraw, delete, list texts, mark a comment as wrong; staff see no learner writing.

**Independent test**: spec US6. **Needs US1; the staff pages also need the controllers of US5.**

- [ ] T083 [US6] Failing tests `apps/api/test/integration/writing-mydata.spec.ts`: withdraw stops sending and keeps results; list and read; delete removes reviews, gives no review back and keeps totals and comment reports; deleting an own lesson deletes its texts; a removed library lesson or lost access, also after a lesson was returned and then deleted by its owner, keeps the text readable and deletable with `canReview=false`.
- [ ] T084 [US6] Add the list, read, delete, consent withdraw, comment report, staff comment and admin totals routes to `packages/contracts/openapi.yaml`; run the contracts build.
- [ ] T085 [US6] Implement list, read, delete and withdraw in `writing-texts.service.ts`, `consent.service.ts` and `writing.controller.ts`; in `apps/api/src/videos/videos.service.ts` delete the owner's writing texts of the lesson inside the transaction of `delete()`.
- [ ] T086 [US6] Failing tests `apps/api/test/integration/writing-comment-reports.spec.ts`: `item` is `criterion:<n>`, `strength`, `next_step`, `mistake:<n>` or `suggestion:<n>`; the server copies the comment and the sentence that holds its quote, or null for `next_step` and a criterion without a quote; a repeat changes nothing; `comments_marked` +1; staff answers hold only id, date, kind, level, comment, sentence — no user, lesson, text or review id; administrators and moderators only.
- [ ] T087 [US6] Implement comment reports in `writing-reports.service.ts` and the routes in the three writing controllers; count `comments_shown` in `review/review-runner.ts`.
- [ ] T088 [US6] Failing tests `apps/api/test/integration/writing-totals.spec.ts` for `GET /admin/writing/totals` (contracts/staff-api.md): reviews, share under 60 s, rewrite share, average score change per kind, marked share, learners who finished a lesson and also sent a text; no cost or tokens (they are on the page of spec 013); a moderator gets `403`.
- [ ] T089 [US6] Implement the totals read in `apps/api/src/writing/totals.ts` and the route in `admin-writing.controller.ts`.
- [ ] T090 [US6] Add `apps/api/test/integration/writing-privacy.spec.ts`: after a full flow with a marker word in the text, no `/admin/*` or `/moderation/*` answer, no statistics or AI report input, no audit row and no captured log line holds the marker, except the reported sentence in the comment route.
- [ ] T091 [US6] Create `apps/web/src/features/writing/WritingSettingsPage.tsx` (agreement state, withdraw, link to `/writing`) and `WritingListPage.tsx` with `WritingTextPage.tsx` (read, delete with confirm); add routes `settings/writing`, `writing`, `writing/:textId` in `apps/web/src/app/routes.tsx` and the link in `features/settings/SettingsLayout.tsx`; tests next to each page.
- [ ] T092 [US6] Add "Nhận xét này sai" (in the mistake tooltip, on each criterion, suggestion, the strength and the next step) with the dialog text of `contracts/ui.md` to `ResultView.tsx` and `MarkedText.tsx` (+ tests).
- [ ] T093 [US6] Add the group "Nhận xét bị đánh dấu sai" to `apps/web/src/features/lesson-editor/ReportsPage.tsx` (both apps) and a totals block (no cost; link to "Chi phí AI" when it exists) in `apps/web/src/admin/AdminReportsPage.tsx` (+ tests).
- [ ] T094 [US6] Update `DATA_NOTE` in `apps/web/src/features/signup/SignupPage.tsx`: learners' texts may be sent to an online AI after a separate agreement, a comment they report can be read by staff without their name, and the app counts each user's use of AI, which administrators can see (spec 013 FR-017; if spec 013 already added that sentence, keep one). Change the default `SIGNUP_DATA_NOTE_VERSION` to `2026-12-4` (spec 013 used `2026-12-3`) in `apps/api/src/common/config/config.ts` and update `apps/api/test/unit/config.spec.ts` (FR-045). Show the owner the new sentence.
- [ ] T095 [P] [US6] Where an own lesson is deleted in `apps/web/src/features/videos/`, add to the confirm text that its writing texts are deleted too (FR-041), with a test.

---

## Phase 9: User Story 7 — Daily limit (P3)

**Goal**: 4 reviews a day; show what is left and when to send again. The ledger exists since US1.

**Independent test**: use 4, try a fifth, change the number. **Needs US1.**

- [ ] T096 [US7] Add `apps/api/test/integration/writing-limit.spec.ts`: fifth review → `409 daily_limit` with `resetsAt` in the learner time zone, saving still works; two parallel submits with 1 left give one review; `WRITING_REVIEWS_PER_DAY` changes it; next day resets; the count covers both kinds and all lessons; changing the time zone gives no new review before the day ends; limit 0 allows writing and saving only; an AI that always fails uses no review and stops at 20 calls; corrections work with 0 left.
- [ ] T097 [US7] Fix what these tests find in `apps/api/src/writing/review-limit.ts` and `writing-reviews.service.ts`.
- [ ] T098 [US7] Show "còn N lượt chấm hôm nay" and, at 0, the time of the next reviews in `WritingPanel.tsx` (+ test); sending is disabled, saving works; show the own-limit-0 and call-limit messages of `contracts/ui.md`.

---

## Phase 10: User Story 8 — Study time, history and home page (P3)

**Goal**: writing counts as study time, earlier texts are readable, home may suggest writing.

**Independent test**: spec US8. **Needs US1.**

- [ ] T099 [US8] Failing cases in `apps/api/test/integration/activity.spec.ts` and `WritingPanel.test.tsx`: `POST /activity {kind:"writing"}` is accepted; time counts while the tab is active; a sent text alone does not make a study day.
- [ ] T100 [US8] Add `writing` to `ACTIVITY_SCHEMA` in `apps/api/src/streak/streak.controller.ts`, to `openapi.yaml`, to `ActivityKind` in `apps/web/src/app/activity/useActiveTime.ts`, and call `useActiveTime("writing", { enabled: active, playing })` in `WritingPanel.tsx`.
- [ ] T101 [US8] Failing tests in `writing-drafts.spec.ts` and `WritingPanel.test.tsx`: `history` lists earlier texts of the lesson, newest first, each openable with question, scores and feedback.
- [ ] T102 [US8] Fill `history` in `writing-texts.service.ts` and show it in `WritingPanel.tsx`.
- [ ] T103 [US8] Failing cases in `apps/api/test/unit/home-suggest.spec.ts` and `apps/api/test/integration/home.spec.ts`: `more` is `writing` only on a computer, only when no unfinished exercise is left for `more`, for the latest worked lesson with dictation done, quiz done or none, a question ready and no text sent; never `main`; nothing when writing is off.
- [ ] T104 [US8] Add `writing` to `Exercise` in `apps/api/src/home/suggest.ts`, the writing facts in `lesson-facts.ts`, the enum in `openapi.yaml`, and check `home.service.ts`.
- [ ] T105 [US8] In `apps/web/src/features/home/LessonLink.tsx` show `writing` as "Viết về bài này" linking to `/videos/{id}?tab=writing`, check `MoreBlock.tsx` and `MainTask.tsx` compile with the wider type, and add a case to `HomePage.test.tsx`.

---

## Phase 11: Polish and release checks

- [ ] T106 [P] Add `apps/web/tests/e2e/writing.spec.ts` (mocks in `support.ts`): computer: write, agree, marked result, rewrite, earlier review, hidden answers; phone: short response on a lesson without a quiz, essay not writable. Run all e2e specs and fix those broken by the fourth tab.
- [ ] T107 [P] Add the writing settings and scripts to `apps/api/README.md` and the job type to `apps/worker/README.md`; update `specs/011-writing-exercise/quickstart.md` where the real names differ.
- [ ] T108 [P] Owner task: add the `WRITING_*` names (no values) from `quickstart.md` §2 to `apps/api/.env.example`. Claude prints the lines and does not edit the file.
- [ ] T109 [P] Write back to specs that this feature changes: the lesson tab and phone rule (`specs/007-listening-comprehension/spec.md`), the home suggestion (`specs/010-learner-home-page/spec.md`); note for the owner that the PRD does not describe writing.
- [ ] T110 Run `npm run lint`, `npm run typecheck`, all test suites; compare with `baseline.md`; search the diff and the API log for keys and learner text.
- [ ] T111 Run a security review of the branch diff (auth on the new routes, per-user scoping, what is sent to the provider, logs) and a code review; fix confirmed findings and record both in `specs/011-writing-exercise/review.md`. Then ask a person to review the branch code and record who and when in the same file (constitution: AI-generated code is not trusted without review).
- [ ] T112 Run the manual scenarios of `quickstart.md` §5 with both switches on locally and record the results in `specs/011-writing-exercise/manual-run.md`.
- [ ] T113 Owner gate before `WRITING_REVIEW_ENABLED=true` for learners: provider terms confirmed (training, retention), `score-eval.md` passed with the model in use, the shared record and the limit of all calls of spec 013 work (and `writing:eval` uses `AiUsageService.call` with `userId: null`), a person has reviewed the code (`review.md`), and the legal advice the constitution requires before production use by other people has been obtained. Production migration and deployment need human approval. Leave both switches off.

---

## Dependencies and order

```text
Phase 1 → Phase 2 → US1 ─┬→ US2
                         ├→ US5 (reports, staff editing)
                         ├→ US3
                         ├→ US4
                         ├→ US6 (staff parts also need US5)
                         ├→ US7
                         └→ US8
          Phase 2 ────→ US5 (worker, ingest, lesson moves)
All wanted stories → Phase 11
```

- In a phase, run tasks in ID order, except `[P]` groups.
- These files are changed by many stories, so two stories must not edit them at the same time:
  `openapi.yaml`, `config.ts`, `writing.controller.ts`, `writing-reviews.service.ts`,
  `writing-texts.service.ts`, `review-runner.ts`, `WritingPanel.tsx`, `ResultView.tsx`,
  `LessonPage.tsx`.
- US5 (worker and ingest) can be built by a second person next to US1–US4.

## Dependency on spec 013 (AI cost control)

The record of AI calls, the limit of all calls, own limits and prices belong to spec 013
([contracts/ai-usage.md](./contracts/ai-usage.md)). It has a plan ([../013-ai-cost-control/plan.md](../013-ai-cost-control/plan.md)) and no code yet.

- Tasks marked **(needs spec 013)** (T034, T035) wait until `AiUsageService` (step 1 of the
  spec 013 plan) is on `main`. Everything that depends on a running review waits with them:
  the passing runs of T021, T036 (submit route) and the later stories that send a text.
- Can be done now: setup, foundation, drafts, agreement, rules, prompts, answer checks, the score
  evaluation (T039, T040), the worker and questions (US5), and web screens with a mocked API.
- Before T034: merge `main` and check that `apps/api/src/ai-usage/` exists. If they do not, stop and ask
  the owner. Do not build a second record.

## Parallel examples

| Story | Can run together |
|---|---|
| Foundational | T003, T008, T010, T012 |
| US1 tests | T016, T017, T018, T019, T020, T021 |
| US1 API | T030, T031, T032 |
| US1 web | T044, T045, T046 |
| US2, US3, US4 | one order each; no `[P]` tasks (same files) |
| US5 | the worker tasks (T068, T069, T070) next to the API tasks (T071, T072, T073), after T067 |
| US6 | T095 next to the API tasks |
| US7, US8 | one order each |
| Polish | T106, T107, T108, T109 |

## Implementation strategy

1. **First checkpoint**: Phase 1, Phase 2, US1. Run T040 (score evaluation) before the web
   work, because a bad result changes the prompts. Demo with a seeded lesson.
2. **Core loop**: add US2 and US3. This is write → feedback → rewrite, the goal of the feature.
3. **Usable by learners**: add US5 (real questions), US6 (their data) and US7 (cost limit).
4. **Complete**: US4 (essay), US8 (study day, history, home), Phase 11.

The review switch stays off until T113. US1 alone is a demo, not a release: without US3
unscorable texts reach the provider, without US5 lessons have no questions, and without US6 learners
cannot withdraw or delete.
