# Research: Writing exercise

**Date**: 2026-12-26 | **Code studied**: `008-shadowing-practice` at `cde265d` (spec 008 and spec 010
built; not on `main` yet).

Markers: **Fact** (read in the code or documents, or measured here), **Assumption**,
**Recommendation**, **Confirm** (needs the owner).

## R1. Code base and release order

**Decision**: build on the code of `008-shadowing-practice`. Before the first implementation task,
merge that branch (or `main`, once it holds it) into `011-writing-exercise`.

**Rationale**: the study-day rule, the home page suggestions and the third lesson tab that this
feature extends exist only there (**Fact**: `main` has the 010 and 011 documents, not the 008/010
code).

**Alternatives**: build on `main` — rejected: the home page (FR-049) and study day (FR-046) would
have to be written twice.

## R2. Questions and main ideas: a `create_writing` worker job only

**Decision**: a new job type `create_writing`. A sweeper queues it for every ready lesson that has
none (old and new lessons alike), like the quiz backfill. Lesson preparation (`transcribe*`) does
not change.

**Rationale**: FR-005, FR-006, FR-008. One path for old and new lessons. The quiz also builds inline
during preparation; that saves model loading but needs changes to two import paths and the
transcribe result, which this feature does not need.

**Consequences**: a new lesson shows "question is being prepared" until the sweeper and the worker
have run (sweep interval 10 min by default).

**Alternatives**: inline during preparation (more code, faster); questions made by the online AI —
rejected, the transcript must not leave (Principle I).

**Existing code**: `quiz/quiz-sweeper.ts`, `jobs/jobs.service.ts` (claim), `quiz/quiz-store.ts`
(`cleanText`, `quizLevel`), worker `pipeline/quiz.py` (`LlmClient`, `sample_positions`,
`LEVEL_GUIDE`).

## R3. Queue order and worker cap

**Decision**: `create_writing` jobs are claimed only when no other job can be claimed, including the
next playlist video.

**Rationale**: the backfill (118 lessons in the local database on 2026-12-24) must not delay new
lessons or playlist imports.

**Risk kept**: these jobs count in `WORKER_DAILY_JOB_CAP` (default 50). A backfill day can use up the
cap and delay lessons added later that day. **Confirm** at switch-on: raise or empty the cap for the
backfill days.

## R4. Main ideas and questions are checked by the API

**Decision**: the API stores at most 7 ideas of at most 200 characters and one question per asked
kind (10–600 characters). It drops an idea or question that shares 8 or more words in a row with the
lesson.

**Rationale**: worker data is untrusted (Principle III). The copy check makes sure that the ideas
sent for review cannot carry the transcript (FR-020, SC-003), and that a question does not show
dictation answers (FR-013).

## R5. Review runs inside the API, state in the database

**Decision**: `POST` creates a review row in state `running` and returns at once. The same API
process then calls the provider. A timer fails reviews that are older than the limit (for example
after a restart). The web client polls every 2 s.

**Rationale**: FR-030, FR-031. No new service or queue (Principle V). The volume is small (at most
4 reviews per learner per day).

**Alternatives**: hold the HTTP request open (the learner cannot leave the page); a claimed queue
like the report AI step (automatic retries hours later do not help a learner who is waiting).

**Limits**: at most 2 provider calls per review (the second only after an error or an invalid
answer), each at most `AI_TIMEOUT_MS`; the whole review at most 120 s. Each call also counts toward
the limit of all calls (R16).

## R6. AI provider, model and request

**Decision** (owner, 2026-12-26): no model or provider is fixed in the design. Both are settings. The
first setup uses **OpenAI**, because the owner has a key; the model is changed and tested later.

- Reuse `AiStructuredProvider` and its three adapters (OpenAI, Anthropic, Gemini).
- A second provider instance for writing: `WRITING_AI_PROVIDER`, `WRITING_AI_API_KEY`,
  `WRITING_AI_MODEL`, each defaulting to the `AI_*` value of the reports. No model name in code.
- Optional `WRITING_AI_EFFORT` for reasoning models, passed by the OpenAI adapter
  (`reasoning.effort`) and the Anthropic adapter. Unset by default, because not every model accepts
  it.

**Facts** (read in the code):

- The OpenAI adapter uses the Responses API with a strict JSON schema and `store: false`.
- A refusal or a cut answer is already an error in every adapter.
- With a strict schema every property must be required, and ranges and lengths are not enforced, so
  code checks them (FR-028 requires this anyway).

**Choosing the model**: run the score evaluation (R13) with each candidate. It shows pass or fail,
time and tokens. Reasoning models can use part of `WRITING_AI_MAX_OUTPUT_TOKENS` (default
8000) for reasoning.

**Cost**: no estimate here, because the model is not chosen. Tokens, prices and cost are kept by
spec 013 (R16).

**Confirm** (blocks switching reviews on, W19): OpenAI's terms on training and retention, and again
for any other provider. `store: false` alone does not answer this.

## R7. Word counting and copied text

**Decision**: one function in `packages/grading`, used by the web (live count) and the API.
A word is a run of letters and digits, which may join with `'` or `-`; `’` counts as `'`. A passage
is copied when 8 or more words in a row (case ignored) are the same as in the lesson's sentences or
the question. All words in such a run are copied.

**Fact**: a probe with this rule on `docs/requirements/writing-exercise/test-set.md` gave exactly the
counts of `test-expected.md` for all 10 answers, including 11 counted words for the copied answer
A-4. These become test cases.

**Order of the cases** (FR-023, FR-024): not English → copied → too short → off topic. "Copied" means:
counted words are under the minimum to score, and all words are not. Essays use 150.

**Sent text**: each copied run is replaced by `[copied]`. Quotes are checked against the sent text,
and a quote may not contain the mark.

## R8. "Not mainly English" by code

**Decision**: the share of the text's words that are in a fixed list of common English words. Under a
configured share, the text is not English. No new dependency.

**Fact** (probe, with a list of function words only): the English answers of the test set scored
0.39–0.53; Vietnamese, French and German sentences 0.00; a mostly Vietnamese sentence with English
words 0.06; very broken English ("Me like library. Borrow drill good…") 0.08.

**Recommendation**: add common content words to the list, so weak English scores clearly higher than
mixed text, and fix list and threshold test-first with these samples. A wrong "not English" costs the
learner nothing (no review is used).

## R9. Daily limit

**Decision**: a ledger `writing_review_uses`, one row per review that reaches the provider, counted
per day in the learner's time zone, under the learner's advisory lock. A failed review releases its
row. Deleting a text keeps the row.

**Rationale**: FR-030, FR-037, FR-040, two devices (US7). Same pattern as `videos/quota.service.ts`.

**Time zone**: each row keeps the zone it was counted in, so a change of zone gives no new day before
the old one ends (013 FR-006; data-model.md).

## R10. Privacy points found in the code

- **Fact**: `ProblemFilter` logs the message and stack of unexpected errors. Prisma error messages
  can hold the query values, so learner text could reach the log. **Decision**: for database errors,
  log only the error name and code (all routes).
- **Fact**: the AI adapters already keep keys, request bodies and provider text out of errors and
  switch SDK logging off.
- The sign-up data note says today that learning data is visible only to the learner. It must add the
  online review of writing and the comment reports, and `SIGNUP_DATA_NOTE_VERSION` moves on.
- **Comment reports carry `user_id`** (Principle III: every table with learner data). No response holds it. Account deletion removes the reports.
  **Decided by the owner on 2026-12-26** (option A, over storing no `user_id`): spec FR-036 and the
  notice say that readers never see who sent it and that the system keeps the link to the account.

## R11. Keeping texts when a lesson goes

**Decision**: a text stores its question, kind, level and the lesson title. `video_id` becomes `NULL`
when the lesson row is deleted. Deleting one's own lesson deletes one's own texts in the same
transaction, after a warning in the web app.

**Rationale**: FR-011, FR-041, FR-042. **Fact**: a library lesson can be returned to a learner and
then deleted by them; a cascade would then delete other learners' texts.

## R12. Lesson page on a phone

**Fact**: `LessonPage` shows only the "use a computer" screen on a phone when the lesson has no quiz
or the quiz is off.

**Decision**: the quiz read also says whether writing is on. The phone page then shows tabs when
there is a quiz or writing. The essay needs `useIsDictationCapable()`, as the spec assumes; an essay
already written is shown read-only.

## R13. Quality checks, by code and AI only

**Decision** (owner, 2026-12-26): no human scoring in this version. Every check is done by code or by
an AI model.

1. **Score evaluation** (`writing:eval`): runs the test set through the real prompt, the real checks
   and the main ideas only (not the whole lesson), 3 times, with the configured model. Passes when
   SC-005 and SC-006 hold. Run it again after a change of model or prompt. It costs money and sends
   only the test texts and test lesson ideas.
2. **Question check**: after writing a question, the local model checks it against section 2 of the
   scoring guide (one clear task, level, answerable by any adult, no private or painful topic). A
   failing question is dropped. Same idea as the quiz's confirm step.

**Deferred**: SC-007 (20 real answers against a human scorer).

**What this does not show**: that the marks are correct. The tests show that they are stable, that
weak to strong is in the right order, and that special cases are caught. After release, "marked as
wrong" (SC-012) is the signal to watch. Learner reports and staff editing stay for bad questions.

## R14. Feedback on the text, and memory (clarified 2026-12-26)

**Decision**: the review returns a list of changes, never the whole text. The API finds each place in
the learner's own text and returns ranges; the web draws them (red and struck through, correction in
green, explanation on hover or tap, a hidden-answers switch).

**Rationale**: the owner's design. If the model returned the text, it could change words that nobody
asked about; with ranges, the learner's text is exactly what they wrote (Principle II).

**Finding the place**: each mistake has `quote` (the words to replace) and `context` (its sentence).
The API looks for the context, then the quote inside it; else the quote when it occurs once; else the
mistake is listed without a mark. Overlapping marks: the first wins, the other is listed. Ranges are
given in the written text (nothing masked), also when copied passages were replaced before sending.

**Memory**: a rewrite sends the comments (quote, kind, explanation, correction) of the last 3 done
reviews of the same text, at most 30 mistakes. No scores or levels, so the new marks stay
independent. Principle I allows this since v10.0.0. The answer adds `progress`.

**Risk**: earlier comments can still steer the new marks. The score evaluation therefore scores a
rewrite with and without them and needs the same limits as SC-005.

**Alternatives**: hints first and corrections later (the earlier requirement; kept as the switch);
counts of mistake types across all texts (left for the later mistake-review feature).

**Effect on measures**: with corrections visible, a higher second score shows that the learner applied
them, not that they learnt them.

## R15. Interpretations of the spec (please confirm)

- **An explanation that contains its correction** is replaced by a fixed text for the kind of mistake.
- **Same text again**: refused when it equals the last version that was scored or not scorable. After
  a failed review it may be sent again.

## R16. Cost control is shared (spec 013)

**Decision**: the record of AI calls, the limit of all calls, own limits per account and the model
prices belong to spec 013. Writing uses them through [contracts/ai-usage.md](./contracts/ai-usage.md)
and builds none of its own.

**Rationale**: 013 FR-012, FR-014: one record, so sums agree. Constitution v10.1.0 (Principle I): an
AI feature needs a limit for each user, failed calls count, and each call is recorded. Our earlier
design gave a failed review back without any limit on calls, which breaks that rule.

**Effect on the build**: the review runner cannot be built before step 1 of the spec 013 plan is on
`main`. Everything before it can be built now. **Decided by the owner on 2026-12-26** (option A):
013 is planned and its base built first.
