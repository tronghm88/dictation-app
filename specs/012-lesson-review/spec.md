# Feature Specification: Lesson review

**Feature Branch**: `012-lesson-review`
**Created**: 2026-12-26
**Status**: Draft
**Input**: User description: "As a learner, I want one review step at the end of a lesson that shows my
results, my progress and main mistakes, and the lesson's words and collocations, so that I know how I
am developing, keep the new words, and know one or two small things to do next. The review opens when
the dictation is finished, and the tasks are chosen by fixed rules, without new AI."

**Source**: `docs/requirements/lesson-review.md` (approved by the owner on 2026-12-26). Tags like [LR2]
point to its rules and [AC-2] to its acceptance criteria.

**Problem**: after a lesson, results are spread over the quiz, the statistics, the reports and the
writing page, and words are inside each sentence. Learners do not see how they did in the whole lesson,
whether they are getting better, or what to do next.

**Goals**: show the results of the whole lesson and the learner's development over time, help them keep
the lesson's words, and give one or two small things to do. It is not an exercise that repeats old
mistakes.

**Changes to earlier rules**: the review replaces the lesson report of spec 001 FR-064 (PRD F-34).
Weekly and monthly reports do not change. It adds practised minutes per lesson to shadowing (spec 008).

**Terms**: *finished lesson* means that every sentence of the dictation is done or skipped for the
first time, as today. A *phrase* is a collocation, phrasal verb or idiom of the lesson. *Mistakes* are
the word mistakes at the first check of a sentence, as in the statistics.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - See how I did in the whole lesson (Priority: P1)

A learner finishes the dictation and opens "Tổng kết". They see the result of every exercise of the
lesson in one place.

**Why this priority**: this is the base of the step. The other parts are built on it.

**Independent Test**: finish the dictation of a lesson with a quiz, open the review, then do the quiz
and open it again. Compare every number with the page of its exercise.

**Acceptance Scenarios**:

1. **Given** a learner who has not finished the dictation, **When** they open "Tổng kết", **Then** it
   says that finishing the dictation opens it, and shows nothing else. [LR3]
2. **Given** a learner who finished only the dictation, **When** they open the review, **Then** they see
   the dictation result, and the other exercises show "chưa làm" without a warning. [LR2, AC-1]
3. **Given** a review opened before, **When** the learner sends the quiz and opens the review again,
   **Then** the quiz scores are there. [LR4, AC-2]
4. **Given** a lesson with all exercises done, **When** the review is open, **Then** each exercise has
   its own result as in FR-006, and there is no score for the whole lesson. [LR7, LR8, AC-3]
5. **Given** a lesson without a quiz, **When** the review is open, **Then** the quiz is not listed.
6. **Given** a phone, **When** the learner opens the review of a finished lesson, **Then** all of it can
   be read. [LR5]

---

### User Story 2 - See if I am getting better (Priority: P2)

The learner sees the dictation result next to their earlier lessons, their two main kinds of mistake,
and whether these happen less often than before.

**Why this priority**: following their own development is the first reason the owner gave for this
feature.

**Independent Test**: with prepared results of 7 finished lessons, open the review of the last one and
check the average, the kinds of mistake and the direction by hand.

**Acceptance Scenarios**:

1. **Given** 7 finished lessons, **When** the review of the seventh is open, **Then** its dictation
   result is compared with the average of lessons 2 to 6. [LR9]
2. **Given** the first or second finished lesson, **When** its review is open, **Then** there is no
   comparison and no empty space or error in its place. [LR9, AC-4]
3. **Given** 9 missing "a/the/to" in 300 words now and 5 in 100 words before, **When** the review is
   open, **Then** it shows 9 mistakes of this kind and says that they happen less often. [LR10]
4. **Given** a B2 lesson after five B1 lessons, **When** the result is lower, **Then** the page says that
   this lesson is at a higher level, with no red colour or warning word. [LR11]
5. **Given** the AI comments are off or fail, **When** the review is open, **Then** everything else is
   there. [LR12, AC-9]

---

### User Story 3 - Keep the words of the lesson (Priority: P2)

The learner sees the words and collocations of the whole lesson in one list, chooses the ones they want
and saves them in one action.

**Why this priority**: today words can be saved only one at a time, inside each sentence.

**Independent Test**: on a lesson where one word is in three sentences and one word is already saved,
check the list, choose 4 items, save, and look at the notebook and the cards.

**Acceptance Scenarios**:

1. **Given** a lesson with 40 items, **When** the list is shown, **Then** phrases come first, 10 items
   are visible, "Xem tất cả" shows the rest, and nothing is chosen. [LR15, LR16]
2. **Given** a word in three sentences, **When** the list is shown, **Then** it is there once, with its
   meaning and one sentence. [LR14, AC-5]
3. **Given** 4 chosen items, **When** the learner saves, **Then** the notebook has 4 more entries, each
   with its card, and the items are marked as saved. [LR16, AC-5]
4. **Given** an item that is already in the notebook, **When** the list is shown, **Then** it is marked
   as saved and cannot be saved again. [LR16]

---

### User Story 4 - One or two things to do next (Priority: P3)

The review gives at most two small tasks: one with the new words and one exercise that is not done. The
app notices when they are done.

**Why this priority**: it turns the review into a next step, but the review is useful without it.

**Independent Test**: open reviews with different results and compare the tasks with FR-020; do each
task and check that it is marked without any action on the review page.

**Acceptance Scenarios**:

1. **Given** a lesson with phrases, writing available and no quiz sent, **When** the review is opened for
   the first time, **Then** there are two tasks: write with at least 2 phrases of the lesson, and do the
   quiz. Each says why it was given. [LR17, LR18, AC-6]
2. **Given** the writing task, **When** the learner sends a text with "threw away" and "sewing machine"
   for review, **Then** the task is done, because "throw away" counts in other forms. [LR19, AC-7]
3. **Given** a lesson where writing is not available and no word saved, **When** the learner saves words
   in the review, **Then** the task to review these words appears. [LR21]
4. **Given** the task to review words, **When** each of its cards was answered "Nhớ" once, **Then** the
   task is done. [LR19]
5. **Given** an open task, **When** the learner skips it, or 7 days pass, **Then** it is no longer shown,
   there is no word such as "late", and scores, study days and the fire do not change.
   [LR20, LR22, AC-8]
6. **Given** a phone and a task that needs a computer, **When** the review is open, **Then** the task
   says so. [LR24]
7. **Given** every exercise done and no new-word task possible, **When** the review is open, **Then** the
   block of tasks is not shown. [LR17]

### Edge Cases

- The learner restarts the dictation of a finished lesson: the review stays open and keeps the result of
  the first time, and says so. Practising known sentences again would look like progress.
- Every sentence was skipped: the review opens, the result is 0, and there are no mistakes to show.
- A lesson was finished before this feature: its review can be opened, and gets its tasks then.
- A lesson was practised before mistakes were recorded in detail: the kinds of mistake are left out,
  and that lesson does not count in the comparison of mistakes.
- Shadowing done before minutes were kept for each lesson: it shows "chưa làm", because the app cannot
  know it.
- The lesson has no words, or they are still being prepared: the list says so, and the rest works.
- A quiz question is removed after the learner sent the quiz: the review shows the new score, as the
  quiz page does.
- A text is being reviewed or could not be scored: the writing result says so, never 0.
- All cards of the task to review words are deleted from the notebook: the task is no longer shown.
- The learner can no longer open the lesson: its review and tasks cannot be opened. Saved words and
  study days stay.
- The learner saves the same items on two devices: each is saved once.
- A moderator changes sentences or words of the lesson: the list shows the new ones. Saved words, tasks
  already given and results do not change.

## Requirements *(mandatory)*

### Functional Requirements

**The review step**

- **FR-001**: "Tổng kết" MUST be the last step of every ready lesson, after the exercises. [LR1]
- **FR-002**: It MUST open when the lesson is finished for the first time, and stay open. No other
  exercise MUST be needed. [LR2]
- **FR-003**: Before that, the step MUST be visible and say what opens it. When the dictation is
  finished, the learner MUST be offered a way to go to the review, without being moved there. [LR3]
- **FR-004**: The review MUST show the current results each time it is opened. [LR4]
- **FR-005**: The review MUST be readable on a phone and a computer. [LR5]

**Results**

- **FR-006**: The review MUST show the result of each exercise that the lesson has. Each number MUST be
  the same as on the page of its exercise, except the dictation after a restart (FR-007). [LR7, AC-3]

  | Exercise | Shown |
  |---|---|
  | Listening quiz | First-listen score and final score of the latest sent try |
  | Dictation | Average sentence score, and share correct at the first check |
  | Shadowing | Minutes practised in this lesson, without a score |
  | Writing | Latest score of each kind the learner wrote, in the form spec 011 shows it |

- **FR-007**: The dictation result MUST be that of the first time the lesson was finished. After a
  restart, the review MUST say this.
- **FR-008**: An exercise that is not done MUST show "chưa làm", without a warning colour or text. [LR2]
- **FR-009**: There MUST NOT be one score for the whole lesson. [LR8]
- **FR-010**: The app MUST keep how long a learner practised shadowing in each lesson. Only the time is
  kept on the server. Recorded audio MUST NOT leave the device, as today. [LR7]

**Progress and mistakes**

- **FR-011**: The average sentence score and the share correct at the first check MUST each be compared
  with the average of the last 5 lessons finished before this one. With fewer than 2 such lessons, no
  comparison MUST be shown. [LR9]
- **FR-012**: The two most frequent kinds of mistake MUST be shown with their number. When FR-011 allows
  a comparison, each MUST say if it happens less often, about as often, or more often than in the same
  earlier lessons, for the same amount of words. [LR10]
- **FR-013**: If the lesson's level is higher than that of most of the earlier lessons compared, the
  review MUST say so. Lessons without a level are not counted for this. [LR11]
- **FR-014**: A lower number or more mistakes MUST be shown without red colour or warning words. [LR11]
- **FR-015**: The strengths, repeated mistakes, suggestions, list of sentences to practise again and AI
  comments of today's lesson report MUST be shown in the review. Its comparison with the lesson before MUST be replaced by FR-011, so there is
  only one comparison. [LR12]
- **FR-016**: This feature MUST NOT add a new use of AI or send anything new to an AI. Every number MUST
  be worked out by code. If the AI comments are missing, everything else MUST work. [LR12, Principle II]
- **FR-017**: Quiz, shadowing and writing results MUST NOT be sent to the AI of the reports. Writing
  results MUST NOT enter the statistics. [LR13, spec 011 FR-048]

**Words and phrases**

- **FR-018**: The review MUST list all words and phrases of the lesson once each, with the meaning, the
  kind and one sentence they come from. Phrases MUST come first, then words at or above the lesson level,
  then the others. The first 10 MUST be shown, the rest on request. [LR14, LR15]
- **FR-019**: The learner MUST be able to choose several items and save them in one action. Each becomes a
  notebook entry with a card, as today. Nothing MUST be chosen in advance. Saved items MUST be marked, and
  saving twice MUST NOT make a second entry. [LR16]

**Tasks**

- **FR-020**: The review MUST give at most 2 tasks, at most one from each group. [LR17, AC-6]

  | Group | Task | Given when | Done when |
  |---|---|---|---|
  | New words | A. Write or rewrite the lesson's text with at least 2 of its phrases | The learner can use writing on this lesson, the lesson has at least 2 phrases, and no text of theirs for it uses 2 yet | A text sent after that and scored uses 2 different phrases |
  | New words | B. Review the words saved from this lesson | A cannot be given, and there are saved words not yet answered "Nhớ" | Each card of the task was answered "Nhớ" once after that |
  | Not done | C. Do the listening quiz; if it is done or there is none, do shadowing | That exercise is not done | The quiz was sent, or shadowing was practised for 1 minute in this lesson |

- **FR-021**: Tasks MUST be chosen by fixed rules, without AI, when the review is first opened, and each
  MUST say why it was given. [LR18]
- **FR-022**: Tasks MUST be given once per lesson and learner and MUST NOT change afterwards. One
  exception: if no new-word task was possible, B MUST be added when the learner saves words of the lesson
  in the review. [LR21]
- **FR-023**: The review MUST notice by itself that a task is done and show it as done. The learner MUST
  NOT have to mark it. [LR19]
- **FR-024**: In task A, a phrase MUST count in its other forms too ("threw away" for "throw away"), and
  MUST NOT count inside text copied from the lesson. The task MUST show the lesson's phrases. [AC-7]
- **FR-025**: The learner MUST be able to skip a task. A task that is not done MUST be hidden after 7
  days. There MUST NOT be words such as "late". [LR20, LR22]
- **FR-026**: Tasks MUST NOT change scores, study days or the fire. The work done for a task counts as
  usual. [LR20]
- **FR-027**: A task MUST open its exercise or its cards. On a phone, a task that needs a computer MUST
  say so instead. [LR23, LR24]

**Reports, study day and home page**

- **FR-028**: New lesson reports MUST NOT appear in the reports list any more. Older ones MUST stay
  readable. Weekly and monthly reports MUST NOT change. [LR6]
- **FR-029**: Time on the review MUST count as active time with the usual rule for pauses. Opening it MUST
  NOT count a study day by itself. [LR25]
- **FR-030**: The home page MUST NOT show tasks in this version. [LR26]

**Privacy and settings**

- **FR-031**: Only the learner MUST be able to see their review, their practised minutes per lesson and
  their tasks. Moderators and administrators MUST NOT. [LR27]
- **FR-032**: These values MUST be changeable by configuration, because they are design choices and not
  proven values: 5 and 2 lessons, 2 kinds of mistake, 10 items, 2 phrases, 1 minute, 7 days, 10 cards,
  and what "about as often" means. [Principle VII]
- **FR-033**: The system MUST record enough to measure SC-007 to SC-009, as daily totals for all learners
  together, without an account. [requirement section 12]

### Key Entities

- **Lesson review**: the view of one learner's results of one finished lesson. It is worked out when it
  is opened and is not a copy of the results.
- **Shadowing time**: how long one learner practised shadowing in one lesson. No audio.
- **Task**: one learner, one lesson, kind (A, B or C), its cards or phrases, the reason, date given, and
  whether it is done or skipped.
- **Word list**: the words and phrases of a lesson, each once.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: From the last sentence of the dictation, a learner is in the review with 1 action.
- **SC-002**: In tests, 100% of the numbers in the review are the same as on the page of their exercise
  (with the exception of FR-007).
- **SC-003**: The review of a lesson with 200 sentences is shown in under 2 seconds.
- **SC-004**: A learner can save 5 words of a lesson in under 30 seconds.
- **SC-005**: For every case of FR-020, the tasks given and their state are as in the table.
- **SC-006**: In a check of everything sent out, this feature adds 0 items sent to an AI.

Product outcomes. They have no targets yet, because there is no baseline. [requirement section 12]

- **SC-007**: Share of finished lessons whose review is opened.
- **SC-008**: Share of opened reviews in which at least one word is saved.
- **SC-009**: Share of tasks done, for each kind. This decides whether tasks made by AI are worth
  building.

## Assumptions

TECHVIFY assumptions (defaults chosen where the requirement is silent; please confirm):

- **First result** (FR-007): the review keeps the first dictation result, as the lesson report does today.
- **Writing "can be used"** (task A): the lesson has a writing question, reviews are switched on, and the
  learner has not withdrawn the agreement. A learner who was never asked may get task A and sees the
  notice of spec 011 when sending.
- **Task B** has at most 10 cards, the last ones saved. New cards are due at once, as today, so it can be
  done on the same day. Words saved later do not join the task.
- **One item once**: items with the same base form and kind are one item. The meaning and sentence shown
  are those of its first place in the lesson. If any of them is saved, the item is marked as saved.
- **About as often**: within 10% of the earlier rate.
- **Earlier lessons** are ordered by the day they were finished, over the learner's own and library
  lessons.
- **Name**: "Tổng kết".

## Dependencies

- **Writing** (spec 011, being planned) for its result and task A. Without it, the review works: writing
  is not listed and task B is used. Its rules may still change while it is planned.
- **Shadowing** (spec 008, in progress). If practised minutes per lesson are added before shadowing is
  released, no practice is missed.
- **Listening quiz** (spec 007), notebook, cards, statistics and reports (spec 001).
- **Home page and study day** (spec 010) for the meaning of a study day.
- No change to the project rules is needed.
- PRD F-34 needs an update.

## Risks

- **Comparing lessons is not exact.** Lessons differ in difficulty, speed and topic, so the comparison
  shows a direction, not a measurement. FR-013 explains only the difference in level.
- **Long page.** Results, progress, words and tasks are many things. The words list is kept short, and
  empty blocks are hidden.
- **Task A asks for the most effort** and uses one of the learner's daily writing reviews. Many learners
  may skip it. SC-009 shows this.
- **Without a weak-point task**, the review shows the main mistakes, but only the list of sentences to
  practise again, which exists today, helps with them. This is the owner's decision for this version.

## Out of Scope

Tasks that repeat weak sentences, tasks made or marked by AI, a score for speech, one score for the
whole lesson, tasks on the home page, reminders, sharing results, a teacher who gives tasks.
