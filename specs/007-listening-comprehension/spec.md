# Feature Specification: Listening Comprehension Exercise (Listening Quiz)

**Feature Branch**: `007-listening-comprehension`  
**Created**: 2026-12-24  
**Status**: Draft  
**Input**: User description: "I want to build new study flow. For listen exercise I want to allow
users do it in 2 steps as 2 kinds of listening exercise. Beside current dictation exercise, users
can do Listen exercise: users will listen whole the audio or video, then reply a set of questions
and to be scored. The set of questions is generated from the transcript after the AI model
transcripts the video or audio; these questions should fit the estimated CEFR level. Number of
questions also depends on the level and length of the audio/video. Max is 10, I think so. For UI,
on a video or audio detail page, I think we should have 2 tabs or same UI as long as good UX."

**Source document**: "Feature requirement – Listening Quiz", written by the owner, 2026-12-24
(<https://claude.ai/artifact/9CEigaXVbwKUkENsnHxZXt>). Where this spec and that document differ,
the owner's later decisions in Clarifications apply.

**Context**: Today a lesson has one exercise: dictation, sentence by sentence (spec 001, spec 002).
The worker already transcribes each lesson and estimates its CEFR level on the local model
(spec 004 US7). This feature adds a second exercise on the same lesson, the **listening quiz**
("listening comprehension"): read multiple-choice questions, listen to the whole video or audio
a limited number of times, answer, and get two scores. The two exercises are presented as two
steps of one lesson. The PRD does not describe this exercise; this feature supplements it.

## Clarifications

### Session 2026-12-24

- Q: Must the learner finish the quiz before dictation? → A: No. Both tabs are always open. The
  quiz is step 1 and is suggested first.
- Q: How is the quality of AI questions controlled for library lessons? → A: Questions are shown
  to learners as soon as they are created. Admins and moderators can edit, delete and recreate
  them afterwards, and learners can report a wrong question (constitution v7.0.0).
- Q: Is the quiz available on phones? → A: Yes, on phones and desktop. Dictation stays desktop
  only.
- Q: How do lessons prepared before this feature get questions? → A: Automatically, for every
  ready lesson (library and learners' own), without any click.
- Q: Do question jobs for old lessons wait behind new lessons? → A: No. One queue, oldest first,
  as today (spec 004). The owner accepts that new lessons may wait while old lessons are done.
- Q: Does a submitted quiz count the day for the streak? → A: No. Only the active time counts.
- Q: Which tab opens when a learner comes back to a lesson? → A: The tab they used last on that
  lesson.

### Session 2026-12-24 (after the requirement document)

- Q: The document has a "Tạo quiz" button; automatic creation was chosen before. Which one? →
  A: Ignore the button. Quizzes are created automatically by a worker job.
- Q: The document speaks of 1–5 minute videos cut into parts of about 3 minutes. What about
  longer videos? → A: Keep the earlier rule: one quiz per lesson, for the whole lesson, with no
  cutting into parts; the number of questions follows length and level, at most 10.
- Q: When is a reported question removed from the score? → A: After a moderator or admin accepts
  the report. It is then removed for everyone and scores are calculated again.
- Q: What does "at most 3" short replays count? → A: 3 short replays in total for one try of one
  quiz.
- Replaced by the document: unlimited replay while answering (now limited, FR-017 to FR-020),
  questions hidden until the lesson was heard (now shown first, FR-016), one score (now two,
  FR-026), 4 options (now 3, FR-004), every question must be answered (blanks allowed, FR-024),
  transcript hidden after submitting (now shown, FR-028).

### Session 2026-12-24 (after the first quality test)

- Q: The check for questions answerable without listening left 4 of 12 lessons with no quiz. What
  changes? → A: Prefer questions that need listening; use the others only to reach 3 (FR-012).
- Q: A learner's lesson enters the library with its quiz. Keep it? → A: Yes. Approving or moving
  the lesson into the library approves its quiz too.
- Q: The caption cover on the quiz screen (YouTube terms)? → A: Removed from the quiz (FR-021).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Do the listening quiz (Priority: P1)

A learner opens a ready lesson and chooses the quiz. They read the questions, then start the
first listen of the whole video or audio and may choose answers while listening. After the first
listen they submit, or listen a second time. After the second listen they can also replay a few
short parts, then submit. They see two scores, the correct answers, the sentences that prove
them and the transcript.

**Why this priority**: this is the new exercise itself and the reason for the feature.

**Independent Test**: with a lesson that already has a quiz, do one try with two listens, change
some answers in the second listen, submit, and check both scores against the answers.

**Acceptance Scenarios**:

1. **Given** a lesson with a quiz and no try yet, **When** the learner opens it, **Then** all
   questions and options and the button to start listen 1 are shown, and no transcript, sentence
   list, translation, vocabulary, correct answer or evidence sentence is shown.
2. **Given** listen 1 is playing, **When** the learner chooses an answer, **Then** it is saved and
   playback continues.
3. **Given** listen 1 is playing, **When** the learner tries to seek or change speed, **Then**
   nothing changes; pause and resume work and do not use another listen.
4. **Given** listen 1 has ended, **When** the learner looks at the page, **Then** they can submit
   or start listen 2 (at 0.75x or 1x).
5. **Given** the learner starts listen 2, **When** they change an answer, **Then** the first
   answers stay as they were when listen 2 started and only the final score can change.
6. **Given** listen 2 has ended, **When** the learner plays short parts, **Then** they can do it
   3 times in total and a fourth play is not possible.
7. **Given** some questions are blank, **When** the learner presses submit, **Then** they are
   asked to confirm; after confirming, blank questions count as wrong.
8. **Given** 5 questions, 3 correct at the end of listen 1 and 5 correct at submit, **When** the
   result is shown, **Then** the first-listen score is 60, the final score is 100 and the number
   of listens is shown next to them.
9. **Given** a submitted try, **When** the result is shown, **Then** each question shows the
   chosen and correct answer and the evidence sentence, the transcript is shown, and listening is
   free (any part, seek, speed).
10. **Given** the page is refreshed or the connection drops during a listen, **When** the learner
    returns, **Then** the answers are kept, playback continues from where it stopped and no extra
    listen is used.

---

### User Story 2 - Quizzes are created by the worker, fitted to the level (Priority: P1)

When the worker prepares a lesson, it also creates the quiz from the transcript. The questions
match the lesson's CEFR level. The number of questions depends on the length of the lesson and on
its level, with a maximum of 10. Lessons prepared before this feature get quizzes by themselves.

**Why this priority**: without questions there is no exercise. It can be built and checked on its
own, before any learner screen exists.

**Independent Test**: prepare lessons of different lengths and levels and check the number and
mix of questions, the structure of each question, and that each answer is proved by the
transcript.

**Acceptance Scenarios**:

1. **Given** a B1 lesson of 5 minutes, **When** preparation finishes, **Then** it has a quiz of 6
   questions: 1 main idea, 4 detail, 1 inference.
2. **Given** a C1 lesson of 20 minutes, **When** preparation finishes, **Then** it has one quiz of
   10 questions and never more.
3. **Given** a generated question with no evidence in the transcript, **When** the quiz is stored,
   **Then** that question is not in it. **Given** at least 3 questions that need listening, **Then**
   no question that can be answered without listening is in it.
4. **Given** fewer than 3 questions pass the checks, **When** preparation finishes, **Then** the
   lesson is ready for dictation and the quiz is shown as not available.
5. **Given** a lesson that was ready before this feature, **When** the feature is switched on,
   **Then** the worker creates its quiz by itself, without downloading or transcribing the lesson
   again.

---

### User Story 3 - Two exercises on one lesson page (Priority: P2)

The lesson page shows the two exercises as two tabs with step numbers: "1 · Nghe hiểu" (quiz)
and "2 · Nghe chép" (dictation). The title and the level badge stay above the tabs. Each tab
shows its own progress. The learner's lesson lists show which exercises are done.

**Why this priority**: it connects the two exercises into one study flow. Each exercise can be
tested before the tabs are polished.

**Independent Test**: open a lesson, switch between the tabs, and check that each tab keeps its
own state and that the lesson tile shows the progress of both exercises.

**Acceptance Scenarios**:

1. **Given** a lesson with a quiz and no practice by the learner, **When** they open it, **Then**
   the tab "1 · Nghe hiểu" is selected and the tab "2 · Nghe chép" can be opened at any time.
2. **Given** a learner who has used one of the two tabs on a lesson, **When** they open the
   lesson again, **Then** the page opens on the tab they used last.
3. **Given** the learner switches tabs while the lesson is playing, **When** the other tab opens,
   **Then** playback stops; the quiz listen is not used up and can be resumed.
4. **Given** a lesson without a quiz, **When** the learner opens it, **Then** dictation works as
   before and the quiz tab says why it is not available.
5. **Given** dictation progress on a lesson from before this feature, **When** the page shows two
   tabs, **Then** that progress is unchanged.
6. **Given** a phone, **When** the learner opens a lesson, **Then** they can do the quiz, and the
   dictation tab asks them to use a computer.

---

### User Story 4 - Retake and see past results (Priority: P2)

After submitting, the learner can do the quiz again. Each try is kept. A later try is labelled
"Làm lại".

**Why this priority**: it matches the existing rule that a learner can practise a completed
lesson again (spec 001), but the first try does not depend on it.

**Independent Test**: submit, retake, submit again, and check that both tries are stored, the
second is labelled "Làm lại" and both are shown.

**Acceptance Scenarios**:

1. **Given** a submitted quiz, **When** the learner presses "Do it again", **Then** all answers
   are empty, the listen limits start again, and the old result is kept.
2. **Given** two tries, **When** the learner opens the quiz, **Then** they see the first try and
   the latest try, and the latest one is labelled "Làm lại".

---

### User Story 5 - Report and fix bad questions (Priority: P3)

AI-generated questions can be wrong or unclear. Learners report them; the people responsible for
a lesson fix or remove them.

**Why this priority**: needed for trust in library lessons, but the quiz works without it.

**Independent Test**: report a question, accept the report as a moderator, and check that the
question is gone for the next learner and that past scores are calculated without it.

**Acceptance Scenarios**:

1. **Given** a library lesson, **When** its quiz is created, **Then** learners can use it at once,
   without approval.
2. **Given** a submitted result on a library lesson, **When** the learner reports a question,
   **Then** the report appears in the Reports view of moderators and admins with the question, the
   reason and the note, without the learner's answers or score, and no score changes yet.
3. **Given** a report, **When** a moderator or admin accepts it, **Then** the question leaves the
   quiz for everyone and past first-listen and final scores are calculated over the remaining
   questions.
4. **Given** a report, **When** it is dismissed, **Then** the quiz and all scores stay the same.
5. **Given** a learner's own lesson with bad questions, **When** the learner asks for a new quiz,
   **Then** a new one replaces the old one and past results are kept.
6. **Given** a moderator changed the words of sentences in a library lesson (spec 005), **When**
   a moderator or admin opens its quiz, **Then** they are told it may be out of date and can
   create it again.

---

### Edge Cases

- A lesson shorter than the minimum length, or with fewer than 3 valid questions, has no quiz.
- A very long lesson (up to the 30-minute limit of spec 004): one quiz, with questions spread over
  the whole lesson. Two listens can take up to 60 minutes.
- A lesson with no CEFR level (estimate off or failed, no confirmed level): the quiz is created
  for B1 and the badge does not claim a level.
- The admin confirms a level that differs from the level the quiz was made for: the admin is told
  and can create it again. It is not replaced automatically.
- The quiz is replaced while a learner is doing it: the learner is told it changed and starts a
  new try on the new quiz; nothing from the old try is submitted.
- The learner already saw the transcript (did dictation first): the quiz is still allowed and
  scored.
- The learner opens the dictation tab during a quiz try: dictation works as usual. The listen
  limits apply to the quiz tab only, and switching tabs does not reset them.
- The YouTube video cannot play: no listen is used and the player error is shown.
- The connection drops at submit: the answers stay on screen and the learner can submit again;
  one submit never creates two results.
- The learner opens the same try on two devices: the listen limits are shared, and only one
  result is created.
- Accepted reports or deletions leave fewer than 3 questions: no new try can start. Past scores
  are calculated over what remains; with none remaining, no score is shown.
- Many old lessons at switch-on: their quiz jobs share the one queue and the worker's daily cap
  (50), so a new lesson added later waits behind them. With N old lessons the wait can be about
  N / 50 days.
- A learner's lesson is moved or accepted into the library: its quiz goes with it.
- A library lesson is removed: past quiz results are kept, as for dictation (spec 004).
- A learner deletes their own lesson: its quiz, tries and results are removed with it, as
  dictation attempts are today.

## Requirements *(mandatory)*

### Functional Requirements

**Quiz creation**

- **FR-001**: The worker MUST create one quiz per lesson, for the whole lesson, as part of lesson
  preparation. This applies to YouTube and audio lessons, both library and learners' own. No
  learner action is needed.
- **FR-002**: Questions MUST be created by the local model on the worker, and the worker MUST send
  the result through the API. Transcripts MUST NOT be sent to an external AI service
  (constitution Principle I).
- **FR-003**: When quiz creation is on, the system MUST create a quiz by itself for every ready
  lesson that has none. It MUST NOT queue the same lesson twice, one failed lesson MUST NOT stop
  the others, and a failed lesson MUST stay "not available" after the normal job attempts until
  someone asks again. Creating a quiz for a ready lesson MUST use the stored transcript, MUST NOT
  count toward a learner's daily new-lesson quota, and MUST count as one job toward the worker's
  daily cap.
- **FR-004**: Each question MUST be multiple choice in English with 3 options and exactly one
  correct option.
- **FR-005**: The number of questions MUST follow this table, then the level change, and MUST stay
  between 3 and 10.

  | Lesson length | Base number |
  |---------------|-------------|
  | under 3 min | 4 |
  | 3 to under 7 min | 6 |
  | 7 to under 15 min | 8 |
  | 15 min or more | 10 |

  Level change: A1–A2: −1; B1–B2: 0; C1–C2: +1.

- **FR-006**: A quiz MUST aim for 1 main-idea question, inference questions for about one fifth of
  the total (at least 1), and detail questions for the rest (for 5 questions: 1, 3, 1). If checks
  drop questions, the remaining quiz is still used when it has at least 3.
- **FR-007**: The wording and difficulty of questions and options MUST fit the lesson's CEFR level.
- **FR-008**: The level used MUST be the confirmed level for a library lesson (the suggested one
  until it is confirmed), the estimated level for a learner's own lesson, and B1 when there is
  none.
- **FR-009**: Questions MUST follow the order in which their answers are heard and MUST be spread
  over the whole lesson.
- **FR-010**: Each question MUST keep the transcript sentence or sentences that prove the correct
  answer (evidence).
- **FR-011**: Code MUST check every generated question before it is stored: correct structure, 3
  different non-empty options, exactly one correct option, a question text that is not a
  duplicate, and evidence that exists in the lesson's transcript (constitution Principle II).
- **FR-012**: Questions without evidence MUST be dropped. Questions that can be answered without
  listening MUST be left out, except that just enough of them are used to reach the minimum of 3
  (owner decision 2026-12-24). With fewer than 3 questions even then, no quiz MUST be published.
- **FR-013**: Each quiz MUST be stored with its level, prompt version and model name.
- **FR-014**: Creating a quiz MUST NOT make lesson preparation fail. Quiz creation MUST be able to
  be turned on or off in configuration.
- **FR-015**: The table, level change, minimum, maximum and minimum lesson length (default 45
  seconds) MUST be in configuration (constitution Principle VII).

**Doing the quiz**

- **FR-016**: The questions and options MUST be shown before the first listen. The learner MUST be
  able to choose and change answers at any time before submitting, also during playback.
- **FR-017**: Before submitting, the learner MUST get at most 2 listens of the whole lesson. The
  second is optional and starts only after the first has ended. Submitting MUST be possible after
  the first listen has ended.
- **FR-018**: After the second listen has ended, the learner MUST be able to replay short parts of
  20 to 40 seconds, at most 3 plays in total for one try.
- **FR-019**: Before submitting, the first listen MUST play at 1x; the second listen and short
  parts MUST allow 0.75x or 1x. Pause MUST be allowed and MUST NOT use another listen. Seeking
  MUST NOT be possible.
- **FR-020**: After submitting, listening MUST be free: any part, seeking and speed.
- **FR-021**: Before submitting, the quiz tab MUST NOT show the transcript, sentence list,
  translations or vocabulary, and correct answers and evidence MUST NOT be sent to the learner's
  device. Videos are loaded with captions off; the app does not cover the YouTube player, so a
  learner whose YouTube settings force captions turns them off there (owner decision 2026-12-24).
- **FR-022**: The server MUST keep the listens and short replays used and the chosen answers. A
  refresh or lost connection MUST NOT use another listen; answers MUST be kept and playback MUST
  continue from where it stopped, on any device.
- **FR-023**: The first answers MUST be fixed when the second listen starts, or at submit when
  there was only one listen. Later changes MUST affect only the final score.
- **FR-024**: The learner MUST be able to submit with blank questions after confirming.
- **FR-025**: The number of listens, number of short replays, length of short parts and allowed
  speeds MUST be in configuration.

**Scoring and result**

- **FR-026**: Code MUST compute two scores, each as correct answers / number of questions × 100,
  rounded to a whole number: the **first-listen score** from the first answers and the **final
  score** from the answers at submit. A blank counts as wrong. No AI takes part in scoring.
- **FR-027**: The number of listens and short replays MUST be shown next to the scores and MUST
  NOT change them.
- **FR-028**: The result MUST show both scores and, per question, the first and final answer,
  right or wrong (with icon and text, not colour alone), the correct answer, the evidence
  sentence and a replay of that part. It MUST also show the lesson transcript.
- **FR-029**: The learner MUST be able to retake the quiz with new listen limits. Each try MUST be
  stored, later tries MUST be labelled "Làm lại", and stored answers MUST NOT be changed.
- **FR-030**: Time spent listening and answering MUST count as active study time (spec 001
  FR-071). Submitting MUST NOT count as a completed lesson and MUST NOT by itself make a day a
  study day.

**Lesson page**

- **FR-031**: The lesson page MUST show the two exercises as two tabs with step numbers, with the
  title and level badge shared above them. Tabs MUST work with the keyboard.
  *(Changed 2026-12-26 by [spec 008](../008-shadowing-practice/spec.md): there is a third tab,
  "Shadowing", without a step number, and the tabs are shown also when the lesson has no quiz or the
  quiz is switched off.)*
- **FR-032**: The page MUST open on the tab the learner used last on that lesson. With no last
  tab: dictation when the learner already has dictation progress or the lesson has no quiz, else
  the quiz. On a phone, a lesson with a quiz MUST open on the quiz.
  *(Changed 2026-12-26 by [spec 008](../008-shadowing-practice/spec.md): the tab used last can also
  be "Shadowing".)*
- **FR-033**: Dictation behaviour, shortcuts and saved progress MUST NOT change. Dictation
  shortcuts MUST NOT act while the quiz tab is open.
- **FR-034**: Lesson lists MUST show the status of each exercise (not started, in progress, done
  with the latest final score).
- **FR-035**: The quiz MUST work on phones and desktop. Dictation stays desktop only (spec 001
  FR-082).

**Question quality and access**

- **FR-036**: New and recreated quizzes MUST be available to learners without approval.
- **FR-037**: A learner MUST be able to ask for a new quiz for their own ready lesson, at most a
  configured number of times per lesson (default 2).
- **FR-038**: The admin and moderators MUST be able to see, edit, delete and recreate the
  questions of library lessons. Changes MUST be written to the audit log. An edit MUST NOT change
  stored results.
- **FR-039**: After submitting, a learner MUST be able to report a question of a library lesson
  with a reason (wrong correct answer, unclear question, answer not in the audio, other) and an
  optional note. Learners' own lessons have no question reports.
- **FR-040**: Question reports MUST appear in the Reports view of moderators and admins (spec
  005), who can accept or dismiss them. The same rules as wrong-answer reports apply to who
  reported. A report MUST NOT show the learner's answers or score.
- **FR-041**: Accepting a report MUST remove the question from the quiz for everyone and MUST
  recalculate both scores of past tries without it. Stored answers MUST NOT change. The action
  MUST be written to the audit log.
- **FR-042**: A learner MUST be able to open the quiz only for lessons they can open today (own
  lessons, and library lessons when they have library access).
- **FR-043**: Answers, scores and listen counts are practice data: only the learner who made them
  MUST be able to read them. Admins and moderators MUST NOT see them.

### Key Entities *(include if feature involves data)*

- **Quiz**: the questions of one lesson at one version: level used, prompt version, model name,
  date, status (ready, not available, possibly out of date).
- **Question**: text, type (main idea, detail, inference), 3 options, the correct option, evidence
  sentences, order, and whether it was removed.
- **Quiz Try**: one learner on one quiz: listens used, short replays used, playback position,
  chosen answers, fixed first answers, submitted or not, first-listen score, final score, date,
  retake or not. Belongs to the learner only.
- **Question Report**: one learner's report on one question of a library lesson: reason, note,
  date and status (open, accepted, dismissed).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A learner sees both scores and per-question feedback in under 2 seconds after
  submitting.
- **SC-002**: At least 95% of prepared lessons that are longer than the minimum length have a
  quiz.
- **SC-003**: In a human review of 100 questions from at least 10 lessons of different levels, at
  least 90% have exactly one defensible correct answer proved by the evidence, and cannot be
  answered without listening (questions used only to reach the minimum, FR-012, are reviewed for
  the first part only).
- **SC-004**: In the same review, at least 80% of quizzes are judged to fit the lesson's level.
- **SC-005**: Creating a quiz adds at most 3 minutes to the preparation of a 30-minute lesson on
  the current worker machine.
- **SC-006**: A first-time learner can find, complete and submit the quiz without help.
- **SC-007**: Existing dictation tests pass without changes to expected behaviour.
- **SC-008**: In tests, refreshing, changing device or losing the connection never gives more
  listens or short replays than the configured limits.

## Assumptions

**From the requirement document**

- The quiz reuses the existing player, job queue and worker.
- The listen limits are for practice honesty, not exam security.

**TECHVIFY assumptions (to confirm)**

- The document's mix of 1 main-idea, 3 detail and 1 inference question is scaled to quizzes of 3
  to 10 questions as in FR-006.
- Short parts are cut at sentence boundaries and shown to the learner by their time, without
  text.
- The document does not mention a written explanation, so none is created; the evidence sentence
  explains the answer.
- Lesson lists show the latest final score.
- There is no time limit.
- Questions on learners' own lessons cannot be reported, because no moderator may read those
  lessons (constitution Principle III). The learner asks for a new quiz instead (FR-037).
- No quiz statistics screen and no AI report section in this version.
- The SC-002 to SC-005 targets are proposals. They have not been measured with the current local
  model; the plan should include a short quality and speed check on real lessons first.

**Dependencies**

- The local model on the worker must produce usable questions within SC-003, including the check
  that a question cannot be answered without listening (FR-012). Code alone cannot decide that,
  so the plan must define and test how it is checked. If the target is not met, the scope or the
  model choice must be discussed again.
- The CEFR level estimate (spec 004 US7) and the lesson editor (spec 005).
- The player must be able to block seeking for both YouTube and audio lessons before submit.
  YouTube captions are not covered in the quiz (FR-021).
- Constitution v7.0.0 (approved 2026-12-24) allows moderators and administrators to read quiz
  question reports on library lessons.
- Phase-B rules still apply: nothing here opens the app to more people.
