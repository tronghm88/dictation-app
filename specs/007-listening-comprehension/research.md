# Research: Listening Quiz

Decisions for [plan.md](./plan.md). "Existing code" names what was found in the repository.

## R1. Creating questions with the local model

### Measurements (2026-12-24, M4 16 GB, `gemma-4-12B-it-4bit`, 5 local lessons of 51 s–8 min)

Only counts and timings were read; lesson and question text stayed on the machine. **No human
has reviewed the questions yet.** These are throwaway test scripts, not product code.

| Prompt format | Result |
|---|---|
| One call, JSON with `answer` index | valid 34; one 6-min lesson gave unreadable output; 27 of 34 correct answers listed first; kept 0–4 per lesson (targets 4–8) |
| Per window, JSON Lines with `answer` index | the model counted options from 1: **every marked answer was wrong** in two lessons |
| Per window, JSON Lines with `correct` + `wrong` text | valid 55, confirmed by a second pass 54; still answerable without the transcript (correct 2 of 2 tries): 32 of 54; passed per lesson 4, 0, 5, 4, 9 (targets 4, 4, 6, 6, 8) |

- Time per lesson with the last format: about 2.3 min (51 s lesson) to 7 min (8 min lesson), one
  run reached 7 min because the model repeated itself (84 candidates). Peak memory 8.2 GB.
- Check calls limited to 6 tokens took 0.8 s each (about 7 s before), but only 15 of 30 answers
  were readable: the answer format needs tuning. 30-minute lessons were **not measured**.

### Decision

1. **Generate** in small calls: 2 main-idea candidates from the transcript (sampled to
   `QUIZ_MAX_WORDS`), detail and inference candidates per consecutive window of sentences; about
   twice the target number. One token limit per call.
2. **Output**: JSON Lines `{type, correct, wrong[2], question, evidence[sentence numbers]}`. No
   answer index: **code** shuffles the options and sets `answerIdx`.
3. **Code checks** (FR-011), duplicates removed, a hard cap on candidates.
4. **Confirm**: with the evidence sentences and their neighbours, the model must pick the same
   option.
5. **Guess check** (FR-012): the model answers without the transcript, `QUIZ_GUESS_RUNS` times
   (default 2) with shuffled options; a question answered correctly every time is set aside.
6. **Select** up to the target: the FR-006 mix, spread over the lesson. If short, one more round.
   Set-aside questions are used only to reach the minimum (owner decision 2026-12-24). Still under
   it → no quiz.

Prompt version `quiz-v1`. `LlmClient.complete` gets an optional per-call token limit.

- **Rationale**: the only measured format without the index fault; small calls keep one bad
  line from losing the quiz and spread questions over long lessons.
- **Rejected**: cloud model (constitution Principle I); copying evidence text from the model
  (sentence numbers can be checked by code).
- **Guess check**: dropping every guessable question left lessons with no quiz, so since
  2026-12-24 they fill a quiz up to the minimum. The review (quickstart §3) still decides before
  the backfill is switched on.
- **Existing code**: `pipeline/translate.py MlxLmClient`, `pipeline/level.py` (sampling, checked
  answers, never fail the lesson).

### Run with the built generator on real lessons (2026-12-24, T032, partly done)

Prompt version `quiz-v1`, 12 library lessons of 57 s–8 min (4 A1, 4 A2, 4 with B1 or no level).
Only counts and timings were read. **No person has reviewed the questions yet.**

| Measure | Result | Target |
|---|---|---|
| Lessons with a quiz | 8 of 12 (4 without: all 63–108 s long) | SC-002: 95% |
| Questions kept | 29 of 127 candidates | 100 are needed for the SC-003 review |
| Dropped as guessable | 55 of the 98 dropped | — |
| Quizzes with a main-idea question | 6 of 8 | FR-006: all |
| Check answers readable | 243 of 254 (96%) | — |
| Time per lesson | mean 1.6 min, max 5.0 min (8-min lesson) | SC-005: 3 min for 30 min |

Not measured: a 30-minute lesson (none exists locally). From these times SC-005 is unlikely to
hold. SC-002 is not met with the strict guess check (FR-012).

### Second run, same 12 lessons, guessable questions used up to the minimum (2026-12-24)

| Measure | Before | After |
|---|---|---|
| Lessons with a quiz | 8 of 12 | 12 of 12 |
| Questions kept | 29 | 41 (6 of them guessable) |
| Quizzes with a main-idea question | 6 of 8 | 9 of 12 |
| Time per lesson | mean 1.6, max 5.0 min | mean 1.8, max 5.0 min |

The model samples its answers, so two runs are not exactly comparable. The longer lessons stay
under their target (5 of 6, 5 of 8) because guessable questions only fill up to 3. Still no human
review (T033) and no 30-minute lesson (SC-005).

## R2. Where quizzes are made

- **Decision**: two paths, one worker function `build_quiz`. (a) During preparation, inside
  `build_lesson`, returned as optional `quiz` on `TranscribeResult` (also used by the folder
  import). (b) A new job type `create_quiz` for ready lessons (backfill and recreate).
- **Rationale**: FR-001 and FR-003; a new lesson costs one job toward the daily cap, not two. It
  is the same shape as the level estimate (inline + `estimate_level`).
- **Rejected**: only a follow-up job (halves new-lesson throughput under the 50-job cap, and the
  folder import creates no job today).
- **Existing code**: `lesson.py build_lesson`, `level-estimate-check.ts` (split off, validate
  alone, never reject the lesson). `ingest.service.ts envelope()/result()` fall through to the
  YouTube `transcribe` shape for unknown types, so both need an explicit `create_quiz` branch.

## R3. Backfill

- **Decision**: an api sweeper (`QUIZ_SWEEP_INTERVAL_MIN`, default 10) queues one `create_quiz`
  job for each ready, non-removed lesson with `quiz_state IS NULL`, and sets `queued` in the same
  transaction. It runs only when `QUIZ_ENABLED`. `videos.quiz_state` is the "only once" guard.
- **Rationale**: idempotent, no manual command, also covers lessons made ready by the folder
  import without a quiz, and lessons moved or returned by the admin.
- **One queue, oldest first** (owner's choice): all jobs are queued at once. Known effects: new
  lessons wait behind the backlog, and playlist imports (claimed only when nothing else waits)
  pause until it is done. 118 ready lessons locally on 2026-12-24 ≈ 3 days at 50 a day.
- **Existing code**: `JobsReaper` (scheduled task pattern), `jobs/enrich-queue.ts` (queue inside
  a transaction), `JobStatusService.syncVideo` (ignores other job types; a new branch sets
  `quiz_state` on final failure).

## R4. Questions are immutable; scores are computed on read

- **Decision**: an edit inserts a new question row; a try keeps the ids it saw; scores are never
  stored ([data-model.md](./data-model.md) §4–5).
- **Rationale**: FR-038 (edits do not change results) and FR-041 (accepted reports do) both hold
  with no writes to other learners' rows. The volume is small (≤ 10 questions a try).
- **Rejected**: stored scores with a recalculation job; whole-quiz versions for every edit.

## R5. Listen limits

- **Decision**: counters on `quiz_tries`, changed only under a row lock. The client asks before
  each play; a play in progress is resumed, not counted again; `positionS` only moves forward.
  The browser reports "ended".
- **Rationale**: SC-008. The limits are for honest practice, not exam security: the YouTube video
  is public and audio links can be fetched, so server-side proof of listening is not attempted.
- **Phone browsers** allow playback only inside a tap: the click handler starts the player at
  once and sends the request beside it; a refusal stops the player.

## R6. Player: a "listening" mode

- **Decision**: add `playFull(fromS, rate, {onProgress, onEnded})`, `pause()`, `resume()` to the
  player controller; detect the end with the YouTube `onStateChange` and audio `ended` events, not
  `requestAnimationFrame` (it stops in hidden tabs). The quiz tab puts a click-blocking layer over
  the YouTube frame and keeps the caption cover.
- **Rationale**: FR-019. Today `controls:0` and `disablekb:1` are set, but the frame can still be
  clicked, there is no full-play mode and no end event. Short parts reuse `playRange`.
- **Limits**: `cc_load_policy:0` does not force captions off for a user who turned them on, and
  burned-in text cannot be hidden. Check the overlay against the YouTube API Services terms (the
  app already covers part of the player).
- **Audio link expiry** (30 min) can fall inside a long listen: after the one refetch that exists
  today, the listening mode must resume playing from the last position.
- **Existing code**: `player/player-controller.ts`, `youtube.ts`, `audio.ts`, `usePlayer.ts`.
  These files have **uncommitted changes** on this branch from other work: commit or set them
  aside before starting.
- **Terms check (2026-12-24, part of T034)**: YouTube "Required Minimum Functionality",
  "Overlays and frames": "You must not display overlays, frames, or other visual elements in
  front of any part of a YouTube embedded player, including player controls."
  (<https://developers.google.com/youtube/terms/required-minimum-functionality>). Captions are not
  mentioned on the pages read; seeking and speed are not explicitly forbidden.
  - **Changed**: no click-blocking layer. With `controls:0` and `disablekb:1` there is no seek
    bar or speed menu; the listening mode puts playback back after a jump and restores the rate.
  - **Decided (owner, 2026-12-24)**: the quiz shows no caption cover. `cc_load_policy:0` stays; a
    learner whose YouTube settings force captions turns them off there (`controls:0` leaves no
    caption button in the player). Dictation keeps its cover (spec 001 H-10).

## R7. Short parts

- **Decision**: the api groups consecutive active sentences into parts of 20–40 s (a longer
  sentence is one part; a short last part joins the one before). Sent without text.
- **Rationale**: code, testable, no new data.

## R8. Lesson page

- **Decision**: a small shell (header and tabs) with two panels. The quiz panel loads only
  `GET /videos/{id}/quiz`. The dictation panel is today's `LessonPage` body, mounted when first
  opened and then kept, with a new `active` prop that turns off its document shortcuts, focus and
  auto-play. `DesktopOnly` moves inside the dictation panel.
- **Rationale**: FR-033 (dictation unchanged, typed text kept on a tab switch); phones never load
  the transcript. Today `Practice` listens on `document`, so hiding it alone is not enough.
- **Existing code**: ARIA tabs in `EditorPage.tsx`; there is no shared tab component.

## R9. Study time

- **Decision**: `useActiveTime` gets an option used only by the quiz: while audio plays, count an
  interaction every 30 s. New activity kind `quiz` (the api does not store kinds).
- **Rationale**: today listening without touching the page for more than 120 s is not counted,
  which would break FR-030.

## R10. Last used tab

- **Decision**: table `lesson_tab_uses`, written when a tab is opened.
- **Rejected**: browser storage (the learner app uses none, and it does not follow the account);
  guessing from activity times (hard to test).

## R11. Reports

- **Decision**: a new `quiz_question_reports` table and new endpoints; the existing Reports view
  gets a second group. Counts are added to the existing count endpoints.
- **Rationale**: sentence reports are keyed by segment and have other statuses; mixing them would
  change working code for little gain.

## R12. Configuration (api environment)

| Variable | Default |
|---|---|
| `QUIZ_ENABLED` | `false` |
| `QUIZ_MAX_LISTENS` / `QUIZ_MAX_SHORT_PLAYS` | 2 / 3 |
| `QUIZ_SHORT_PART_MIN_S` / `_MAX_S` | 20 / 40 |
| `QUIZ_LATER_SPEEDS` | `0.75,1` |
| `QUIZ_COUNT_BY_DURATION` | `180:4,420:6,900:8,*:10` |
| `QUIZ_LEVEL_DELTA` | `A1:-1,A2:-1,B1:0,B2:0,C1:1,C2:1` |
| `QUIZ_MIN_QUESTIONS` / `_MAX_QUESTIONS` / `_MIN_DURATION_S` | 3 / 10 / 45 |
| `QUIZ_MAX_RECREATE` | 2 |
| `QUIZ_MAX_WORDS` | 6000 |
| `QUIZ_GUESS_RUNS` | 2 (0 turns the guess check off; FR-012 is then not met) |
| `QUIZ_SWEEP_INTERVAL_MIN` | 10 |

The worker's `llmModel` and `llmMaxTokens` are reused.

## R13. Tests first (constitution Principle IV)

Question-count table; code checks of model output (worker and api); scores with removed
questions and blanks; try state machine and limits under parallel calls; short-part grouping;
sweeper "only once"; no `answerIdx`/`evidence` in any pre-submit response; report acceptance;
streak unchanged by submit.
