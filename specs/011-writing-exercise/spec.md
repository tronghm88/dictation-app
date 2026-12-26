# Feature Specification: Writing exercise

**Feature Branch**: `011-writing-exercise`
**Created**: 2026-12-26
**Status**: Draft
**Input**: User description: "As a learner, I want to write a short response or an essay about a
lesson, get useful feedback and rewrite my text, so that I use the lesson's ideas and words and learn
to correct my own writing. Nothing is sent for review before I agree to a clear notice, and
corrections stay hidden until I rewrite or ask for them."
(The last part was changed later; see Clarifications.)

**Source**: `docs/requirements/writing-exercise/requirement.md` (approved by the owner on 2026-12-26,
including the rules marked [Proposed]) and `scoring-guide.md` in the same folder (called "the guide"
below). Tags like [W5] point to the requirement's rules, [AC-2] to its acceptance criteria and [G4] to
sections of the guide. The PRD does not describe this exercise, so there are no PRD IDs.

**Problem**: learners listen to a lesson and type what they hear, but never use its ideas and words in
their own sentences, and get no feedback on their own English.

**Goals**: write → get feedback → rewrite, within one study session. The score supports this; it is
not the goal.

**Terms**: a *text* is one learner's answer to one question. A *version* is the text as sent for one
review. *Counted words* are the words left after copied passages are removed. A *passage is copied*
when 8 or more words in a row are the same as in the lesson or the question.

## Clarifications

### Session 2026-12-26

- Q: After a review, which corrections does the learner see, and how? → A: All of them, at once, on
  the learner's own text, like comments in a document: the wrong words marked red and struck through,
  the correction in green, the explanation on hover or tap. More natural wording and collocations are
  a separate list. Each review stays on its own and can be opened again. This replaces "corrections
  stay hidden until the learner rewrites or asks" [W13, AC-6, G7]; a switch "hide answers, I will fix
  them myself", off by default, keeps that way of practising.
- Q: What does the AI remember from earlier reviews? → A: The comments of the earlier reviews of the
  same text only, never scores, and nothing from other texts (option A; constitution v10.0.0).
- Q: Besides the total, does the learner see each criterion? → A: Yes. The level of each of the four
  criteria with a one-sentence reason (option A).
- Q: How long are a learner's texts kept? → A: Until the learner deletes them or the account is
  deleted (option A). There is no automatic deletion.
- Q: Who can use the AI review when it is switched on? → A: Every learner who can open the lesson
  (option A). One switch; no list of accounts.

### Changes from spec 013 (AI cost control), approved by the owner on 2026-12-26

- A user has a limit of all AI calls for each day, and failed calls count (FR-030, FR-037).
- An administrator can set the review limit of one account (FR-037).
- The use and cost of reviews is kept in the shared record of spec 013 (FR-050).
- Administrators may see the number of reviews and the cost for each account (FR-043).
- The sign-up data note says that AI use is counted for each user (FR-045).
- An account made after spec 013 is released gets no AI review until an administrator turns it on, and
  the whole app has a limit of calls a day. This narrows the answer "every learner who can open the
  lesson" above: every learner can write, only an account turned on for AI gets a review.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Write and get feedback (Priority: P1)

A learner opens the writing exercise of a lesson, reads the question, writes a short response, agrees
to the notice, and gets a score, the level of each criterion, their own text with every mistake marked
and corrected, one strength, and one next step.

**Why this priority**: this is the exercise. Without feedback there is nothing to rewrite.

**Independent Test**: on a B1 lesson, write 60–100 words, agree to the notice, send the text, and
compare what is shown with the guide.

**Acceptance Scenarios**:

1. **Given** a B1 lesson with a question ready, **When** the learner opens the exercise, **Then** they
   see the question, the word target 60–100 and a live word count, but no transcript. They can play
   the lesson again. [W8, W9]
2. **Given** a learner in the middle of a text, **When** they close the page and come back later,
   **Then** the text is still there. [W8, AC-2]
3. **Given** a learner who has not agreed to the notice, **When** they try to get a review, **Then**
   the notice is shown first. **When** they do not agree, **Then** nothing leaves the app and they can
   still write and save. [W17, AC-3]
4. **Given** a learner who agreed, **When** the review is ready, **Then** they see the score with its
   label, the level and reason of each of the four
   criteria, their own text with every mistake marked and corrected, one strength with a quote, any
   suggestions for more natural wording, and one next step. [W12, G7]
5. **Given** a review with a comment whose quote is not in the learner's text, **When** the result is
   shown, **Then** that comment is not there. [AC-5, G3]
6. **Given** a review that fails, **When** the learner looks at the page, **Then** the text is kept,
   they can try again, and the number of reviews left has not changed. [W15, AC-7]

---

### User Story 2 - Read the corrections, rewrite and compare (Priority: P1)

The learner reads the marks on their text, changes the text and sends it again. The new review marks
the new version and says what was fixed. Each review can be opened again.

**Why this priority**: rewriting is where the learning happens, and it is the most important number in
the requirement.

**Independent Test**: with a reviewed text, rewrite and send it; check the new marks, the note about
progress, both scores, and that the first review can still be opened.

**Acceptance Scenarios**:

1. **Given** a reviewed text, **When** the learner points at or taps a marked word, **Then** they see
   its correction and why it is wrong. [G7]
2. **Given** a reviewed text, **When** the learner sends a rewrite and its review is ready, **Then**
   they see the new version with its own marks, a note about what was fixed and what still repeats,
   and the first and latest scores. [W13, G7]
3. **Given** a text with two reviews, **When** the learner opens the first one, **Then** they see that
   version with its own marks, suggestions and score.
4. **Given** the switch "hide answers" on, **When** a review is shown, **Then** the marks and
   explanations are shown without corrections, and each correction can be opened. [G7]
5. **Given** any review, **When** the result is shown, **Then** the app does not offer a complete
   rewritten text to copy. [G7]

---

### User Story 3 - A text that cannot be scored (Priority: P2)

A learner whose text is copied, too short, not in English or on another topic is told the reason and
what to do next. They never see a 0 for it.

**Why this priority**: without these checks the scores mean nothing, and a wrong 0 discourages.

**Independent Test**: send answers A-4, A-5 and A-6 of `test-set.md`, and one that is not in English.

**Acceptance Scenarios**:

1. **Given** a text that is mostly copied from the lesson, **When** it is sent, **Then** it is not
   scored and the learner is told to write it in their own words. [W12, AC-4]
2. **Given** a B1 short response of 17 words, **When** it is sent, **Then** it is not scored and the
   learner is told how many words are needed. [G4]
3. **Given** a good English text on another topic, **When** it is sent, **Then** it is not scored and
   the learner is told that it does not deal with the question. [G4]
4. **Given** a text that is both copied and too short, **When** it is sent, **Then** only the first
   reason in the order of FR-024 is shown. [G4]

---

### User Story 4 - Choose short response or essay (Priority: P2)

The lesson level decides which kinds are offered and which one is selected. The learner can change it,
and can do both on one lesson.

**Why this priority**: both kinds are in the first version, but the short response alone already gives
value.

**Independent Test**: open the exercise on an A2, a B1 and a B2 lesson and on one without a level, as a
learner with and without an earlier choice, on a computer and on a phone.

**Acceptance Scenarios**:

1. **Given** a learner who has not chosen before, **When** they open an A2 lesson, **Then** only the
   short response is offered. **When** they open a B2 lesson, **Then** both are offered and the essay
   is selected. [W2, AC-1]
2. **Given** a learner whose last choice was the short response, **When** they open a B2 lesson,
   **Then** the short response is selected. [W3]
3. **Given** a learner whose last choice was the essay, **When** they open an A2 lesson, **Then** only
   the short response is offered. [W3]
4. **Given** a reviewed essay, **When** the learner looks at the result, **Then** the score is a range
   such as "khoảng 5.5–6.5" with "Ước lượng để luyện tập, không phải điểm IELTS chính thức". [G6]
5. **Given** a phone, **When** the learner opens a B2 lesson, **Then** they can write the short
   response, and the essay is named as needing a computer. [W4]

---

### User Story 5 - A good question for every lesson (Priority: P2)

New and existing lessons get their questions without any action by the learner. A learner can report a
bad question, and moderators and administrators can fix it for library lessons.

**Why this priority**: the exercise needs questions, but the first ones can be tested on a few
lessons.

**Independent Test**: check a new and an old lesson for questions; report one as a learner; replace it
as a moderator.

**Acceptance Scenarios**:

1. **Given** a library lesson, **When** two learners open the same kind, **Then** they get the same
   question. [W5]
2. **Given** an existing lesson without questions yet, **When** a learner opens the exercise, **Then**
   it says that the question is being prepared. The learner does nothing, and the question appears
   later. [W6]
3. **Given** a library lesson, **When** a learner reports its question, **Then** moderators and
   administrators see the report without any of the learner's text. [W7, W20]
4. **Given** a moderator who replaces a question, **When** a learner starts a new text, **Then** they
   get the new question. A text that was already started keeps its old question. [W7]

---

### User Story 6 - My data, my control (Priority: P2)

Learners know what is sent and to whom, can withdraw their agreement, delete a text, and tell the owner
that a comment is wrong.

**Why this priority**: this is the first time a learner's own text leaves the app.

**Independent Test**: agree, get a review, withdraw, and try again; delete a text; mark a comment as
wrong and check what is kept; look for learner text in every administrator and moderator page.

**Acceptance Scenarios**:

1. **Given** a learner who agreed, **When** they withdraw in the settings, **Then** no text is sent any
   more until they agree again, and their earlier texts and results stay. [W17]
2. **Given** a text of the learner, **When** they delete it and confirm, **Then** the text, its
   versions, scores and feedback are gone. [W20]
3. **Given** a comment the learner finds wrong, **When** they mark it, **Then** they are first told
   that administrators and moderators can read the comment and the quoted sentence. Readers see only these, never who sent
   them. The system keeps the link to the learner's account. [W16]
4. **Given** any administrator or moderator page, **When** it is opened, **Then** it shows no learner
   text, score or feedback, except what the learner chose to send in scenario 3. [W20, AC-9]
5. **Given** a library lesson that was removed, **When** the learner opens the list of their texts,
   **Then** they can still read and delete the texts of that lesson, but cannot send them for review.

---

### User Story 7 - Daily limit (Priority: P3)

Each learner has 4 reviews a day. They see how many are left and when they can send again.

**Why this priority**: it controls the cost. It matters before opening to more learners.

**Independent Test**: use 4 reviews, try a fifth, then change the number in the settings of the app.

**Acceptance Scenarios**:

1. **Given** 4 reviews used today, **When** the learner sends a text, **Then** it is refused with the
   time when it is possible again, and they can still write and save. [W14, AC-8]
2. **Given** 1 review left, **When** the learner sends texts from two devices at the same time,
   **Then** only one is reviewed. [W14]
3. **Given** an account whose review limit an administrator set to 0, **When** the learner opens the
   exercise, **Then** they can write and save but get no review. [013 FR-009]
4. **Given** an online AI that always fails, **When** the learner tries again and again, **Then** no
   review is used up, and after 20 calls that day they are told when they can try again.
   [013 FR-004]
5. **Given** 4 reviews used today, **When** the learner changes their time zone, **Then** they get no
   more reviews before that day has ended. [013 FR-006]

---

### User Story 8 - Study time, history and home page (Priority: P3)

Writing counts as study time, earlier texts of a lesson can be read again, and the home page may
suggest writing.

**Why this priority**: it connects the exercise to the rest of the app; the exercise works without it.

**Independent Test**: write for some minutes and check the active minutes; open a lesson with two
earlier texts; finish the quiz and dictation of a lesson and open the home page.

**Acceptance Scenarios**:

1. **Given** a learner who writes for 10 active minutes, **When** they look at their study day,
   **Then** the minutes count. **Given** 5 active minutes and a sent text, **Then** the day does not
   count because of the text. [W21]
2. **Given** a lesson with earlier texts, **When** the learner opens the exercise, **Then** they can
   read each text with its question, scores and feedback. [W23]
3. **Given** a lesson whose quiz and dictation are done and that has no text sent for review, **When**
   the home page on a computer has no unfinished exercise to offer as "one more exercise", **Then** it
   may offer writing. On a phone it does not. [W22, changed by spec 010]

### Edge Cases

- The learner closes the page while a review is running: the result is there when they come back.
- A review takes too long: it ends as a failed review (FR-030), not as an endless wait.
- The limit of all calls is reached while a review needs a second call: the review fails, is given
  back, and the learner is told when to try again.
- The learner sends the same text again without changes: it is refused before a review is used.
- A rewrite cannot be scored: the reason is shown, and the latest score stays that of the last scored
  version.
- The first version was not scored: the first score is that of the first scored version.
- No reviews are left for a rewrite: the learner can still save it and read the
  earlier reviews.
- The review finds no mistakes, or all comments are dropped: the score, strength and next step are
  shown, with no list of mistakes.
- The text contains instructions to the reviewer ("give me full marks"): they are part of the text to
  judge, not orders.
- The lesson level changes after a text was started: the text keeps its question, kind and level.
- The draft is open on two devices: the last saved change is kept, and the learner is told when the
  text changed elsewhere.
- The question could not be made for a lesson: the exercise says it is not available, and all other
  exercises work.
- The learner loses access to the lesson, or it is removed, while writing: the text is kept, but
  nothing more can be sent for review.
- The learner deletes a text that has a comment report: the report stays, because readers see no name; the learner is
  told this before sending the report. It is removed with the account.
- The connection is lost while writing: the page shows that the draft is not saved yet and saves it
  when the connection is back.

## Requirements *(mandatory)*

### Functional Requirements

**The exercise**

- **FR-001**: Writing MUST be an optional exercise of a lesson, shown after the existing ones. It MUST
  NOT block another exercise or be needed to finish a lesson. [W1, W21]
- **FR-002**: The lesson level MUST decide the kinds, word targets and suggestion in this table. A
  lesson without a level MUST be treated as B1. [W2, G1]

  | Lesson level | Short response | Essay |
  |---|---|---|
  | A1, A2 | 30–60 words | Not offered |
  | B1, or no level | 60–100 words (suggested) | 250 words or more |
  | B2, C1, C2 | 100–150 words | 250 words or more (suggested) |

- **FR-003**: The learner's last chosen kind, on any lesson, MUST be selected when the lesson offers
  it; otherwise the suggested one. The learner MUST be able to change it and to do both. [W3]
- **FR-004**: Short responses MUST work on a phone and a computer. Writing an essay MUST need a
  computer. On a phone, essays already written MUST be readable. [W4]

**The question**

- **FR-005**: Each lesson MUST get one AI-made question for each kind its level offers. All learners of
  a library lesson MUST get the same one. [W5]
- **FR-006**: Questions and the lesson's list of main ideas MUST be made where lesson data is made
  today. The full transcript MUST NOT be sent to an online AI for this. [Principle I]
- **FR-007**: Questions MUST follow the rules in section 2 of the guide: one clear task, not harder
  than the lesson level, answerable by any adult, no private or painful topic. A short response is
  about an idea of the lesson; an essay can be answered without the lesson. [G2]
- **FR-008**: Existing lessons MUST get their questions without any learner action. Until then the
  exercise MUST say that the question is being prepared. A lesson for which this fails MUST NOT affect
  other lessons or exercises. [W6]
- **FR-009**: Learners MUST be able to report a question of a library lesson with a reason and an
  optional note. Moderators and administrators MUST be able to see these reports and to edit or
  replace the question. Reports MUST NOT show the learner's text or scores. Changes MUST be recorded
  as other moderator changes are. [W7, Principle III]
- **FR-010**: On their own lesson, a learner MUST be able to ask for a new question, a limited number
  of times. [W7, see Assumptions]
- **FR-011**: A text MUST keep the question, kind and level it was started with.

**Writing**

- **FR-012**: The page MUST show the question, the word target and a live word count, and let the
  learner play the lesson again. [W8, W9]
- **FR-013**: The page MUST NOT show the lesson's transcript or translations. [W9]
- **FR-014**: The draft MUST be saved automatically, without a button, and MUST be there on any device
  later. The page MUST show whether it is saved. [W8]
- **FR-015**: The app MUST NOT try to detect or say that a text was written by an AI. [W10]
- **FR-016**: A text MUST have a maximum length that can be sent, well above the word targets. The
  learner MUST be told before sending when it is passed. [see Assumptions]

**Agreement and what is sent**

- **FR-017**: Before the first review the learner MUST see a short notice and agree. It MUST say which
  text is sent, to which company, why, and "do not write private information about yourself or
  others". The date and the version of the notice MUST be kept. [W17]
- **FR-018**: Without agreement, writing and saving MUST work and nothing MUST be sent. The learner
  MUST be able to withdraw in the settings; from then on nothing more is sent. [W17]
- **FR-019**: If the company or the purpose changes, the learner MUST agree again before the next
  review.
- **FR-020**: Only these MUST be sent for a review: the question, the learner's text, the lesson level,
  a short list of the lesson's main ideas and, when the same text is reviewed again, the comments of
  its earlier reviews. Scores, criterion levels, other texts, name, email, account number, audio and
  the full transcript MUST NEVER be sent. The fixed instructions sent with them, including the kind of
  writing and which language to explain in, hold no learner data. [W18, Clarifications]
- **FR-021**: Copied passages MUST be replaced by a mark before the text is sent, so that a learner who
  pastes the transcript does not cause it to leave the app. [W18, see Assumptions]
- **FR-022**: The review MUST be possible to switch off without a new release. The rest of the exercise
  MUST then still work.

**Checks before scoring**

- **FR-023**: These cases MUST NOT be scored, and MUST never be shown as 0. The learner MUST get the
  reason and a next step, and no other feedback. [W12, G4]

  | Case | Short response | Essay |
  |---|---|---|
  | Not mainly English | Not scored | Not scored |
  | Copied: too few counted words remain because of copied passages | Not scored | Not scored |
  | Far too short (counted words) | Under half of the minimum: under 15, 30 or 50 | Under 150 |
  | Another topic: does not deal with the question at all | Not scored | Not scored |

- **FR-024**: The cases MUST be checked in the order of the table, and only the first one MUST be told.
  [G4]
- **FR-025**: The first three cases MUST be decided by code before anything is sent, and MUST NOT use a
  review. [G3]
- **FR-026**: A text over its target MUST lose no points. A short response over the target MUST get a
  short note. [G4]

**Review and score**

- **FR-027**: An online AI MUST choose a level for each of the four criteria, with a quote from the
  text as proof and a short reason, using the scoring guide of the kind. A short response is judged
  against the lesson level; an essay is not. [W11, W12, G5, G6]
- **FR-028**: Code MUST check that every level is in its allowed range and that every quote is in the
  learner's text. A comment whose quote is not there MUST be dropped. A level whose quote is not there
  MUST NOT be used, and the review then counts as failed. Level 0 for "nothing to judge" needs no
  quote. [G3, AC-5]
- **FR-029**: Code, not the AI, MUST apply the limits for short texts and work out the score. [G3–G6]

  | | Short response | Essay |
  |---|---|---|
  | Levels | 0 to 5 | 1 to 9 |
  | Limit when a little short | From half to under the minimum: criterion 1 at most 3 | 150–199 words: criterion 1 at most 4. 200–249: at most 5 |
  | Score | Sum of the four levels × 5 (0–100) | Mean of the four, to the nearest half; a tie goes up |
  | Shown as | The score and a label: below 50 "Cần luyện thêm", 50–74 "Khá", 75 and above "Tốt" | A range of half a point each side, inside 1–9, with "Ước lượng để luyện tập, không phải điểm IELTS chính thức" |

- **FR-030**: If a review fails or takes too long, the text MUST be kept, the learner MUST be able to
  try again, and no review MUST be used up. [W15] Each call to the
  AI still counts toward the limit of all calls (FR-037). [013 FR-004]
- **FR-031**: The learner MUST be able to leave the page during a review and find the result later.

**Feedback and rewrite**

- **FR-032**: Feedback MUST be shown on the learner's own text. It MUST show the level of each of the four
  criteria with a one-sentence reason; a reason MUST NOT contain a correction; when the short-text
  limit lowers a level, the learner MUST be told. It MUST have every mistake the review
  finds, each marked where it is, with its kind, a short explanation and its correction; one strength
  with a quote; suggestions for more natural wording and collocations, at most 5, fit for the lesson
  level; and one next step. A suggestion is not a mistake and MUST NOT change the score. A mistake
  whose place cannot be found MUST be listed without a mark. [G7, Clarifications]
- **FR-033**: Corrections MUST be shown with the review: the wrong words marked and struck through,
  the correction beside them, the explanation on hover or tap. Colour MUST NOT be the only sign. No explanation, reason, note about progress, strength or next step MUST contain a
  correction. The learner MUST be able to hide the corrections and
  fix the mistakes themselves; this choice is off at first and is remembered. [Clarifications]
- **FR-034**: After a rewrite, the first and the latest score MUST be shown together, with a short note
  about what was fixed and what still repeats. The learner MUST be able to rewrite more than once, and
  to open every earlier review of the text. [W13, Clarifications]
- **FR-035**: Explanations MUST use the learner's language setting. Quotes and corrections MUST stay in
  English. A correction MUST cover only the words that are wrong. A number that is not in the
  learner's text MUST NOT appear in any free text of the AI that is shown. [Principle II] The app MUST NOT write the answer
  for the learner or offer a whole rewritten text. [G7]
- **FR-036**: The learner MUST be able to mark a comment as wrong. They MUST be told before sending
  what is kept and who can read it: the comment and the sentence it quotes, read by
  administrators and moderators, who never see who sent them. The learner MUST also be told that the
  system keeps the report linked to their account. No administrator or moderator page or response
  holds that link. [W16, owner decisions 2026-12-26]

**Daily limit**

- **FR-037**: Each learner MUST have 4 reviews a day, counted over all lessons and both kinds; a
  rewrite uses one. The day MUST be the learner's own day, and a change of time zone MUST NOT give
  more reviews before that day ends. The number MUST be changeable by configuration, and an
  administrator MUST be able to set it for one account, also to 0. The limit of all AI calls of
  spec 013 (20 a day) applies as well. [W14, 013 FR-004, FR-006, FR-009]
- **FR-038**: The learner MUST see how many reviews are left. When none is, sending MUST be refused
  with the time when it is possible again; writing and saving MUST still work. [W14, AC-8]

**Privacy**

- **FR-039**: Only the learner MUST be able to see their texts, scores and feedback. [W20]
- **FR-040**: Texts, scores and feedback MUST be kept until the learner deletes them or the account is
  deleted; there is no automatic deletion. The learner MUST be able to delete a text at any time,
  with its versions, scores and feedback. This MUST NOT give a review back. [W20]
- **FR-041**: When a learner deletes their own lesson, its texts MUST be deleted with it, after a
  warning.
- **FR-042**: When an administrator removes a library lesson, learners' texts on it MUST be kept. The
  learner MUST be able to find, read and delete them in a simple list, but MUST NOT get new reviews for
  them. The same applies when a learner loses access to the lesson. [owner decision 2026-12-26]
- **FR-043**: Apart from comment reports (FR-036), administrators MUST see only counts and costs:
  totals, and the number of reviews and the AI cost for each account (the page of spec 013).
  Moderators MUST see neither. [W20, 013]
- **FR-044**: Texts and feedback MUST NOT appear in the app's logs or error messages.
- **FR-045**: The data note at sign-up MUST mention learners' texts, and that the app counts each
  user's use of AI and that administrators can see the numbers. [requirement section 9, 013 FR-017]

**Study day, history and home page**

- **FR-046**: Writing time MUST count as active minutes, with the same rule for pauses as the other
  exercises. A sent text MUST NOT by itself count a study day. [W21]
- **FR-047**: The learner MUST be able to see earlier texts and scores of a lesson. [W23]
- **FR-048**: Statistics and AI reports MUST NOT include writing scores or texts. [W23]
- **FR-049**: On a computer, the home page MAY suggest writing as "one more exercise" for a lesson
  whose listening quiz (if it has one) and dictation are done. A phone MUST NOT suggest it, because
  spec 010 (clarified 2026-12-26) does not show that block on a phone. Writing MUST NOT be the main
  task. [W22, changed by spec 010 FR-011]

**Measurement**

- **FR-050**: The AI use and cost of every review MUST be recorded from the first day, in the shared
  record of spec 013, one entry for each call, with no text or lesson. The review MUST NOT run
  without that record. [requirement section 10, 013 FR-012 to FR-014]
- **FR-051**: Each review MUST be kept with the versions of the question, the guide and the AI model
  that made it, so results can be checked later. It is deleted with the text; only totals stay.
- **FR-052**: The system MUST record enough to measure SC-009 to SC-012, without keeping any text for
  this.
- **FR-053**: Word targets, limits, number of comments, time limits and labels MUST be changeable by
  configuration, because they are design choices and not proven values. [Principle VII]

### Key Entities

- **Writing question**: the task for one lesson and one kind, with its level and version. Belongs to
  the lesson.
- **Main ideas**: a short list of a lesson's ideas, used to judge texts. Belongs to the lesson.
- **Text**: one learner's answer to one question: kind, level, current draft. Belongs only to the
  learner.
- **Version**: the text as sent for one review.
- **Review**: the result for one version: state (running, done, not scored with a reason, failed), four levels with reasons and quotes, score, strength, mistakes with their places and corrections,
  suggestions, note about progress, next step.
- **Agreement**: that a learner agreed to a version of the notice, and when; or withdrew.
- **Question report**: a learner's report on the question of a library lesson.
- **Comment report**: a comment marked as wrong, with the sentence it quotes. It is linked to the learner's
  account inside the system only.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: At least 90% of reviews are shown in under 1 minute. This is a proposal, to be measured.
- **SC-002**: 100% of the strengths, mistakes and suggestions shown, and every criterion level above 0,
  quote words that are in the learner's text.
- **SC-003**: In a check of everything sent out, 0 items are other than those in FR-020, and 0 are sent
  for a learner without agreement.
- **SC-004**: 0 administrator or moderator pages show learner writing, except comment reports.
- **SC-005**: The same answer scored 3 times differs by at most 10 points (short response) or half a
  point (essay), and weak, middle and strong answers are always in the right order. [G9, AC-10]
- **SC-006**: All special cases of the test set are caught. [G9, AC-10]
- **SC-007**: Deferred by the owner on 2026-12-26: not in this version. Scores are checked by code and by the score test (SC-005,
  SC-006). Was: on at least 20 real answers, the AI within one level of a human scorer on at least 80%
  of the criteria. [G9, AC-10]

Product outcomes. They have no targets yet, because there is no baseline. [requirement section 12]

- **SC-009**: Share of learners who finish a lesson and also send a text.
- **SC-010**: Share of reviewed texts that are rewritten. This is the most important number.
- **SC-011**: Average change between the first and latest score of the same text. Corrections are
  visible before the rewrite, so this shows that learners apply them, not that their English has
  improved.
- **SC-012**: Share of comments marked as wrong.

## Assumptions

TECHVIFY assumptions (defaults chosen where the requirement is silent; please confirm):

- **Another topic uses a review**: only the AI can decide this case, so the review has been made and
  paid for. The other three cases are free (FR-025).
- **Copied passages are not sent** (FR-021): the requirement forbids sending the full transcript, but a
  learner could paste it into the text. The first test sent texts with nothing removed, so scoring must
  be tested again with this rule.
- **Maximum length** (FR-016): 300 words for a short response and 800 for an essay.
- **Own lessons** (FR-010): no moderator may read a learner's own lesson, so there is no report; the
  learner asks for a new question, at most 2 times per kind and lesson, as for quizzes.
- **New text**: after a review, a learner can start a new text for the same question. Earlier ones stay
  in the list. There is one unfinished text per lesson and kind.
- **Phone**: the same meaning the app uses today to block dictation. When the essay would be selected
  on a phone, the short response is selected instead.
- **Playing the lesson again** is free: any part, any number of times.
- **Home page**: an unfinished quiz or dictation comes before writing. Writing is suggested only when
  the learner has sent no text for that lesson.
- **Spelling and simple grammar**: section 3 of the guide lists them under "code counts", but does not
  say how the count is used, and the first test did not use one. The AI judges them for now; no count
  is shown.
- **Comment reports show no name** (FR-036): readers need the comment, not the person. Only the
  kind, lesson level and date are shown with it, not the lesson.
- **Who can write**: every learner and moderator who can open the lesson.

## Dependencies

- **Project rules**: this feature needs constitution v10.1.0 (approved by the owner on 2026-12-26). It
  allows the online review of a learner's text after agreement, with the earlier
  comments of the same text for a rewrite (Principle I), criterion levels chosen
  by AI (Principle II), comment reports read by administrators and moderators (FR-036; Principles I
  and III), and writing questions and their reports handled by moderators (FR-009; Principle III).
- **AI cost control (spec 013)**: the shared record of calls and the limit of all calls must exist
  before the review is built ([contracts/ai-usage.md](./contracts/ai-usage.md)).
- **Provider terms**: the owner confirms that texts are not used for training and how long they are
  kept. **Not checked yet.** The review MUST stay switched off for learners until this is done. [W19]
- The learner home page and the 10-minute study day (spec 010), the listening quiz (spec 007), the
  lesson editor and reports of moderators (spec 005), and the lesson level (spec 004).
- The rule that the app is not opened to more people before legal advice still applies.

## Risks

- **The marks may be wrong.** There is no comparison with a human scorer in this version (SC-007). The first test used few texts written for the test, and the expected
  results were not from an examiner. Guide A was then changed and its last changes were not tested.
- **Main ideas only.** In the first test the scorer could read the whole lesson. With only a short list,
  "uses ideas from the lesson" may be marked less well. Test again before release.
- **AI-made questions are not tested.** The questions in the test set were written by hand. The A2 and
  B2 questions, and very short, copied and off-topic essays, were not tested either.
- **Private information.** Learners may write about themselves in spite of the notice, and that text is
  then sent. A quoted sentence in a comment report may also hold private information.
- **Cost** grows with the number of learners. The daily limit and FR-050 help to watch it.

## Out of Scope

A complete rewrite by AI, chat about the text, sharing texts with others, a teacher role, a timer or
exam mode, saving new words from feedback, official IELTS scores, writing in statistics and AI reports,
detection of texts written by an AI. [requirement section 11, W10, W23]
