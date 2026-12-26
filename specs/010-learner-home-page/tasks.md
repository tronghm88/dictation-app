---
description: "Task list for the learner home page"
---

# Tasks: Learner home page

**Input**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md),
[data-model.md](data-model.md), [contracts/home-api.md](contracts/home-api.md),
[contracts/ui.md](contracts/ui.md), [quickstart.md](quickstart.md)

**Tests**: included. Constitution IV requires failing tests first for study-day and streak rules;
the fire and the suggestion rules are treated the same way. Write each test task before the code
it covers and see it fail.

**Paths** are relative to the repository root of the `010-learner-home-page` worktree.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no open dependency)
- **[Story]**: US1–US6 from [spec.md](spec.md)

---

## Phase 1: Setup

**Purpose**: a correct base. Nothing else starts before this phase is done.

- [x] T001 Merge `008-shadowing-finish` (spec 008 with its write-back) into `010-learner-home-page` and resolve the `CLAUDE.md` block so it points to `specs/010-learner-home-page/plan.md`. Do NOT merge spec 008 into `main`: its human review (008 T037) is still open (research.md R1)
- [x] T002 Run `npm install`, then `npx prisma migrate deploy` in `apps/api` (NEVER accept a database reset from `prisma migrate dev`), then `npm run build && npm run typecheck && npm run lint && npm run test`; record every failure that exists before any change in the task log

---

**Baseline (2026-12-26, code equal to `008-shadowing-finish` 73c4d7c)**: build, typecheck, lint,
unit+contract 655, component and package tests 887+243+79, e2e 43 all pass. Integration 939 tests
pass; `one-account-migration.spec.ts` failed once on a 5 s cleanup hook timeout and passed alone.

---

## Phase 2: Foundational (blocking all stories)

**Purpose**: shared lesson state and an empty home module. No behaviour changes in this phase.

- [x] T003 [P] Create `apps/api/src/practice/dictation-pass.ts` exporting `dictationPassState(db, userId, videoIds)` → `Map<videoId, {done, total, started, lastAt}>` with one raw SQL query scoped by `user_id`: `total` = active segments (`activeSegmentSql`); `done` = active segments whose latest attempt in the current pass (`started_at >= lesson_progress.pass_started_at`, all when null) is not `in_progress`; `started` = the current pass has an attempt, or `pass_started_at` is set; `lastAt` = greatest of `max(attempts.started_at)`, `max(attempts.ended_at)`, `pass_started_at`. Never use `lesson_progress.updated_at`. Add `apps/api/test/integration/dictation-pass.spec.ts` first (partial, complete, restarted, retired sentence, other learner's attempts)
- [x] T004 Replace the private `lessonCompleted` SQL in `apps/api/src/practice/practice.service.ts` with a call to `dictationPassState` (complete when `total > 0 && done === total`, keeping today's result for a lesson without active sentences); `apps/api/test/integration/practice-activity.spec.ts` must pass unchanged
- [x] T005 [P] Create `apps/api/src/quiz/quiz-lesson-state.ts` with the queries now inside `VideosService.practice` (`apps/api/src/videos/videos.service.ts`), returning per video `{submitted: QuizTry|null, open: QuizTry|null (unsubmitted, quiz not retired), startable: boolean, lastAt: Date|null}` where `startable` = video `ready`, `quizState` `ready`, active questions ≥ `config.quiz.minQuestions`
- [x] T006 Make `VideosService.practice` in `apps/api/src/videos/videos.service.ts` use `quiz-lesson-state.ts` with the same results as today (a submitted try stays `done` during a retake); existing quiz and video integration tests pass unchanged
- [x] T007 Create the empty module `apps/api/src/home/home.module.ts`, `home.controller.ts` (`@Controller()` with `JwtAuthGuard`) and `home.service.ts`, and register `HomeModule` in `apps/api/src/app.module.ts`

**Checkpoint**: all existing tests pass.

---

## Phase 3: User Story 1 — Continue where I stopped (P1) 🎯 MVP

**Goal**: `/` shows the next exercise and opens it in one click.

**Independent Test**: with a half-done dictation at sentence 12, sign in, press "Tiếp tục", land on
sentence 12 of that lesson.

### Tests for User Story 1 (write first)

- [x] T008 [P] [US1] Write failing unit tests in `apps/api/test/unit/home-suggest.spec.ts` for `pickSuggestions(facts, {dictation})` (rules 1–4 and 6 of data-model.md): newest worked lesson with an unfinished exercise wins; finished lessons skipped; no candidate → `main` null; both exercises started → the one used last; one started → that one; none started → quiz then dictation; no quiz → dictation; lesson never worked on is never suggested; `dictation:false` never returns dictation and gives `waitingDictationId`; a restarted lesson is unfinished
- [x] T009 [P] [US1] Write failing tests in `apps/api/test/integration/home.spec.ts` for `GET /api/home?dictation=true|false`: half-done dictation gives `main` with `done`/`total`; only opening a lesson does not move it up; removed, not-ready and no-longer-readable library lessons are never returned (FR-014); another learner's data never appears (FR-006); missing `dictation` → 400; no token → 401
- [x] T010 [P] [US1] Write `apps/api/test/contract/home.contract.spec.ts` validating the `GET /home` response against `openapi.yaml` with `openapi-validator.ts`
- [x] T011 [P] [US1] Write failing component tests in `apps/web/src/features/home/HomePage.test.tsx` with `mockBackend` from `apps/web/src/test/renderApp.tsx`: main task links to `/videos/{id}?tab=dictation` or `?tab=quiz`; `main` null shows one button "Luyện tập" (to `/library` with library access, else `/videos`); phone asks `dictation=false` and shows the waiting text without a start button; a failed `GET /home` shows an error with "Thử lại"

### Implementation for User Story 1

- [x] T012 [US1] Add `GET /home` (fields `main`, `waitingDictation`; schemas `HomeNext`, `HomeSuggestion`) to `packages/contracts/openapi.yaml` per contracts/home-api.md and run `npm run generate -w packages/contracts`
- [x] T013 [US1] Implement the pure function `pickSuggestions` and the `LessonFacts` type in `apps/api/src/home/suggest.ts`: `dictation` state `not_started|started|done`, `quiz` state `none|not_started|open|submitted`; unfinished = dictation not `done` with `total > 0`, or quiz `not_started`/`open`; candidates have `lastDictationAt` or `lastQuizAt`, newest first
- [x] T014 [US1] Implement `loadLessonFacts(userId)` in `apps/api/src/home/lesson-facts.ts`: ids of lessons with a dictation attempt, a restart or a quiz try; keep those matching `readableVideoWhere(loadViewer(...))` and `status: 'ready'`; fill states from `dictationPassState` and `quizLessonStates` (open try → `open` even after an earlier submit; `config.quiz.enabled=false` → `none`); quiz `done/total` = answered keys / `questionIds.length` of the open try. Fixed number of queries, all scoped by `user_id`
- [x] T015 [US1] Implement `GET /home` in `apps/api/src/home/home.service.ts` and `home.controller.ts`: validate query `dictation` (`true|false`, required), return `{main, waitingDictation}` with `videoId, title, youtubeId, source, exercise, done, total`
- [x] T016 [P] [US1] Add types to `apps/web/src/api/types.ts` (and `index.ts` if exported there) and create `apps/web/src/features/home/homeQuery.ts` with `homeQueryKey = ['home']`, `staleTime: 0`, `refetchOnMount: 'always'`, and `invalidateStudyData(client)` that invalidates `homeQueryKey` and `streakQueryKey`
- [x] T017 [US1] Create `apps/web/src/features/home/HomePage.tsx`, `MainTask.tsx` and `home.module.css`: heading "Trang chủ"; main task with title (`videoTitle` from `features/listening/LessonTile.tsx`), exercise name, `done/total` and button "Tiếp tục" linking to `/videos/{id}?tab={exercise}` with `state={{from:'/'}}`; no main → button "Luyện tập" (`canSeeLibrary` from `features/videos/videosQuery.ts`); waiting text from contracts/ui.md; `useIsDictationCapable()` from `features/lesson/DesktopOnly.tsx` sets the query parameter
- [x] T018 [US1] In `apps/web/src/app/routes.tsx` render `HomePage` as the index route instead of the redirect to `/videos`; in `apps/web/src/app/layout/navItems.ts` add `{to:'/', label:'Trang chủ', shortLabel:'Trang chủ', icon:'⌂'}` first; check in `AppLayout.tsx` that it is active only on `/`
- [x] T019 [US1] Change the default sign-in target from `/videos` to `/` in `apps/web/src/features/settings/LoginPage.tsx` (`safeRedirect` and the non-admin redirect) and `apps/web/src/features/signup/SignupPage.tsx`; a requested page and the admin target stay as they are
- [x] T020 [US1] Use `invalidateStudyData` in `apps/web/src/app/activity/useActiveTime.ts` and `apps/web/src/features/shadowing/useShadowingSession.ts`
- [x] T021 [US1] Update expectations that changed: `apps/web/src/features/settings/LoginPage.test.tsx`, `apps/web/src/features/signup/SignupPage.test.tsx`, `apps/web/src/app/layout/AppLayout.test.tsx`, `AdminButton.test.tsx`, `apps/web/src/app/activity/useActiveTime.test.tsx`, `apps/web/tests/e2e/google-signin.spec.ts`, `apps/web/tests/e2e/signup-admin.spec.ts` (URL `/` after sign-in); mock `GET /home` and `GET /streak` in `apps/web/tests/e2e/support.ts`

**Checkpoint**: MVP. The home page can be shown and tested on its own.

**Done differently**: T010 is checked inside `apps/api/test/integration/home.spec.ts` with
`expectMatchesContract` on real responses (the contract project has no database). The `/home` and
`/streak` mocks of T021 are added with the e2e spec of T058, the first spec that needs them.

---

## Phase 4: User Story 2 — My study days and my fire (P2)

**Goal**: 10-minute study day, total day count, fire, "Ngày học" page.

**Independent Test**: with prepared history, day count, fire and message match spec FR-019.

### Tests for User Story 2 (write first, must fail)

- [x] T022 [P] [US2] Create `apps/api/test/unit/fire.spec.ts` for `fireValue(studyDays, today, {risePercent:10, fadeDays:7, fadePower:2})` and `missedDays`: every row of FR-019 (10; 52/77/96; after 14 days then 1/3/5/7 missed → 75/63/38/0; 44 after a study day following 5 missed); 10 missed → 0; today not missed; no study day → 0; a study date after today counts as today
- [x] T023 [P] [US2] Create `apps/api/test/unit/study-day.spec.ts`: 599 s not counted, 600 s counted, 1 finished lesson counted, a row with `qualified=true` and little time stays counted when the threshold is raised
- [x] T024 [P] [US2] Rewrite `apps/api/test/integration/streak.spec.ts` for the new `GET /api/streak` body (contracts/home-api.md): `dayCount`, `fire`, `missedDays`, `todayActiveMinutes`, `week` (Monday–Sunday), no `current`/`longest`; an old row with 720 s and `qualified=false` counts (FR-020); 9 then 10 minutes today adds one day once; day count unchanged after 10 missed days; day in the learner's time zone
- [x] T025 [P] [US2] Add failing cases to `apps/api/test/unit/report-input.spec.ts` (and `report-fakes.ts`): `qualifiedDays` uses the study-day rule; add to `apps/api/test/integration/reports.spec.ts` that an existing report is unchanged after the rule changes
- [x] T026 [P] [US2] Update `apps/web/src/features/streak/StreakPage.test.tsx` (title "Ngày học", day count, fire, calendar, no current/longest, new messages) and add fire panel and week strip cases to `apps/web/src/features/home/HomePage.test.tsx`

### Implementation for User Story 2

- [x] T027 [US2] In `apps/api/src/common/config/config.ts` set `streak.minActiveMinutes: 10` and add `fireRisePercent: 10`, `fireFadeDays: 7`, `fireFadePower: 2`, with overrides `STREAK_MIN_ACTIVE_MINUTES`, `FIRE_RISE_PERCENT` (1–100), `FIRE_FADE_DAYS` (≥1), `FIRE_FADE_POWER` (≥1); invalid values join the start-up error list; add cases to `apps/api/test/unit/config.spec.ts`
- [x] T028 [P] [US2] Create `apps/api/src/streak/study-day.ts` with `isStudyDay(row, rule)` and `studyDayWhere(rule)` (Prisma `OR` of `qualified`, `activeSeconds >= min*60`, `lessonsCompleted >= minLessons`)
- [x] T029 [P] [US2] Create `apps/api/src/streak/fire.ts`: sort and clamp dates to today; for each date, if days were missed since the previous one start from `Math.round(value) * max(0, 1-(missed/fadeDays)^fadePower)`, else from `value`; then add `(100-value)*risePercent/100`; apply the same fade up to today (`missed = today - last - 1`); return the rounded number
- [x] T030 [US2] Change the `Streak` schema in `packages/contracts/openapi.yaml` (add `dayCount, fire, missedDays, todayActiveMinutes, week[{date,qualified}]`, remove `current, longest`) and run `npm run generate -w packages/contracts`
- [x] T031 [US2] Rewrite `StreakService.get` in `apps/api/src/streak/streak.service.ts` using `studyDayWhere`, `fireValue`, `missedDays` and `weekStart`; heatmap `qualified` uses `isStudyDay`; delete `currentStreak`/`longestStreak` from `apps/api/src/streak/streak.ts` and their cases in `apps/api/test/unit/streak.spec.ts`
- [x] T032 [US2] Use `studyDayWhere` for `qualifiedDays` in `apps/api/src/reports/input-builder.ts`
- [x] T033 [US2] Fix tests that assume 30 minutes in `apps/api/test/integration/activity.spec.ts` and `practice-activity.spec.ts`
- [x] T034 [US2] Change `apps/web/src/features/streak/StreakPage.tsx` to "Ngày học": tiles day count ("ngày đã học") and fire, today's message from contracts/ui.md, calendar kept; update `Heatmap.tsx` only if its text mentions a streak; change the menu item in `apps/web/src/app/layout/navItems.ts` to label and short label "Ngày học"
- [x] T035 [US2] Create `apps/web/src/features/home/FirePanel.tsx` and `WeekStrip.tsx` and add them to `HomePage.tsx` from `GET /streak` with their own loading and error state: fire as number with label, "N ngày đã học", "Còn {n} phút nữa, hoặc xong một bài." or "Hôm nay đã được tính"; week strip T2…CN with text alternative, hidden on a phone; layout in `home.module.css`: two columns on a computer, fire first below 768px

**Checkpoint**: US1 and US2 work independently.

---

## Phase 5: User Story 3 — Cards due and one more exercise (P3)

**Goal**: due cards and a second suggestion under the main task.

**Independent Test**: with due cards and two unfinished lessons both blocks show; with none, both are
hidden.

- [x] T036 [P] [US3] Add failing cases: `apps/api/test/unit/home-suggest.spec.ts` (`more` = next candidate with an unfinished exercise, never the main lesson, null with `dictation:false`), `apps/api/test/integration/home.spec.ts` (`cardsDue` counts only this learner's cards with `dueAt <= now`), `apps/web/src/features/home/HomePage.test.tsx` (both blocks shown and hidden, "one more" never on a phone)
- [x] T037 [US3] Add `more` and `cardsDue` to `HomeNext` in `packages/contracts/openapi.yaml` and run `npm run generate -w packages/contracts`
- [x] T038 [US3] Return `more` from `pickSuggestions` in `apps/api/src/home/suggest.ts` and `cardsDue` (`card.count` where `dueAt <= now` and `entry.userId`) from `apps/api/src/home/home.service.ts`
- [x] T039 [US3] Create `apps/web/src/features/home/CardsBlock.tsx` (count and button to `/flashcards`, hidden at 0) and `MoreBlock.tsx` (hidden when null or on a phone) and add them to `HomePage.tsx`

**Checkpoint**: US3 works with US1.

---

## Phase 6: User Story 4 — Start, restart, nothing left (P4)

**Goal**: right content for a new learner, a returning learner and one with nothing left.

**Independent Test**: open the page as a new learner (with and without library access), after 5
missed days, and with everything finished.

- [x] T040 [P] [US4] Add failing cases: `apps/api/test/integration/home.spec.ts` (`newLearner` true only without any `daily_activity` row; `preparing` true only when `main` is null and every own non-failed lesson is `queued`/`processing`), `apps/web/src/features/home/HomePage.test.tsx` (new learner texts, one button, no weekly block, no library offer without access; preparing text; welcome after 3 missed days, not after 2, gone once today counts, with no text about loss)
- [x] T041 [US4] Add `newLearner` and `preparing` to `HomeNext` and `welcomeAfterMissedDays` to `Streak` in `packages/contracts/openapi.yaml`, run `npm run generate -w packages/contracts`; add `welcomeAfterMissedDays: 3` to `ServerDefaults.streak` in `apps/api/src/common/config/config.ts`
- [x] T042 [US4] Compute `newLearner` and `preparing` in `apps/api/src/home/home.service.ts` and return `welcomeAfterMissedDays` from `apps/api/src/streak/streak.service.ts`; update `apps/api/test/integration/streak.spec.ts`
- [x] T043 [US4] Create `apps/web/src/features/home/Intro.tsx` with the texts of contracts/ui.md: new learner ("Học {minActiveMinutes} phút hoặc xong một bài", three exercise lines, fire shown not lit), welcome ("Chào mừng bạn quay lại." when `missedDays >= welcomeAfterMissedDays && !todayQualified`), preparing; add to `HomePage.tsx`

**Checkpoint**: US4 works.

---

## Phase 7: User Story 5 — My daily goal (P5)

**Goal**: choose 15, 30 or 45 minutes and see today's progress.

**Independent Test**: study 12 minutes and check the bar at each goal.

- [x] T044 [P] [US5] Add failing cases: `apps/api/test/integration/my-settings.spec.ts` (default 30; PATCH 15 stored without losing `locale`; 20 → 400; a stored value that is no longer a choice reads as default), `apps/api/test/integration/streak.spec.ts` (`goalMinutes`, `goalChoices`; changing the goal keeps `dayCount` and `fire`), `apps/web/src/features/home/HomePage.test.tsx` (bar "{m}/{goal} phút", choosing 15 updates it)
- [x] T045 [US5] Add `dailyGoalMinutes` to `MySettings` and the PATCH body and `goalMinutes, goalChoices` to `Streak` in `packages/contracts/openapi.yaml`; run `npm run generate -w packages/contracts`
- [x] T046 [US5] Add `goalMinutes: [15,30,45]` and `defaultGoalMinutes: 30` with overrides `DAILY_GOAL_MINUTES` and `DAILY_GOAL_DEFAULT_MINUTES` (default must be a choice) to `apps/api/src/common/config/config.ts`, with cases in `apps/api/test/unit/config.spec.ts`
- [x] T047 [US5] Read and write `users.settings.dailyGoalMinutes` in `apps/api/src/settings/settings.service.ts` (same merge statement as `locale`) and `settings.controller.ts` (integer; not a choice → 400), and return the goal from `apps/api/src/streak/streak.service.ts`
- [x] T048 [US5] Create `apps/web/src/features/home/DailyGoal.tsx` ("Mục tiêu mỗi ngày", `<progress>` with a name, choice control) in the fire column; after saving call `invalidateStudyData`

**Checkpoint**: US5 works.

---

## Phase 8: User Story 6 — My week so far (P6)

**Goal**: three numbers against the same days of last week, computer only.

**Independent Test**: with activity in two weeks and a fixed Tuesday, last week covers Monday and
Tuesday only.

- [x] T049 [P] [US6] Write failing tests in `apps/api/test/integration/home-week.spec.ts` (Tuesday compares Monday+Tuesday; learner time zone; `accuracy` = average first-check accuracy as on Statistics, null without sentences; only own data) and add a `GET /home/week` case to `apps/api/test/contract/home.contract.spec.ts`
- [x] T050 [P] [US6] Add failing cases to `apps/web/src/features/home/HomePage.test.tsx`: three labelled numbers with "tuần trước", a lower value without warning word or error class, hidden when both weeks are empty, not requested on a phone
- [x] T051 [US6] Add `GET /home/week` (schemas `HomeWeek`, `WeekNumbers`) to `packages/contracts/openapi.yaml` and run `npm run generate -w packages/contracts`
- [x] T052 [US6] Implement `apps/api/src/home/week.service.ts` and the route in `home.controller.ts`: ranges `weekStart(today)..today` and 7 days earlier; `sentencesDone` and `cardsReviewed` summed from `daily_activity`; `accuracy` = `avg(first_submit_accuracy)` over `finishedAttemptsSql` with `localDayStart` bounds
- [x] T053 [US6] Create `apps/web/src/features/home/WeeklyNumbers.tsx` (labels from contracts/ui.md, normal text colour) and add it to `HomePage.tsx` below both columns, only when `useIsDictationCapable()`

**Checkpoint**: all stories work.

---

## Phase 9: Home page totals (FR-031, SC-007)

**Purpose**: anonymous daily totals. Release it together with the page, or visits are lost.

- [x] T054 Write failing tests in `apps/api/test/integration/home-events.spec.ts` (`visit` and `exercise` add 1 for the day in `QUOTA_TIME_ZONE`; the table has no user column; invalid event → 400; call 121 in an hour → 429) and in `apps/web/src/features/home/HomePage.test.tsx` (one `visit` per page open, also under `StrictMode`; at most one `exercise` per visit for main, more and cards; errors ignored)
- [x] T055 Add model `HomeDailyTotal` to `apps/api/prisma/schema.prisma` (data-model.md) and the migration `apps/api/prisma/migrations/20261227000000_home_daily_totals/migration.sql` with `CHECK (visits >= 0 AND led_to_exercise >= 0)`; apply with `prisma migrate deploy` only. Production use needs the owner's approval
- [x] T056 Add `POST /home/events` to `packages/contracts/openapi.yaml`, generate, and implement `apps/api/src/home/totals.service.ts` (one upsert, no user id stored or logged) with a `FixedWindowLimiter` of 120 per hour and account in `home.controller.ts`
- [x] T057 Send `visit` once on mount and `exercise` once on the first suggestion or cards click from `apps/web/src/features/home/HomePage.tsx` (`keepalive: true`, errors ignored)

---

## Phase 10: Polish and cross-cutting

- [x] T058 [P] Write `apps/web/tests/e2e/home.spec.ts`: continue at sentence 12; phone view offers no dictation or shadowing; new learner without library access; nothing left → "Luyện tập"; add the needed mocks to `apps/web/tests/e2e/support.ts`. In a worktree run on port 5199 (quickstart.md)
- [x] T059 [P] Add an integration case to `apps/api/test/integration/home.spec.ts` with 200 worked lessons: the query count does not grow with lessons and the answer takes under 500 ms locally
- [x] T060 [P] Check accessibility and layout of `apps/web/src/features/home/` at 375px and 1280px: keyboard order, names on progress and fire, text alternative of the week strip, no horizontal scroll (contracts/ui.md)
- [x] T061 [P] Document the new environment variables in `apps/api/README.md` (do not open `.env` files; tell the owner to add them to `.env.example`)
- [X] T062 [P] Ask the owner, then update F-38, F-40, F-41 in `PRD – YouTube Dictation App.md` and rules R10, R17, R20 in `docs/requirements/learner-home-page.md`
- [x] T063 Run `npm run build && npm run typecheck && npm run lint && npm run test` and the e2e suite; compare with the T002 baseline
- [ ] T064 Run the manual checks of `specs/010-learner-home-page/quickstart.md`, then build and restart the app served through ngrok for the owner

---

## Dependencies and order

```text
Setup (T001–T002) → Foundational (T003–T007) → US1 (T008–T021)
US1 → US2 (T022–T035)
US1 → US3 (T036–T039)
US1 + US2 → US4 (T040–T043)
US2 → US5 (T044–T048)
US1 → US6 (T049–T053)
US1 → Totals (T054–T057)
All → Polish (T058–T064)
```

- US2's API, report and "Ngày học" tasks (T022–T034) need only Phase 2; only T035 needs the page.
- Several stories edit `openapi.yaml`, `HomePage.tsx` and `config.ts`: do those tasks one at a time.

## Parallel examples

| Story | Can run together |
|---|---|
| Foundational | T003, T005 |
| US1 | T008, T009, T010, T011 |
| US2 | T022–T026, then T028, T029 |
| US3–US5 | the failing-test task of each story |
| US6 | T049, T050 |
| Polish | T058–T062 |

## Implementation strategy

1. **MVP**: Phases 1–3. Show it to the owner: the home page with "continue".
2. Add US2 (the main reason to come back), then US3, US4, US5, US6, each with its own check.
3. **Release**: all stories plus Phase 9, because SC-007 needs visits counted from the first day and
   the 4-week baseline for SC-005/006 is read from data that already exists.

---

## Results (2026-12-26)

- Build, typecheck, lint: pass. Unit and contract 680, packages 243 + 79, integration 975, e2e 49:
  all pass. Web 918: pass; one run had a single failure in
  `LibraryPage.test.tsx` ("Chưa phân loại"), a timing race in an existing test (passed 5 of 5
  alone and in the next full run).
- Added after an independent review: the tablet layout follows the same flag as the reading order,
  and `segment_attempts.progress_at` so that unfinished work counts as recent work.
- T062 done on 2026-12-26 (PRD and requirement document). The code is committed (`caab8e5`) and the
  app served through ngrok was rebuilt. Open: T064 manual checks, and human code review.

