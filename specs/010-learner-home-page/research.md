# Research: Learner home page

Phase 0 of [plan.md](plan.md). Code facts were read on 2026-12-26 from `main` (fd69075) and from
`008-shadowing-practice` (0ca6c17).

## R1. Base branch: on top of spec 008

- **Decision** (changed 2026-12-26, owner asked to finish shadowing and then build): merge the
  finished shadowing branch `008-shadowing-finish` into `010-learner-home-page` and build there.
  `main` gets spec 008 only after its human review.
- **Rationale**: the spec needs things that exist only with 008: the menu name "Luyện tập",
  shadowing time as active time, and the third exercise. The local database already has the 008
  migration.
- **Consequence**: this feature cannot be released before spec 008.
- **Alternatives**: merge 008 into `main` first (skips the review that 008 T037 asks for); build on
  `main` (wrong menu name, later conflicts).

## R2. Study day: one rule, applied when reading

- **Decision**: a row of `daily_activity` is a study day when
  `qualified OR active_seconds >= minActiveMinutes*60 OR lessons_completed >= minLessons`.
  One helper gives this rule to the streak service and the report input. `minActiveMinutes`
  becomes 10.
- **Rationale**: past days are counted with the new rule without changing any data (FR-020).
  `qualified` stays write-once-true, so a day that counted stays counted when a threshold is raised
  (FR-017).
- **Alternatives**: a data migration that sets `qualified` on old rows (changes production data,
  and copies the threshold into SQL); computing only from the current thresholds (the day count
  could go down).
- **Existing code**: `addDailyActivity` (`apps/api/src/streak/daily-activity.ts`),
  `StreakService.get`, `buildReportInput` (`qualifiedDays`). Reports are created once and store
  their input, so old reports do not change.

## R3. Fire: a pure function, never stored

- **Decision**: compute on read from the ordered study dates. For each study date: if days were
  missed since the previous one, start from the previous value **rounded**, times
  `max(0, 1 - (missed/fadeDays)^fadePower)`; else start from the previous value unrounded; then add
  `rise * (100 - value)`. For today, apply the same fade with `missed = today - last - 1`. Show the
  rounded result.
- **Rationale**: gives every value of FR-019 (checked by calculation: 10, 52, 77, 96, 75, 63, 38,
  0, 44); changing a constant needs no data change.
- **Alternatives**: a stored fire value updated by a nightly job (more state, time zones, and a
  wrong value if the job stops).

## R4. Suggestions: computed on the server for each request

- **Decision**: a pure function picks main task, one more and waiting dictation from "lesson facts"
  loaded with a fixed number of queries.
  - *Worked on* = dictation attempts (`started_at`, `progress_at`, `ended_at`),
    `lesson_progress.pass_started_at` (restart) or quiz tries. `progress_at` was added after the
    review of 2026-12-26: saving progress changed no time before. `lesson_progress.updated_at` is not used: a lazy position remap changes
    it without any work by the learner.
  - *Dictation done* = every active sentence has a finished latest attempt in the current pass.
  - *Quiz unfinished* = quiz switched on and (an open try on a current quiz, or no submitted try
    and a quiz that can be started).
- **Rationale**: the rules are learning logic (test first) and need no new storage.
- **Alternatives**: a stored "next lesson" (goes stale after practice on another device).
- **Existing code**: `lessonCompleted` in `PracticeService` (same rule for one lesson, to be shared),
  `VideosService.practice` (quiz state, but shows `done` during a retake and uses the first
  completion for dictation, so its result cannot be used as it is), `dictationStarted`,
  `loadViewer` and `readableVideoWhere` for access.
- Opening a lesson creates no attempt row (the client creates one at the first interaction), so
  "only opening does not move it up" holds.

## R5. "How far": finished sentences and answered questions

- **Decision**: show `done / total` (sentences finished in the current pass, or quiz questions
  answered in the open try). The lesson page itself moves to the right sentence.
- **Rationale**: no need to remap a saved position on the home page.
- **Alternatives**: show the saved sentence number (needs the remap of spec 005 R8 in a second
  place).

## R6. Endpoints

- **Decision**: keep `GET /streak` and change its body; add `GET /home`, `GET /home/week`,
  `POST /home/events`; extend `/me/settings` with the daily goal
  ([contracts/home-api.md](contracts/home-api.md)).
- **Rationale**: three reads let one block fail without the others (spec edge case). The web app is
  the only reader of `/streak`.
- **Alternatives**: one large `/home` response (one failure empties the page); a new `/study-days`
  path (renaming with no gain).

## R7. Phone

- **Decision**: the client asks with `dictation=true|false` from `useIsDictationCapable()`; the
  server applies the phone rules. CSS handles the order.
- **Rationale**: one definition of "phone", the same that blocks dictation today.

## R8. Weekly numbers

- **Decision**: week Monday to today in the learner's time zone, against the same weekdays of the
  week before. Sentences done and cards reviewed come from `daily_activity`; share correct is
  `avg(first_submit_accuracy)` over `finishedAttemptsSql` (the Statistics figure).
- **Alternatives**: `practiceAggregates` (also computes error pairs and hard sentences that the
  page does not show).

## R9. Daily goal

- **Decision**: `users.settings.dailyGoalMinutes`, written through `PATCH /me/settings`. A stored
  value that is no longer a choice reads as the default.
- **Rationale**: no migration; same place as the other learner settings. No history is needed:
  the goal changes nothing but the bar.

## R10. Home page visit totals

- **Decision**: new table `home_daily_totals(date, visits, led_to_exercise)`; the web sends one
  `visit` event when the page opens and at most one `exercise` event for that visit. The date is in
  `QUOTA_TIME_ZONE`. The account is used only for sign-in and an in-memory rate limit; it is not
  stored or logged.
- **Rationale**: FR-031 asks for totals only.
- **Alternatives**: count in `GET /home` (refetches would inflate it); a third-party analytics tool
  (sends learner behaviour outside, against Principle I).

## R11. Configuration

- **Decision**: `ServerDefaults.streak` gets the fire and goal values; the ones named in FR-024 can
  be set with environment variables ([data-model.md](data-model.md)).
- **Rationale**: Principle VII. Today the streak values are constants with no override.
- **Note**: the new variables are documented in `apps/api/README.md`. `apps/api/.env.example` is
  blocked for the assistant by a deny rule, so the owner adds them there if wanted.

## R12. Keeping the page fresh

- **Decision**: home queries always refetch on mount; `useActiveTime` also invalidates them after
  it sends time.
- **Rationale**: the last activity call of a lesson finishes after the home page has already
  loaded. The default cache would show old minutes for 30 seconds.

## R13. Measurement definitions (TECHVIFY assumptions, to confirm)

- *Active learner* in a week: has any activity in that week.
- *Studies again after a missed day*: the first missed day after a study day is followed by a study
  day within 7 days.
- The numbers are read with the queries in [quickstart.md](quickstart.md); there is no screen.
