# Feature Specification: Learner home page

**Feature Branch**: `010-learner-home-page`
**Created**: 2026-12-26
**Status**: Draft
**Input**: User description: "As a learner, I want a home page that shows my next exercise, the cards
to review, my study-day count and my rhythm 'fire', so that I come back every day and practise the
right thing with one click. A day counts after 10 active minutes or a finished lesson, the day count
never goes down, and missed days only make the fire fade."

**Source**: `docs/requirements/learner-home-page.md` (approved by the owner on 2026-12-26, including
the rules marked [Proposed]). Tags like [R5] point to its rules and [AC-2] to its acceptance
criteria.

**Problem**: today the app opens on the lesson list. The next lesson, the cards, the streak and the
statistics are on separate pages, so learners must work out what to do next. A study day needs 30
minutes or a finished lesson, and one missed day sets the streak back to 0.

**Goals**: help learners come back every day, and lead them to the right next exercise. The page
must not make learners feel guilty, or show so many numbers that starting becomes harder.

**Changes to earlier rules**: this feature replaces the streak rules of PRD F-38 and F-40 and drops
the optional streak freeze F-41. It changes spec 001 FR-070 and FR-074, and every later rule that
says "counts for the streak" (specs 002, 007, 008) now means "counts for the study day".

## Clarifications

### Session 2026-12-26

- Q: How is the fire calculated after missed days? → A: The fade starts from the whole number shown
  on the last study day, so every value of the approved table holds.
- Q: Which lessons can the home page suggest as a new lesson? → A: None. The page sends the learner
  to "Luyện tập" to choose. This changes the approved rules R10, R17 and R20.
- Q: Does a phone show "one more exercise"? → A: No. A phone shows only the main task and the cards.
- Q: What is recorded to measure home page visits? → A: Only daily totals for all learners
  together. No account is stored.
- Q: What does "share correct at the first check" mean? → A: The same figure as the Statistics page,
  the average accuracy at the first check.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Continue where I stopped (Priority: P1)

After sign-in a learner lands on the home page. The first block is the main task: the lesson and
exercise to do next, with how far they are. One click opens it at the right place.

**Why this priority**: this is the reason for the page. It removes the need to decide what to do.

**Independent Test**: with a learner who has a half-done dictation, open the app, press "Continue"
and check the lesson, exercise and sentence that open.

**Acceptance Scenarios**:

1. **Given** an unfinished dictation at sentence 12, **When** the learner opens the app and clicks
   once, **Then** they are at sentence 12 of that lesson. [AC-1, R10, R11]
2. **Given** a signed-in learner, **When** they open the app, **Then** the home page opens and
   "Trang chủ" is the first menu item. [R1]
3. **Given** a direct link to another page, **When** the learner opens it, **Then** that page opens,
   not the home page. [R1]
4. **Given** no unfinished exercise, **When** the page opens, **Then** the main task is one button
   that opens "Luyện tập", and no new lesson is suggested. [R10, changed by clarification]
5. **Given** a lesson with a listening quiz and dictation, neither started, **When** it is
   suggested, **Then** the quiz is offered first. A lesson without a quiz offers dictation. [R11]
6. **Given** a phone, **When** the page opens, **Then** only the listening quiz and cards are
   offered, and an unfinished dictation is named in a short text as waiting on the computer.
   [R15, AC-7]

---

### User Story 2 - My study days and my fire (Priority: P2)

A day counts after 10 active minutes or a finished lesson. The learner sees how many days they have
studied in total and a fire from 0 to 100 that shows their current rhythm.

**Why this priority**: it is the main reason to come back, and a missed day no longer wipes out past
effort.

**Independent Test**: with prepared activity history, check the day count, the fire and today's
message against the table in FR-019.

**Acceptance Scenarios**:

1. **Given** 9 active minutes today, **When** the learner looks at the page, **Then** the day does
   not count yet. **When** they reach 10 minutes, **Then** the day counts and the day count goes up
   by one, only once that day. [AC-2, R3]
2. **Given** a short lesson finished in 6 minutes, **When** the last sentence is done, **Then** the
   day counts. [AC-3, R3]
3. **Given** a learner who missed 10 days, **When** they open the app, **Then** the fire is 0 and
   the day count is the same as before the break. [AC-5, R4, R5]
4. **Given** the day does not count yet, **When** the page opens, **Then** it says what is still
   needed. **Given** it counts, **Then** it says "Hôm nay đã được tính". [R8]
5. **Given** an earlier day with 12 active minutes that did not count under the old rule, **When**
   the feature is released, **Then** that day is in the day count, the fire and the calendar. [R6]
6. **Given** the "Ngày học" page (before: "Chuỗi ngày học"), **When** the learner opens it, **Then**
   it shows the same day count and fire as the home page and the calendar, and no current or longest
   streak. [R9]

---

### User Story 3 - Cards due and one more exercise (Priority: P3)

Under the main task the learner sees how many cards are due and, on a computer, one more exercise
from another recent lesson.

**Why this priority**: adds variety and keeps review on time, but the page works without it.

**Independent Test**: with due cards and two unfinished lessons, check both blocks; then with no due
cards and one lesson, check that both are hidden.

**Acceptance Scenarios**:

1. **Given** 8 cards are due, **When** the page opens, **Then** it shows 8 with a button that starts
   the review. **Given** none are due, **Then** the block is hidden. [R12]
2. **Given** another recent lesson with an unfinished exercise, **When** the page opens on a
   computer, **Then** that exercise is offered. **Given** there is none, or the learner is on a
   phone, **Then** the block is hidden. [R13]
3. **Given** a lesson the learner can no longer open, **When** the page opens, **Then** it is not
   suggested anywhere, and study days already earned stay. [R21]

---

### User Story 4 - Start, restart, and nothing left (Priority: P4)

A new learner learns how to start. A learner back after a break is welcomed. A learner who finished
everything is led to the "Luyện tập" page.

**Why this priority**: these are the moments when a learner is most likely to leave.

**Independent Test**: open the page as a new learner (with and without library access), as a learner
back after 5 days, and as a learner with everything finished.

**Acceptance Scenarios**:

1. **Given** a new learner, **When** the page opens, **Then** the fire is not lit, with "Học 10
   phút hoặc xong một bài", the page has a button to "Luyện tập", explains the three exercises in
   one line each, and shows no weekly numbers. [R17]
2. **Given** a new learner without library access, **When** they press the button, **Then**
   "Luyện tập" shows no library. **Given** library access, **Then** the library is there.
   [AC-8, R17, changed by clarification]
3. **Given** the learner's only lesson is still being prepared, **When** the page opens, **Then** it
   says so and does not offer to start it. [R18]
4. **Given** 3 or more missed days, **When** the learner returns, **Then** they see a welcome text,
   the unchanged day count, the fire as it is now and the usual main task, and no text about what
   was lost. [R19]
5. **Given** no suggestion is left, **When** the page opens, **Then** it shows the button to
   "Luyện tập". [R20]

---

### User Story 5 - My daily goal (Priority: P5)

The learner picks 15, 30 or 45 minutes and sees today's progress toward it.

**Why this priority**: a personal target on top of the study day; nothing else depends on it.

**Independent Test**: study 12 minutes, check the bar at each goal value.

**Acceptance Scenarios**:

1. **Given** a learner who never chose, **When** the page opens, **Then** the goal is 30 minutes.
   [R7]
2. **Given** a goal of 30, **When** the learner changes it to 15, **Then** the bar uses 15 from
   today, and the fire and day count do not change. [AC-6, R7]

---

### User Story 6 - My week so far (Priority: P6)

On a computer, three small numbers compare this week with the same days of last week.

**Why this priority**: useful feedback, but the Statistics page already holds the detail.

**Independent Test**: with activity in two weeks, open the page on a Tuesday and check the numbers
and what they are compared with.

**Acceptance Scenarios**:

1. **Given** today is Tuesday, **When** the weekly numbers are shown, **Then** they are compared
   with Monday and Tuesday of last week. [AC-9, R16]
2. **Given** a number lower than last week, **When** it is shown, **Then** there is no red colour or
   warning word. [R16]
3. **Given** nothing in either compared period, or a phone, **When** the page opens, **Then** the
   weekly block is hidden. [R16]

### Edge Cases

- Active time that crosses midnight in the learner's time zone belongs to the day in which it is
  recorded, as today.
- A day that already counted stays counted when the learner changes time zone or daily goal, or
  when the lesson is later removed.
- The learner restarts a finished dictation: the lesson is unfinished again and can be suggested;
  it does not count as a finished lesson a second time.
- A lesson has no quiz, or its quiz is switched off: it is treated as dictation only, so it is not
  offered on a phone.
- A learner studies on another device or in another tab: the home page shows the new state the next
  time it is opened.
- One block of the page cannot be loaded: the other blocks, above all the main task, still work.
- A learner with no lesson of their own but with cards due (lesson removed): the cards are still
  offered.

## Requirements *(mandatory)*

### Functional Requirements

**Home page and navigation**

- **FR-001**: After sign-in the app MUST open on the home page. A direct link to another page MUST
  still open that page. [R1]
- **FR-002**: "Trang chủ" MUST be the first item of the main menu. [R1]
- **FR-003**: On a computer, study tasks MUST come first. Beside them MUST be the fire, the day
  count, the days of the current week with the study days marked, and today's progress. The weekly
  numbers MUST be below. On a phone, the order MUST be fire
  and day count, today's progress, main task, cards. [Layout, R15]
- **FR-004**: The page MUST use the app's existing look. [R2]
- **FR-005**: Moderators MUST see the same page as learners. The administration area MUST NOT
  change.
- **FR-006**: A home page MUST show only its own account's data. [R22]

**Suggestions** (fixed rules; no AI)

- **FR-007**: The main task MUST be the lesson worked on most recently that still has an unfinished
  exercise. If there is none, it MUST be one button that opens "Luyện tập", as the menu opens it.
  The page MUST NOT suggest a lesson that the learner has not started. [R10, changed by
  clarification]
- **FR-008**: For the suggested lesson, the exercise MUST be the one already started; otherwise the
  listening quiz first, then dictation. A lesson without a quiz goes to dictation. [R11]
- **FR-009**: Opening a suggested exercise MUST take one action and resume at the learner's place.
  [AC-1]
- **FR-010**: The number of cards due now MUST be shown with a button to review them, and hidden
  when none are due. [R12]
- **FR-011**: On a computer, "one more exercise" MUST be the next unfinished exercise of another
  recent lesson, and hidden when there is none. A phone MUST NOT show it. [R13]
- **FR-012**: Shadowing MUST NOT be suggested. [R14]
- **FR-013**: On a phone, only the listening quiz and cards MUST be suggested. An unfinished
  dictation MUST be mentioned as waiting on the computer, without a button to start it. [R15]
- **FR-014**: A lesson the learner cannot open, or that is not ready, MUST NOT be offered to start.
  If the learner's only lesson is being prepared, the page MUST say so. [R18, R21]
- **FR-015**: If no suggestion is left, the page MUST show the button to "Luyện tập". [R20]

**Study day, day count and fire**

- **FR-016**: A day MUST count as a study day when the learner has 10 active minutes, summed over
  all exercises and flashcards, or finishes a lesson. What counts as active time, what counts as
  finishing a lesson and how the learner's day is decided do not change. Submitting a listening
  quiz does not count a day by itself. [R3]
- **FR-017**: The day count MUST be the total number of study days. It MUST NOT go down and MUST be
  labelled "ngày đã học", never as days in a row. [R4]
- **FR-018**: The fire MUST be a number from 0 to 100. Each study day fills 10% of the empty part.
  Missed days cost (missed days ÷ 7)² of the fire's strength on the last study day; after 7 missed
  days in a row it is 0. Today is not a missed day until it is over. [R5]
- **FR-019**: The fire MUST give these values. It is shown rounded to a whole number. The rise is
  calculated without rounding; the fade starts from the whole number shown on the last study day.
  [R5, AC-4]

  | Example | Fire |
  |---|---|
  | First study day | 10 |
  | 7 / 14 / 30 study days in a row | 52 / 77 / 96 |
  | Fire at 77, then 1 / 3 / 5 / 7 missed days | 75 / 63 / 38 / 0 |
  | Fire at 38 after missed days, then a study day | 44 |

- **FR-020**: Earlier days MUST be counted again with the rule of FR-016, for the day count, the
  fire and the calendar. Reports already made MUST NOT change. [R6]
- **FR-021**: Before today counts, the page MUST say what is still needed. After it counts, it MUST
  say "Hôm nay đã được tính". [R8]
- **FR-022**: "Chuỗi ngày học" MUST be renamed "Ngày học", show the same day count and fire, keep
  the calendar, and remove "current streak" and "longest streak". [R9]
- **FR-023**: New weekly and monthly reports MUST use the same study-day rule.
- **FR-024**: The values 10 minutes, 10%, 7 days, the fade formula and the goal choices MUST be easy
  to change later, because they are design choices and not proven values.

**Daily goal**

- **FR-025**: The learner MUST be able to choose a daily goal of 15, 30 or 45 minutes; the default
  is 30. A change applies from today. [R7]
- **FR-026**: The goal MUST only drive a progress bar. Missing it MUST NOT change the day count or
  the fire. [R7]

**Weekly numbers**

- **FR-027**: On a computer, the page MUST show sentences done, share correct at the first check and
  cards reviewed for this week, each compared with the same days of last week. Share correct is the
  same figure as on the Statistics page: the average accuracy at the first check, not the share of
  sentences that were fully correct. [R16]
- **FR-028**: A lower number MUST be shown without red colour or warning words. The block MUST be
  hidden when both compared periods are empty. [R16]

**New and returning learners**

- **FR-029**: For a learner with no practice yet, the page MUST show the fire not lit with "Học 10
  phút hoặc xong một bài", show the button to "Luyện tập", explain the three exercises in one line
  each, and show no weekly numbers. A learner without library access MUST NOT be offered the
  library. [R17, AC-8]
- **FR-030**: After 3 or more missed days, the page MUST show a welcome text, the unchanged day
  count, the current fire and the usual main task, and no text about what was lost. [R19]

**Measurement**

- **FR-031**: For SC-007 the system MUST record only daily totals for all learners together: the
  number of home page visits and the number that led to an exercise. It MUST NOT store which account
  visited. SC-005 and SC-006 use the study days already stored. [requirement section 9]

### Key Entities

- **Study day**: one learner's local date that counts, with its active minutes and finished lessons.
- **Day count**: the number of study days of a learner.
- **Fire**: the learner's current rhythm, 0–100, decided by which days are study days.
- **Daily goal**: the learner's chosen minutes per day.
- **Suggestion**: a lesson and one of its exercises, or the due cards, offered now. Decided when the
  page is opened.
- **Home page totals**: for one date, the number of visits and the number that led to an exercise,
  with no link to any account.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A learner with unfinished work is in that exercise, at their place, with 1 action from
  the home page.
- **SC-002**: 100% of the examples in FR-019 give the values shown.
- **SC-003**: No learner's day count is lower after release than the number of study days they had
  before it.
- **SC-004**: On a phone, 0 dictation or shadowing tasks are offered.

Product outcomes, measured 4 weeks before and after release. Targets are set after the first 4
weeks, because there is no baseline yet. For SC-005 and SC-006 the weeks before release are counted
with the new 10-minute rule too.

- **SC-005**: Study days per active learner per week.
- **SC-006**: Share of learners who study again within 7 days after a missed day.
- **SC-007**: Share of home page visits that lead to an exercise (after release only; there is no
  home page before).

## Assumptions

TECHVIFY assumptions (defaults chosen where the requirement is silent; please confirm):

- **Unfinished exercise**: the same as the lesson page shows. Dictation is unfinished until every
  sentence of the current pass is done or skipped. A quiz is unfinished until it is submitted, or
  while a retake is not submitted.
- **Worked on most recently**: the last answer or progress in the quiz or dictation. Only opening a
  lesson, or using Shadowing, does not move it up. When both exercises of a lesson are started, the
  one used last is offered.
- **Visit that led to an exercise**: the learner opened an exercise or the card review from the home
  page itself.
- **Reading the totals**: this version adds no screen for them.
- **Phone**: the same meaning the app uses today to block dictation.
- **Week**: Monday to Sunday in the learner's time zone.
- **Daily goal**: changed on the home page itself. Progress shows whole active minutes of today.
- **Welcome text** (FR-030) stays until today counts.
- **Sign-in target**: accounts that go to the administration area after sign-in keep doing so.

## Dependencies

- Shadowing (spec 008, in progress) records its time as active time.
- The listening quiz (spec 007), flashcards, statistics, reports and library access stay as they
  are.
- PRD F-38, F-40 and F-41 were updated on 2026-12-26. [requirement section 11]

## Risks

- New reports show more study days than old ones, and "studied consistently" comments will appear
  more often, only because the rule is easier.
- A shorter study day may lead some learners to study less than before. The daily goal and SC-005
  help to watch this.
- The phone menu gets one more item and is already full.

## Out of Scope

Trophies, XP, Spirit Fire levels, stickers, animation and visual polish, leaderboard, reminders and
notifications, mistake review, reading exercise, AI assistant, time per exercise.
