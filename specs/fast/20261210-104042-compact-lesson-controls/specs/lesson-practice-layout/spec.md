# Spec Delta: lesson-practice-layout

## ADDED Requirements

### Requirement: Sentence list in the right column, kept centred
The lesson page SHALL show two columns on desktop: the practice column (video, controls, time bar,
answer, hints) and a right column with the shortcut panel on top and the sentence list under it.
The sentence list SHALL fill the rest of the window height and scroll by itself so that the
current sentence is in the middle of the list whenever the current sentence changes (at the start
and end of the list it scrolls as far as it can).

#### Scenario: Sentence list is under the shortcuts
- **WHEN** the learner opens a lesson on a desktop window
- **THEN** the sentence list is in the right column under the shortcut panel, and there is no left column

#### Scenario: Current sentence stays in the middle
- **WHEN** the learner moves to sentence 40 of a 143-sentence lesson
- **THEN** the sentence list scrolls so that sentence 40 is in the middle of the list's visible area

### Requirement: One row of playback controls
The playback controls SHALL be one row of icon buttons with a label and tooltip each, in this
order: play at primary speed, primary speed, play at secondary speed, secondary speed, previous
sentence, next sentence, reset time range, hide video.

#### Scenario: Control order
- **WHEN** a sentence is open
- **THEN** the controls appear in one row in the order above

### Requirement: Time bar in the control row, times in a moving tooltip
The time bar SHALL sit in the same row as the sentence title and the playback buttons, between
them, and SHALL NOT show the start and end times as text. While the learner drags a handle (or
moves it with the keyboard), a tooltip above that handle SHALL show its time and move with it;
the tooltip SHALL disappear when the drag ends or the handle loses focus. The previous and next
sentence buttons SHALL use horizontal arrows (← →).

#### Scenario: Tooltip follows the left handle
- **WHEN** the learner drags the start handle to 1.0 s
- **THEN** a tooltip "1,0 s" is shown above the start handle while dragging, and no tooltip after release

#### Scenario: Time bar between title and buttons
- **WHEN** a sentence is open
- **THEN** the row shows "Câu n / N", then the time bar, then the buttons, and no "x s – y s" text

### Requirement: Correct answer moves on and plays the next sentence
When Enter gives a correct answer and the result is saved, the app SHALL open the next sentence at
once, show "Câu n chính xác · x điểm" there until the learner types, and play the next sentence
after 1 s as its first (uncounted) play. A play by the learner within that second SHALL replace the
automatic play. Skip, "Xem cả câu", a failed save and the last sentence SHALL stay on the sentence.

#### Scenario: Correct answer
- **WHEN** the learner types the correct answer for sentence 1 and presses Enter
- **THEN** sentence 2 opens with "Câu 1 chính xác · 100 điểm", and about 1 s later sentence 2 plays; the replay count stays 0

#### Scenario: Save fails
- **WHEN** the result of a correct answer cannot be saved
- **THEN** the sentence stays open with "Chính xác!" and the "Thử lưu lại" button

### Requirement: Range mode of the time bar
When the selected time range is shorter than the whole sentence, the reset-range button SHALL be
highlighted, and play (either speed), Tab and Shift+Tab SHALL play the selected range. These plays
are range plays: they do not count toward the hint ladder or the score. Pressing the reset-range
button SHALL set the range back to the whole sentence and remove the highlight.

#### Scenario: Narrowed range plays with the play button
- **WHEN** the learner moves the start handle from 0.0 s to 0.5 s and presses play
- **THEN** only 0.5 s to the end plays, the reset button is highlighted, and the replay count does not change

#### Scenario: Reset to the whole sentence
- **WHEN** the range is narrowed and the learner presses the reset-range button
- **THEN** the range is the whole sentence again, the button is not highlighted, and play replays the whole sentence and counts as a replay

## MODIFIED Requirements

### Requirement: Primary and secondary playback speed
Learners MUST be able to choose two playback speeds between 0.5x and 1x, limited to the speeds the
player supports: a primary speed (default 1x) used by play and Tab, and a secondary speed (default
0.75x, or the lowest supported speed when 0.75x is not supported) used by Shift+Tab and the
secondary play button. Both choices stay for the rest of the lesson page.
Replaces: "Learners MUST be able to choose a playback speed between 0.5x and 1x, limited to the speeds the player supports. [F-08]" (specs/001-youtube-dictation-system/spec.md, FR-024)

#### Scenario: Play at the secondary speed
- **WHEN** the learner sets the secondary speed to 0.5x and presses Shift+Tab in the answer box
- **THEN** the sentence plays at 0.5x and counts as a replay

#### Scenario: Play at the primary speed
- **WHEN** the learner sets the primary speed to 0.75x and presses play
- **THEN** the sentence plays at 0.75x

### Requirement: Time range replay without separate buttons
Learners MUST be able to select a time range inside the current sentence on its time bar and play
only that range, with the same automatic stop as a full sentence, using play, Tab, Shift+Tab or
Alt+R while the range is narrowed. The time bar MUST NOT show words or the number of words while
the sentence is not completed. Replay of a range MUST NOT depend on word timings.
Replaces: "Learners MUST be able to select a time range inside the current sentence on its time bar and play only that range, with the same automatic stop as a full sentence. The time bar MUST NOT show words or the number of words while the sentence is not completed. Replay of a range MUST NOT depend on word timings. [F-07, changed by clarification 2026-12-05]" (specs/001-youtube-dictation-system/spec.md, FR-023)

#### Scenario: Alt+R still plays the range
- **WHEN** the range is 1.0 s to 2.0 s and the learner presses Alt+R
- **THEN** only 1.0 s to 2.0 s plays

### Requirement: Shortcut for the secondary speed
The system MUST provide keyboard shortcuts for replaying the sentence at the primary speed (Tab),
replaying at the secondary speed (Shift+Tab), replaying the selected range, previous/next sentence
and checking. Cmd+Tab is not used: macOS keeps it for switching apps and the page never receives it.
Replaces: "The system MUST provide keyboard shortcuts for replaying the sentence, replaying the selected range, previous/next sentence and checking. [F-09]" (specs/001-youtube-dictation-system/spec.md, FR-025)

#### Scenario: Shortcut help names both speeds
- **WHEN** the shortcut panel is shown
- **THEN** it lists Tab as replay at the primary speed and Shift+Tab as replay at the secondary speed
