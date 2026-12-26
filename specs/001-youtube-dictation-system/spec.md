# Feature Specification: YouTube Dictation System (Phase A)

**Feature Branch**: `001-youtube-dictation-system`
**Created**: 2026-12-05
**Status**: Draft
**Input**: User description: "tôi muốn xây dựng 1 hệ thống như file PRD đã mô tả, và tổ chức code
theo monorepo, cùng 1 repo git nhưng các service là 1 service và deploy độc lập, có thể có share
library nếu cần."
**Source document**: `PRD – YouTube Dictation App.md` (Draft v0.1, 2026-11-16). PRD IDs
(US-, F-, H-, NFR-, AD-, R-) are cited in brackets for traceability.

## Clarifications

### Session 2026-12-05

- Q: Where does the sentence translation shown after completion come from? → A: The worker
  translates each sentence into Vietnamese during preparation, with the local LLM, and stores
  it with the sentence.
- Q: What happens when the learner practises a completed lesson or sentence again? → A: The
  learner can restart a lesson or redo any sentence; each try is a new attempt and earlier
  attempts are kept; hints and replay count restart at 0; a lesson counts as completed for the
  streak only the first time, while active minutes from re-practice still count.
- Q: What is kept when the learner leaves in the middle of a sentence? → A: Replay count,
  check count, hint level and revealed words are kept and resume on any device; the typed text
  is not kept, so the learner types again.
- Q: How does partial replay work, and what happens when a corrected answer changes the number
  of words? → A: Partial replay is chosen as a time range on the sentence's time bar, not as a
  range of words (replaces PRD F-07 word-range selection). A corrected answer is stored
  permanently and applies only to that learner's own copy of the video. Word timings are still
  computed and stored on the server (for sentence splitting, low-confidence marking and later
  re-splitting) but are not used for replay.
- Q: Which devices does phase A target, and is dictation available on mobile? → A: Desktop
  first: dictation by typing is desktop-only. The React PWA has a responsive mobile layout for
  adding videos, the video list, flashcard review, notebook, statistics, streak and reports.
  Opening a dictation lesson on mobile shows a message to use a computer. Reading practice,
  voice dictation and speaking practice are later phases.
- Q: How are word errors classified, and who writes the comments on them? → A: Code classifies
  errors with simple rules (missing, extra, wrong word, missing function word, inflection,
  word boundary, spelling); there is no rule-based "sound-alike" type. Code selects the
  repeated error pairs that need a comment (for example their→there) and sends them, with the
  aggregated statistics, to an AI that only writes comments.
- Q: Where do AI reports run? → A: The backend calls a cloud AI provider directly (no worker
  job). Provider and model are configurable (for example Anthropic, OpenAI or Google Gemini).
  Input is anonymised: aggregated statistics and selected error pairs, no account data, no audio,
  no full transcripts. The local AI on the worker is used only to build lesson data from videos
  (constitution 2.0.0).
- Q: Should the app offer auto-repeat of the current sentence (PRD F-06)? → A: No. Auto-repeat
  is removed; the learner replays manually (button or shortcut), and each manual replay counts
  for the hint ladder (H-01).
- Q: Should vocabulary extraction and sentence translation move to a cloud AI? → A: No. They
  stay on the local AI of the worker, because sending video sentences to a third party adds
  copyright and provider-terms risk (PRD R-02). Revisit only after legal advice (before phase B).
- Q: What does the AI return for a report? → A: Only JSON that matches a fixed schema: insight
  codes from a fixed catalogue and references to items in the input, no free text and no
  numbers. Insights that depend only on numbers are chosen by code rules; the AI handles only
  semantic judgements (for example which error pairs are sound-alike confusions, and which
  type of video to suggest). The backend renders the final text in the learner's language from
  templates and fills in numbers from the input.

### Session 2026-12-10 (owner decisions during implementation)

- Q: Are contractions normalised before comparing ("I'm" = "I am")? → A: No. A contraction
  sounds different, and recognising it by ear is part of the practice. "I'm" and "I am" are
  different answers in both directions (FR-026, US2 scenario 3). Supersedes PRD F-11 on this point.
- Q: What does the hint word frame show? → A: One slot per original word of the sentence, sized
  and shown as written (capitals, apostrophes, digits); punctuation stays outside the slot.
  Grading still compares normalised tokens. `revealedWordIdx` counts original words.
- Q: Can a word of 1–2 letters be a near-miss? → A: No (`nearMiss.minWordLen = 3`): typing "in"
  for "on" is hearing another word, and the mark would give the short word away (prototype v6.2).
- Q: Do partial (time-range) replays count toward the hint ladder or the score, and is the
  first play of a resumed sentence a replay? → A: Range replays do not count; the first play of
  a resumed sentence counts as a replay (kept as implemented).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Add a YouTube video and get a ready lesson (Priority: P1)

The learner pastes a YouTube link from the web or the phone. The video goes into a queue. The
home worker prepares it in the background: it transcribes the audio, finds the timing of every
word, and splits the transcript into sentences. The learner sees the status of every video in a
list and can open the lesson when it is ready. [US-01, F-01..F-03, PRD §7]

**Why this priority**: without a ready lesson there is nothing to practise. This is the entry
point of the whole product.

**Independent Test**: paste a link to a 10-minute English video, wait for the next worker run,
and check that the video becomes "ready" with sentences and word timings.

**Acceptance Scenarios**:

1. **Given** the learner is signed in, **When** they paste a valid YouTube link, **Then** the
   video appears in the list with status "queued".
2. **Given** the learner already added the same video, **When** they paste its link again,
   **Then** the existing lesson opens and no new job is created. [F-02]
3. **Given** a queued video, **When** the worker finishes processing it, **Then** the status
   becomes "ready" and the lesson can be opened.
4. **Given** processing fails, **When** the learner opens the video list, **Then** the status is
   "failed" and the latest error reason is shown. [F-03, NFR-10]
5. **Given** the link is not a valid YouTube video, **When** the learner submits it, **Then** the
   system rejects it with a clear message and creates no job.

---

### User Story 2 - Practise dictation sentence by sentence (Priority: P1)

The learner opens a ready lesson. The video plays inside the app, one sentence at a time, and
stops at the end of the sentence. The learner can replay the sentence, select a time range to
replay only that part, change speed, and type what they hear. When they press Enter, the answer
is checked word by word. The sentence is completed at 100% match after normalisation. The
learner can skip a sentence, report a wrong answer, or correct the answer. Progress is saved and
continues on another computer. Dictation is a desktop feature (clarification 2026-12-05).
[US-02..US-05, F-04..F-18]

**Why this priority**: this is the core value of the product.

**Independent Test**: open a ready lesson, complete three sentences (one correct, one skipped,
one with a corrected answer), close it in one desktop browser, and reopen it in another browser
or computer at the right sentence.

**Acceptance Scenarios**:

1. **Given** a sentence is active, **When** the learner presses play, **Then** only that
   sentence plays and playback stops at its end, with a small padding at both ends. [F-05, F-10]
2. **Given** a sentence is being practised, **When** the learner selects a time range on the
   sentence's time bar (for example 3.2 s to 5.0 s), **Then** only that range plays. The time bar
   shows no words and no word count. [F-07, changed by clarification 2026-12-05]
3. **Given** the expected answer is "I'm 20", **When** the learner types "I'm twenty" and
   presses Enter, **Then** the sentence is marked correct; typing "I am twenty" is **not**
   correct, because recognising a contraction by ear is part of the practice. [F-11, H-03,
   changed by owner decision 2026-12-10]
4. **Given** a completed sentence, **When** it is shown, **Then** the translation, subtitles and
   low-confidence words (shown faded) become visible. [F-17, H-03, H-10]
5. **Given** the expected answer is wrong, **When** the learner corrects it, even to a different
   number of words, **Then** grading and hints use the corrected answer from then on, in every
   later session, and time-range replay still works. [F-16]
6. **Given** the learner stopped at sentence 12 on one computer, **When** they open the lesson on
   another computer or browser, **Then** the lesson continues at sentence 12. [F-18]
7. **Given** the learner is on a computer, **When** they use keyboard shortcuts, **Then** they can
   replay the sentence, replay the selected range, go to previous/next sentence and submit.
   [F-09]
8. **Given** the learner replayed sentence 12 nine times, revealed one word and typed half of
   it on one computer, **When** they open the lesson on another computer, **Then** sentence 12 shows replay
   count 9, hint level 2 and the revealed word, and the input is empty.
9. **Given** the learner is on a phone, **When** they open a dictation lesson, **Then** they see a
    message to practise dictation on a computer, and no player or input is shown.
10. **Given** a completed lesson, **When** the learner restarts it or redoes one sentence,
   **Then** a new attempt starts with hints and replay count at 0, and earlier attempts stay in
   the history.
11. **Given** a 7-second sentence, **When** the learner presses Alt+2, **Then** the range becomes
   2.0 s – 4.0 s and plays at once, without counting as a replay; Alt+4 gives 6.0 s – 7.0 s,
   Alt+5 does nothing, and Alt+0 sets the whole sentence again. [F-07, F-09] (added 2026-12-23,
   #20261223-104558)

---

### User Story 3 - Hint ladder unlocked by replays (Priority: P1)

While typing, the learner gets more help the more times they replay the sentence, not the more
times they check. There are four hint levels plus "show full sentence". The learner sees a
counter "replayed **N** times / checked **Y** times" whose colour changes when a new level
unlocks, and the message "More hints unlocked". The learner never sees the thresholds or level
names. [PRD §4.4, H-01..H-11]

**Why this priority**: the hint ladder is the agreed learning design (approved prototype v6.2)
and decides whether learners get stuck.

**Independent Test**: on one sentence, replay it until each threshold is reached and check that
the right hints, colours and messages appear, using the acceptance criteria in PRD §4.4.

**Acceptance Scenarios**:

1. **Given** a new sentence, **When** it plays for the first time, **Then** the replay count stays
   at 0; each later replay of the whole sentence (at the primary or the secondary speed) adds 1;
   range plays do not. [H-01] (changed 2026-12-10, #20261210-104042; was: "each later replay
   (full sentence or slow speed) adds 1")
2. **Given** level 0, **When** the learner presses Enter, **Then** they see only "correct" or
   "incorrect", and proper-noun hint chips are visible. [H-03, H-09]
3. **Given** level 1 is unlocked, **When** the learner types "professor whit" and presses Enter,
   **Then** "Professor" is filled in, "whit" is shown struck through in red in the slot of
   "Whitmore" with its placeholder under it, and later slots show "not yet" and are not marked
   wrong. [H-05] (changed 2026-12-11, #20261211-090000; was: "only "Professor" is filled in; later
   slots show "not yet" and are not marked wrong")
4. **Given** level 2 and a sentence with three "the", **When** the learner types "story ship
   person the", **Then** all four words show at their positions; **When** they add one more
   "the", **Then** exactly two "the" show and the third stays a placeholder. [H-07]
5. **Given** level 1 or higher, **When** the learner hovers a 2-letter
   placeholder, **Then** the placeholder keeps its 2 dashes and an eye icon shows above it;
   **When** they click it, **Then** the word shows in blue and must still be typed to pass.
   [H-08]
6. **Given** the thresholds 2 / 4 / 6 / 8 replays, **When** each one is reached, **Then**
   the replay number changes colour at that moment and the UI shows no threshold or level name.
   [H-02] (changed 2026-12-23, #20261223-102117; was: "**Given** the test thresholds 5 / 8 / 11 / 14 replays")
7. **Given** a word with 1–2 wrong letters, **When** the answer is checked at level 1 or higher,
   **Then** the word shows in yellow, wrong letters are marked, missing letters show as `‸`, and
   the correct letters are not revealed. [H-06]
8. **Given** the learner edits the text after a check, **When** the hint area is visible, **Then**
   it fades and shows "Press Enter to check again". [H-04]
9. **Given** a completed sentence, **When** its score is calculated, **Then** it is
   100 − 3 × replays − 10 × revealed words, minimum 10; "show full sentence" or skip gives 0.
   [H-11]
10. **Given** a new sentence with no replay, **When** the learner checks a wrong answer twice,
   **Then** level 1 opens after the second check and "Đã mở thêm gợi ý" is shown; 1 replay and
   1 wrong check together open nothing. [H-01] (added 2026-12-23, #20261223-102117)

---

### User Story 4 - Vocabulary and flashcard notebook (Priority: P2)

After a sentence is completed or skipped, the learner sees its vocabulary, collocations,
phrasal verbs and idioms with meanings in English and Vietnamese. They can save an item to
the notebook with one tap, or select any phrase in the sentence to add it by hand. Saved items
are reviewed with simple text flashcards in five Leitner boxes. [US-06, US-07, F-20..F-27]

**Why this priority**: turns each video into learning material, but dictation works without it.

**Independent Test**: complete a sentence, save one suggested item and one manual phrase,
then review both cards and check the box and next review date after "Remember" and "Forget".

**Acceptance Scenarios**:

1. **Given** a sentence is not completed or skipped, **When** the learner looks at it, **Then** no
   vocabulary is shown. [F-23]
2. **Given** a prepared lesson, **When** vocabulary is shown, **Then** every item matches words
   that exist in the source sentence; items that do not match were removed during
   preparation. [F-22]
3. **Given** a vocabulary item, **When** the learner taps "+", **Then** it is saved to the notebook
   with a link to its source sentence. [F-24]
4. **Given** a new card, **When** it is created, **Then** it starts in box 1. **When** the learner
   taps "Remember", **Then** it moves up one box (box 5 stays at 5); **When** they tap "Forget",
   **Then** it goes back to box 1. Next review is after 1, 2, 4, 8 or 16 days by box. [F-26]
5. **Given** a card, **When** it is shown, **Then** the front is the word or collocation, and the
   back is the meaning (English, Vietnamese) and the source sentence as text. [F-27]

---

### User Story 5 - Practice statistics and error types (Priority: P2)

From the first release, every sentence attempt is logged. The system classifies each wrong word
by error type and shows a statistics screen: share of each error type, hardest sentences, and
weekly trends. [F-30..F-33]

**Why this priority**: the data must be collected from day one so that later analysis has
history, but the screen itself is secondary.

**Independent Test**: complete a lesson with known mistakes (for example "recieve", "go store",
"want" for "wanted") and check the logged attempts and the error types on the statistics screen.

**Acceptance Scenarios**:

1. **Given** a sentence attempt, **When** it ends, **Then** the log has full replays, partial
   replays with their time ranges, checks, hints used, time spent, first-check accuracy, and whether
   it was completed or skipped. [F-30]
2. **Given** "recieve" for "receive", **When** errors are classified, **Then** the type is
   `spelling`; "go store" for "go to the store" gives `missing_function_word`; "want" for
   "wanted" gives `inflection`; "alot" for "a lot" gives `word_boundary`; "their" for "there"
   gives `spelling` (2 letters differ); an unrelated word gives `wrong_word`; a missing or extra
   word gives `missing` or `extra`. [F-31, FR-061]
3. **Given** logged practice, **When** the learner opens statistics, **Then** they see error type
   shares, the hardest sentences, and the weekly trend, with speech rate per sentence available
   for comparison. [F-32, F-33]

---

### User Story 6 - AI evaluation reports (Priority: P3)

After each lesson, and each week and month, the learner gets a short report: strengths,
repeated mistakes, comparison with the previous period, suggested types of videos, and
sentences to practise again. Numbers, the list of repeated mistakes and most insights are
computed by code rules. A cloud AI provider (chosen in configuration) adds only semantic
insights, for example that some error pairs are sound-alike confusions, and returns them as
codes. The backend writes the final text in the learner's language.
[US-08, F-34..F-36, changed by clarification 2026-12-05]

**Why this priority**: valuable but depends on statistics data.

**Independent Test**: finish a lesson and check that a lesson report appears at once with
rule-based insights, that AI insights are added within a few minutes, that every number in it
matches the statistics, that its stored input contains no account data or sentences, and that
switching the configured provider or the learner's language still produces a correct report.

**Acceptance Scenarios**:

1. **Given** a completed lesson, **When** the system generates the report, **Then** the report
   appears at once with rule-based insights, and AI insights are added within 5 minutes; this
   also works when the worker is off. [F-34]
2. **Given** any report, **When** it is compared with the statistics for the same period, **Then**
   every number in it matches. [F-35]
3. **Given** a report, **When** it is opened later, **Then** the input data used to create it,
   and the provider and model that wrote it, are still available for checking. [F-35, R-07]
4. **Given** the learner confused "their" and "there" 5 times this week, **When** the weekly
   report is generated, **Then** the AI input contains the pair with its count, the AI can mark
   it as a sound-alike confusion, and the report shows "their → there (5 times)" with the count
   taken from the input; the AI input contains no email, name, user ID, audio or sentences.
5. **Given** the AI provider is unavailable or AI reports are turned off, **When** a report is
   generated, **Then** the report shows its rule-based insights, the AI part is retried later
   (or marked unavailable), and practice is not affected.
6. **Given** the AI returns a code that is not in the catalogue or a reference that is not in the
   input, **When** the output is checked, **Then** that item is dropped and never shown.
7. **Given** a ready report in Vietnamese, **When** the learner switches the language to English,
   **Then** the same report is shown in English without calling the AI again.

---

### User Story 7 - Daily streak and heatmap (Priority: P3)

*(Changed 2026-12-26 by [spec 010](../010-learner-home-page/spec.md): a day counts after 10 active minutes, not 30. The current
and longest streak are replaced by the total number of study days and a fire from 0 to 100. Where
the text below says otherwise, including scenario 4, spec 010 applies.)*

The learner sees the current streak, the longest streak and a calendar heatmap of study days.
A day counts when the learner studies actively for at least 30 minutes, or completes at least
one dictation lesson. [US-09, F-38..F-40]

**Why this priority**: supports the habit, but depends on practice data.

**Independent Test**: create activity on several days (one with 30+ active minutes, one with a
completed lesson, one with neither) and check the streak and heatmap.

**Acceptance Scenarios**:

1. **Given** 31 minutes of active dictation and flashcard study on a day, **When** the day is
   evaluated, **Then** it counts as a study day. [F-38]
2. **Given** gaps of more than 2 minutes without interaction, **When** active time is
   calculated, **Then** those gaps are not counted. [F-38]
3. **Given** the last sentence of a lesson is completed at 23:50 Asia/Ho_Chi_Minh time, **When**
   the day is evaluated, **Then** the lesson counts for that day, not the next one. [F-38, F-39]
4. **Given** several study days in a row, **When** the learner opens the streak screen, **Then**
   current streak, longest streak and heatmap are correct. [F-40]
5. **Given** a lesson completed yesterday, **When** the learner completes it again today in 10
   minutes, **Then** today's completed-lesson count does not increase, and the 10 minutes count
   as active time.

---

### Edge Cases

- The video cannot be embedded, is removed, or is private: the job fails with a clear reason;
  for an existing lesson the player shows an error. [R-09]
- The video is not in English or has no speech: preparation fails or the lesson is marked with
  low confidence; the learner is told why.
- The worker is off for days: learning of ready lessons continues; new videos stay "queued".
  [NFR-09, R-10]
- A job stays "processing" for more than 2 hours: it goes back to "queued"; after 3 attempts it
  becomes "failed". [PRD §7]
- The same job result is sent twice: no duplicate lesson data is created. [PRD §7]
- The daily limit of videos to process is reached: the remaining videos wait for the next day.
  [PRD §7]
- A word could not be timed (often a number): its timing is estimated from its neighbours.
  [PRD §7 step 4]
- The learner selects a time range that is very short or reaches outside the sentence: the
  range is limited to the sentence's start and end, and a minimum length is applied.
- A corrected answer has a different number of words than the recognised text: grading and
  hints use the corrected answer; time-range replay is not affected. [F-16]
- A word appears several times in a sentence: hints show it only as many times as the learner
  typed it. [H-07]
- A proper-noun hint is wrong (e.g. "lemon" for "Iemon"): the learner can report it. [H-09, F-15]
- YouTube captions are on: the app hides the caption area or lets the learner hide the video
  while practising. [H-10]
- The learner opens a dictation lesson on a phone or a narrow screen: a message asks them to use
  a computer; the rest of the lesson page (vocabulary, notebook links) is not required on
  mobile.
- The connection drops while practising: the learner can keep typing and checking the
  current sentence (checking needs no server), and is told clearly when progress could not
  be saved. Full offline practice is not required (see Assumptions).
- A worker device token is revoked: that worker can no longer fetch or submit jobs. [AD-07]

## Requirements *(mandatory)*

### Functional Requirements

**Accounts and access**

- **FR-001**: The system MUST require sign-in for every learner function. [NFR-01]
- **FR-002**: The system MUST let the learner register a home worker through a device
  confirmation flow, and MUST let them revoke a worker. [AD-07, PRD §8.2]
- **FR-003**: A worker MUST only be able to fetch jobs, submit results and report failures; it
  MUST NOT access learner functions. [NFR-01]
- **FR-004**: Each learner MUST see only their own videos, lessons, notebook, statistics and
  reports. [NFR-04]

**Videos and lesson preparation**

- **FR-010**: Learners MUST be able to add a video by pasting a YouTube link from web or phone.
  [F-01, AD-02]
- **FR-011**: The system MUST NOT create a second job for a video the same learner already
  added. [F-02]
- **FR-012**: The video list MUST show status `queued`, `processing`, `ready` or `failed`, and
  the latest error for failed videos. [F-03, NFR-10]
- **FR-013**: The worker MUST prepare each video by transcribing the speech, timing every word,
  splitting into sentences, translating each sentence into Vietnamese, and extracting
  vocabulary. [PRD §7, H-03]
- **FR-013a**: Sentence translations MUST be produced by the local AI on the worker during
  preparation and stored with the sentence; a lesson MUST NOT wait for translation when it is
  opened. If a sentence has no translation, the completed sentence is shown without one.
  [H-03, NFR-05, NFR-07]
- **FR-014**: Sentence splitting MUST follow configurable rules: split at punctuation and at
  pauses longer than 0.6 s, at most about 30 words or 15 s per sentence. [PRD §7 step 5]
  (changed 2026-12-11, #20261211-165505; was: "at most about 15 words or 8 s per sentence" — 19
  of the 120 spoken sentences in the first real video had 16–24 words and were cut inside a
  phrase; the owner accepts some longer sentences)
- **FR-014a**: When a sentence over the limits is cut, the order of cut kinds MUST be kept
  (after a comma / semicolon / colon / dash, then before a connector word, then right before a
  clause found by the grammar parser, then the other fallbacks), so a piece stays one complete
  idea. A cut inside a phrase found by the parser (a noun phrase such as "a circle-shaped |
  pattern", a verb or noun with its preposition such as "growing | under the ground", an
  auxiliary with its verb) MUST be avoided while another cut is possible. Among cuts of the same kind, a cut with at least
  `segmentation.cutPauseS` of silence (default 0.15 s, configurable) MUST win over a more balanced
  cut without one; a pause MUST NOT make a later kind win over an earlier one. (added 2026-12-11,
  #20261211-165505)
- **FR-014b**: After splitting, the worker MUST log, per job, the sentence boundaries with less
  than `segmentation.tightGapS` of silence (default 0.08 s, configurable) and the overlapping ones,
  with the first examples (sentence index, silence, the words on both sides). The check MUST NOT
  change the sentences or fail the job. (added 2026-12-11, #20261211-165505)
- **FR-014c**: At a sentence boundary with less than `segmentation.endTrimMaxGapS` of silence
  (default 0.05 s, configurable; 0 turns it off), the worker MUST move the end of the sentence and
  of its last word to `segmentation.endTrimTailS` (default 0.04 s) after the last 10 ms frame of
  that word that is louder than `segmentation.endTrimSilenceDb` (default −20 dB) below the word's
  loudest frame, keeping at least `segmentation.endTrimMinWordS` (default 0.08 s) of the word. It
  MUST NOT move any start, the next sentence or the last sentence of the lesson, and MUST leave the
  end unchanged when the word sounds up to its end, is silent or interpolated, or the audio cannot
  be read; it MUST NOT fail the job. (added 2026-12-23: word alignment gives the pause after a word
  to that word, so a sentence played its pause and the start of the next sentence; on the first
  edited lesson the moderator cut 0.13–0.47 s from the end of 17 of 21 sentences)
- **FR-015**: The system MUST keep raw word timings and the preparation version, so sentences
  can be re-split later without downloading audio again. [PRD §7]
- **FR-016**: The worker MUST process at most N videos per day (default 1, configurable), with
  a random delay, and MUST NOT process videos in parallel. [PRD §7, R-05]
- **FR-017**: Downloaded audio MUST be deleted after processing, also when processing fails,
  and MUST never leave the worker machine. [NFR-05]
- **FR-018**: Failed or stuck jobs MUST be retried up to 3 times, then marked failed. [PRD §7]

**Dictation practice**

- **FR-020**: Videos MUST play through the embedded YouTube player; the app MUST NOT play
  downloaded media. [F-04, AD-06]
- **FR-021**: The system MUST play the current sentence from its start to its end and stop
  automatically, with 150–250 ms padding at both ends. The padding at an end MUST NOT reach past
  the middle of the silence between the sentence and its neighbour on that side (0 when they touch
  or overlap); the first sentence has no limit before it and the last none after it; a replayed
  time range uses the same limits. [F-05, F-10] (changed 2026-12-11, #20261211-165505; was: "with
  150–250 ms padding at both ends." — a fixed padding played a word of the neighbouring sentence
  when the silence between them was shorter than the padding)
  The stop MUST use the media time estimated between two reports of the player (last reported
  time plus the time passed, times the rate, adding at most 0.25 s), so a player that reports its
  time only a few times per second (YouTube) does not stop late. (added 2026-12-23)
- **FR-022**: *(Removed 2026-12-05)* The app MUST NOT auto-repeat the current sentence; the
  learner replays manually. [PRD F-06 removed by owner decision]
- **FR-023**: Learners MUST be able to select a time range inside the current sentence on its
  time bar and play only that range, with the same automatic stop as a full sentence, using
  play, Tab, Shift+Tab or Alt+R while the range is narrowed. The time bar MUST NOT show words or
  the number of words while the sentence is not completed. Replay of a range MUST NOT depend on
  word timings. [F-07, changed by clarification 2026-12-05] (changed 2026-12-10,
  #20261210-104042; was: "…and play only that range, with the same automatic stop as a full
  sentence." with separate "Cả câu" and "Nghe đoạn đã chọn" buttons)
- **FR-023a**: When the selected range is shorter than the whole sentence, the reset-range
  button MUST be highlighted and play (either speed), Tab and Shift+Tab MUST play the range;
  these are range plays and do not count toward the hint ladder or the score. The reset-range
  button MUST set the range back to the whole sentence. (added 2026-12-10, #20261210-104042)
- **FR-023b**: Alt+N (N = 1–9; Option+N on a Mac) MUST set the range to the N-th 2-second part
  of the sentence (2N−2 s to 2N s from its start, cut at its end; the start moves back if the
  part is shorter than the minimum range length) and MUST play it at once at the primary speed,
  as a range play. A part that starts at or after the sentence end MUST do nothing. Alt+0 MUST
  set the range back to the whole sentence without playing. The keys work in the answer box and
  outside it, not in other text fields, and type no character. (added 2026-12-23, #20261223-104558)
- **FR-024**: Learners MUST be able to choose two playback speeds between 0.5x and 1x, limited
  to the speeds the player supports: a primary speed (default 1x) used by play and Tab, and a
  secondary speed (default 0.75x, or the lowest supported speed) used by Shift+Tab and the
  secondary play button. Both stay for the rest of the lesson page. [F-08] (changed 2026-12-10,
  #20261210-104042; was: "Learners MUST be able to choose a playback speed between 0.5x and 1x,
  limited to the speeds the player supports.")
- **FR-025**: The system MUST provide keyboard shortcuts for replaying the sentence at the
  primary speed (Tab), replaying at the secondary speed (Shift+Tab), replaying the selected
  range, picking a 2-second range and playing it (Alt+1 … Alt+9), resetting the range (Alt+0),
  previous/next sentence and checking; the shortcut panel lists them. Cmd+Tab is not used: macOS
  keeps it for switching apps. On the lesson page Tab and Shift+Tab only replay: wherever the
  focus is, they play the sentence, move the focus to the answer box (read-only once the sentence is
  finished) and never move it to another component; inside another text field, a dropdown or a form
  they keep their normal behaviour (added 2026-12-23, #20261223-131105; was: Tab worked only inside
  the answer box). [F-09] (changed 2026-12-23, #20261223-104558; was: "…replaying the selected range,
  previous/next sentence and checking.") (changed 2026-12-10, #20261210-104042; was: "The system MUST provide keyboard
  shortcuts for replaying the sentence, replaying the selected range, previous/next sentence and
  checking.")
- **FR-025a**: The lesson page MUST have two desktop columns: the practice column, and a right
  column with the shortcut panel on top and the sentence list under it. The shortcut panel MUST
  start collapsed, showing only its title, and the learner MUST be able to expand and collapse it
  (changed 2026-12-23, #20261223-064848; was: "…a right column with the shortcut panel on top
  and the sentence list under it." with no collapsed state). The sentence list MUST
  fill the rest of the window height and scroll by itself so the current sentence is in the
  middle of the list. The playback controls MUST be one row of icon buttons, in this order: play
  at primary speed, primary speed, play at secondary speed, secondary speed, previous sentence,
  next sentence, reset time range, hide video; previous/next use horizontal arrows. The time bar
  MUST sit in that row between the sentence title and the buttons, without start/end time text;
  while a handle is dragged or moved with the keyboard, a tooltip above it MUST show its time and
  move with it. (added 2026-12-10, #20261210-104042)
- **FR-026**: Before comparing, the system MUST normalise case, punctuation (including curly
  vs straight apostrophes), numbers (20 = twenty) and British/American spelling. Contractions
  MUST NOT be expanded: "I'm" and "I am" are different answers, because a contraction sounds
  different and recognising it is part of listening practice. [F-11, changed by owner decision
  2026-12-10; PRD F-11 and its acceptance criterion "I'm twenty" = "I am 20" are superseded]
- **FR-027**: The system MUST compare the answer word by word and mark words as correct, wrong,
  missing or extra. [F-12]
- **FR-028**: A sentence MUST be completed only when the answer matches 100% after
  normalisation. [F-13]
- **FR-029**: Learners MUST be able to skip a sentence and report a wrong expected answer.
  [F-15]
- **FR-030**: Learners MUST be able to correct the expected answer, including changing the
  number of words; grading and hints MUST then use the corrected answer. The correction MUST be
  stored permanently and MUST apply only to that learner's own copy of the video; it MUST NOT
  change any other learner's data. [F-16, NFR-04]
- **FR-030a**: After a correction, vocabulary items whose words no longer match the corrected
  answer MUST be hidden for that sentence. [F-22]
- **FR-031**: After completion, words with low recognition confidence MUST be shown faded.
  [F-17]
- **FR-032**: The system MUST save the current position in each lesson and resume there on any
  device. [F-18]
- **FR-032a**: Learners MUST be able to restart a completed lesson or redo any single sentence.
  Each try MUST be stored as a new attempt; earlier attempts MUST NOT be changed. Hint level
  and replay count MUST restart at 0 for each new attempt. [F-36]
- **FR-032b**: For an unfinished sentence, the system MUST keep the replay count, check count,
  unlocked hint level and revealed words, and MUST restore them when the learner returns on
  any device. The typed text MUST NOT be kept; the input starts empty. [F-18, H-01, H-11]
- **FR-033**: Subtitles MUST be hidden while a sentence is being practised and shown after it is
  completed. [H-10]
- **FR-034**: Answer checking MUST give instant feedback, without waiting for the server.
  [NFR-07]

**Hint ladder**

- **FR-040**: Hints MUST unlock by the number of replays of the current sentence and, separately,
  by the number of wrong checks of the current sentence; the first play and empty checks do not
  count. The hint level is the higher of the two levels; the two counts MUST NOT be added
  together, and a level never goes down. [H-01] (changed 2026-12-23, #20261223-102117; was: "Hints MUST unlock by
  the number of replays of the current sentence; the first play does not count.")
- **FR-041**: The system MUST provide these levels: 0 free typing with proper-noun chips; 1 word
  slots with in-order matches filled; 2 correct words shown at their positions in any order;
  3 first letter in each slot; 4 "show full sentence". [PRD §4.4]
- **FR-042**: Thresholds per level MUST be in one configuration (default 2 / +2 / +2 / +2, so
  levels open at 2 / 4 / 6 / 8), the same steps apply to replays and to wrong checks, and they
  MUST NOT be shown to the learner. [PRD §4.4] (changed 2026-12-23, #20261223-102117; was: "Thresholds per level
  MUST be in one configuration (test values 5 / +3 / +3 / +3 replays) and MUST NOT be shown to
  the learner.")
- **FR-043**: The input MUST always be free typing with no placeholder; hints MUST appear in a
  separate area under the input. [PRD §4.4]
- **FR-044**: The system MUST show "replayed N times / checked Y times", change the colour of N
  when a level unlocks, and show "More hints unlocked"; it MUST NOT show progress bars,
  percentages, level names or remaining counts. [H-02]
- **FR-045**: Checking MUST happen only on Enter (Shift+Enter adds a new line). [H-03]
- **FR-045a**: When Enter gives a correct answer, the app MUST stay on the sentence and show its
  result; it MUST NOT open the next sentence by itself. When the learner then presses Enter or
  "Tiếp theo", the app MUST open the next sentence and play it by itself after 1 s, as its first
  (uncounted) play; a play by the learner within that second replaces the automatic one. The next
  sentence MUST show "Câu n chính xác · x điểm" until the learner types. Skip, "Xem cả câu" and a
  sentence finished earlier stay until the learner moves, with no automatic play; a failed save
  keeps the retry button; the last sentence stays. A finished sentence's result (translation,
  faded words) is also shown when it is opened from the sentence list (US2 scenario 4).
  (added 2026-12-10, #20261210-104042) (changed 2026-12-23, #20261223-105847; was: "When Enter
  gives a correct answer and its result is saved, the app MUST open the next sentence at once and
  play it by itself after 1 s…")
- **FR-046**: The hint area MUST follow rules H-04 to H-09 of the PRD (update timing, ordered
  matching, near-miss words, any-position words, single-word reveal, proper-noun chips).
- **FR-046a**: At level 1 or higher, a typed word that takes the place of an expected word and is
  not correct, a near-miss or (from level 2) an any-position match MUST be shown in that word's
  slot as the learner's own word, red and struck through, drawn on the same line as its
  placeholder, so the placeholder is 3–5px under the letters and on the line of the empty slots'
  placeholders; from level 3 the first letter shows as a small letter before the slot, not inside
  the placeholder; the slot can still be revealed. (changed 2026-12-11, #20261211-160449; was:
  "with the placeholder under it") A typed word with no slot (an extra word) MUST be shown
  between the slots where it was typed, red and struck through, without a placeholder. When a
  part of the answer has more typed words than free slots, the typed words most similar to the
  expected words take the slots; after the last typed word, slots stay "not yet" and are never marked wrong. Only the
  learner's own letters are shown; correctness and the score do not change. Example: "I like
  cats." typed as "i like big dogs" shows `I like ~~big~~ [~~dogs~~ over ____]`. (added
  2026-12-11, #20261211-090000)
- **FR-046b**: The colour legend of the hint panel MUST NOT take space under the hint words: a
  "(!)" button next to the title "Gợi ý" MUST show it as a tooltip on mouse hover or keyboard focus
  only. (added 2026-12-11, #20261211-160449)
- **FR-047**: Each sentence MUST get a score of 100 − 3 × replays − 10 × revealed words, minimum
  10; "show full sentence" or skip MUST give 0. Weights MUST be configurable. [H-11]
- **FR-048**: Every hint used MUST be recorded. [F-14]

**Vocabulary, notebook and flashcards**

- **FR-050**: For each sentence, the system MUST provide vocabulary, collocations, phrasal verbs
  and idioms, with meaning in context (English, Vietnamese), part of speech and estimated CEFR
  level. [F-20]
- **FR-051**: Each vocabulary item MUST be linked to the exact words in its source sentence;
  items that do not match the sentence MUST be removed. [F-22]
- **FR-052**: Vocabulary MUST be shown only after the sentence is completed, skipped or revealed ("show the whole sentence"). [F-23]
- **FR-053**: Learners MUST be able to save a suggested item, or any selected phrase, to the
  notebook, linked to its source sentence. [F-24, F-25]
- **FR-054**: Flashcards MUST use 5 Leitner boxes with configurable intervals (default 1, 2, 4,
  8, 16 days), "Remember" and "Forget" buttons, and text only. [F-26, F-27]

**Statistics and reports**

- **FR-060**: The system MUST log every sentence attempt as listed in F-30.
- **FR-061**: The system MUST classify each wrong word with fixed rules into: `missing`,
  `extra`, `wrong_word`, `missing_function_word` (fixed list of function words),
  `inflection` (differs only by -s/-es/-ed/-ing), `word_boundary` (joined or split words) and
  `spelling` (1–2 wrong letters). There is no rule-based `sound_alike` type; sound-alike
  confusions are commented on by the AI report (FR-065a). [F-31, changed by clarification
  2026-12-05]
- **FR-062**: The system MUST compute speech rate (words per second) for each sentence. [F-32]
- **FR-063**: The system MUST provide a statistics screen with error type shares, hardest
  sentences and weekly trends. [F-33]
- **FR-064**: The system MUST produce a short report after each lesson, and weekly and monthly
  reports. [F-34]
- **FR-065**: Report input MUST be aggregated statistics, never raw logs; every number in a
  report MUST come from the system's own calculations; the input MUST be stored with the
  report, together with the provider, model and prompt version. [F-35]
- **FR-065a**: The system MUST select by code the repeated error pairs (expected word, typed
  word, count) that the AI may judge, and include only those in the AI input. [F-36]
- **FR-065b**: The AI input MUST contain only aggregated statistics and the selected error pairs;
  it MUST NOT contain account data (email, name, user or device IDs), audio, sentences or
  transcripts. [constitution 2.0.0, Principle I]
- **FR-066**: Report content MUST include strengths, repeated mistakes, comparison with the
  previous period, suggested video types and sentences to practise again. [F-36]
- **FR-066a**: Insights that depend only on numbers (accuracy trend, error-type shares above a
  threshold, sentences to practise again, effect of speech rate) MUST be chosen by code rules
  with configurable thresholds. [Principle II]
- **FR-066b**: The AI MUST return only JSON that matches a fixed schema: insight codes from a
  fixed catalogue and references to items of the AI input. It MUST NOT return free text or
  numbers. Codes not in the catalogue and references not in the input MUST be dropped.
- **FR-066c**: The backend MUST render the final report text from the insight codes using
  templates per language (at least Vietnamese and English), filling every number from the
  stored input. Changing the learner's language MUST NOT call the AI again.
- **FR-067**: Vocabulary and sentence translations MUST be produced by the local AI on the home
  worker. Reports MUST be produced by the backend through a cloud AI provider; they MUST NOT
  depend on the worker. [changes PRD F-37, NFR-05 — clarification 2026-12-05]
- **FR-068**: The AI provider (at least Anthropic, OpenAI and Google Gemini), the model and
  the API key MUST be set by configuration; changing provider or model MUST NOT require a code
  change. The API key MUST NOT be stored in the repository or written to logs.
- **FR-069**: When the AI provider fails, times out, or AI reports are turned off, the report
  MUST still show its rule-based insights; the AI part MUST be retried a limited number of
  times and then marked unavailable; practice features MUST keep working.

**Streak**

- **FR-070**: A day MUST count as a study day when active study time is at least 10 minutes, or
  at least one lesson is completed; both thresholds MUST be configurable. [F-38]
  *(Changed 2026-12-26 by [spec 010](../010-learner-home-page/spec.md) FR-016 and FR-020; was: at least 30 minutes.
  Earlier days are counted again with the new rule.)*
- **FR-071**: Active time MUST include dictation and flashcard review, and MUST exclude gaps
  without interaction longer than 2 minutes (configurable). [F-38]
  *(Extended 2026-12-26 by [spec 008](../008-shadowing-practice/spec.md) FR-013: recorded shadowing
  time, without pauses, is also active time; the rule that drops time without interaction does not
  apply while recording.)*
- **FR-072**: A lesson MUST count as completed when every sentence is completed or skipped, on
  the day of its last sentence. A lesson MUST count as completed only the first time; active
  minutes from practising it again MUST still count. [F-38]
- **FR-073**: Days MUST be calculated on the server in the learner's time zone (default
  Asia/Ho_Chi_Minh). [F-39]
- **FR-074**: The system MUST show the total number of study days, the fire (0 to 100), and a
  daily heatmap. [F-40] *(Changed 2026-12-26 by [spec 010](../010-learner-home-page/spec.md) FR-017 to FR-022; was: the
  current streak, the longest streak, and a daily heatmap.)*

**Installability**

- **FR-080**: The app MUST be one installable web app (PWA) with a desktop-first layout for
  dictation and a responsive mobile layout. [AD-05, clarification 2026-12-05]
- **FR-081**: On mobile, the app MUST support: adding a video, the video list, flashcard review,
  the notebook, statistics, streak and reports. Flashcard review MUST be fully usable by touch.
- **FR-082**: Dictation practice MUST be available on desktop browsers only; opening a dictation
  lesson on a phone MUST show a message to use a computer. [changes PRD NFR-12, F-09 mobile
  buttons, H-08 tap-to-reveal]

### Key Entities

- **Learner (User)**: the account owner; has a time zone and settings (grading, streak and
  level thresholds).
- **Worker Device**: a home machine registered to a learner; has a revocable credential and a
  last-seen time.
- **Video**: a YouTube video added by a learner; unique per learner; has a title, duration and
  preparation version.
- **Job**: a unit of background work for the worker (prepare a video); has status,
  attempts, latest error and the worker that holds it.
- **Word Timing**: the raw list of recognised words of a video, each with start, end and
  confidence. Used on the server for sentence splitting, low-confidence marking and
  re-splitting; not used for replay.
- **Sentence (Segment)**: a part of a video with order, start, end, text, optional corrected
  text, Vietnamese translation, word range and speech rate.
- **Vocabulary Item**: a word, collocation, phrasal verb or idiom of a sentence, with meanings,
  part of speech, CEFR level and its word range in the sentence.
- **Notebook Entry**: an item saved by the learner, from a vocabulary item or a manual selection,
  linked to its source sentence.
- **Flashcard and Review**: a card for a notebook entry with its box and next due date, and the
  history of "Remember"/"Forget" answers.
- **Practice Session and Sentence Attempt**: one practice session on a video, and one attempt
  per sentence with replays, replayed time ranges, checks, hints, time, first-check accuracy, completed or
  skipped.
- **Word Error**: one wrong word in an attempt, with expected text, typed text and error type.
- **Daily Activity**: per learner per day: active minutes, lessons completed, sentences done,
  cards reviewed, and whether the day counts.
- **Report**: a lesson, weekly or monthly evaluation, with its stored input, rule-based insight
  codes, AI insight codes and their status, and the provider, model and prompt version of the
  AI part. Text is rendered on read in the learner's language.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A 10-minute English video added by the learner is ready to practise after the
  next scheduled worker run, with no manual preparation.
- **SC-002**: In a manual check of 3 videos, more than 90% of sentences play without audible
  words from the neighbouring sentence.
- **SC-003**: A selected time range plays from its start to its end, and stops within the
  same tolerance as full-sentence playback.
- **SC-004**: A lesson for a 10-minute video opens in under 1 second on a 4G connection.
- **SC-005**: Answer feedback appears instantly after Enter (perceived as immediate, under
  100 ms).
- **SC-006**: A lesson paused on one computer resumes at the same sentence on another computer
  or browser.
- **SC-012**: On a phone, the learner can add a video and complete a flashcard review session
  using touch only.
- **SC-007**: All 9 acceptance criteria of PRD §4 pass, as amended by the clarifications of
  2026-12-05: the "2–3 word range" criterion is checked as "a selected time range plays exactly
  that range" (SC-003), and the "web → phone resume" criterion is checked as "resume on another
  computer or browser" (SC-006).
- **SC-008**: 100% of displayed vocabulary items match words in their source sentence.
- **SC-009**: 100% of numbers in AI reports match the statistics for the same period.
- **SC-010**: Ready lessons can be practised while the worker is off.
- **SC-011**: The learner uses the app daily for the phase-A trial period with a stable
  preparation pipeline (PRD §2 exit condition for phase A).

## Assumptions

- Scope is phase A of the PRD: one learner (the project owner). The data model is ready for
  more learners, but phase B (closed beta) and phase C (public) are out of scope. [PRD §2]
- The learner account is created by the owner during setup; there is no public sign-up page.
  (Changed by spec 003-sign-up-user-admin: learners can ask for an account, which an
  administrator approves.)
- Out of scope (PRD §1): sharing transcripts between learners, payments, ads, languages other
  than English, speaking/shadowing, pronunciation scoring, native mobile apps.
- Report language follows the learner's language setting (default Vietnamese; English also
  supported).
- The owner provides an API key for the chosen AI provider and accepts its cost (estimated
  under a few US dollars per month for ~35 reports) and its data-usage terms. Report input is
  anonymised as required by FR-065b.
- Later phases (not this feature): dictation on mobile, reading practice, voice dictation and
  speaking practice. The data model and API must not block them, but no work is done for them
  now.
- Streak freeze (F-41, optional) is out of scope for this feature.
- Full offline practice is not required: the embedded player needs a connection anyway. The
  PRD does not define offline behaviour.
- Data export and full-account deletion (NFR-06) are phase-B requirements and out of scope.
- The listening-card type (F-28) was removed by the PRD and is out of scope.
- Hint thresholds 2 / 4 / 6 / 8 (changed 2026-12-23, #20261223-102117; was 5 / 8 / 11 / 14) and score weights
  are tuned through configuration.
- The specific local AI model is chosen later, after testing 2–3 models on sample videos.
  [PRD §12]
- Processing time per video on the home machine is measured during the MVP; no target is set
  yet. [NFR-08]
- Input videos are English and mostly speech, not music. [PRD §12]
- The home worker runs on a machine that is on almost all the time; when it is off, only new
  videos are delayed. [PRD §12, NFR-09]
- The learner accepts the remaining YouTube terms-of-service risk for personal use; legal
  advice is required before phase B. [PRD §10]
- Delivery order follows the priorities above (P1 first). The PRD roadmap (§11) has no dates
  yet.
- Code organisation and deployment (one monorepo with independently deployable services and
  shared libraries where needed) are recorded for `/speckit-plan` in
  `spectask-prompts.md`; they are not functional requirements of this spec.
