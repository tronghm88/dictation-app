# lesson-tab-replay

## ADDED Requirements

### Requirement: Tab only replays on the lesson page

On the lesson page, Tab SHALL replay the sentence at the primary speed and Shift+Tab at the
secondary speed, wherever the focus is, and the focus MUST go to the answer box. They MUST NOT move
the focus to another component. Inside another text field, a dropdown or a form, Tab and Shift+Tab
SHALL keep their normal browser behaviour.

#### Scenario: Focus is outside the answer box
- **WHEN** the focus is on a button, a slider or the page itself and the learner presses Tab
- **THEN** the sentence plays and the answer box has the focus

#### Scenario: Sentence answered correctly
- **WHEN** the sentence is finished and the learner presses Tab
- **THEN** the sentence plays, the read-only answer box has the focus, and Enter opens the next sentence

#### Scenario: Typing in a form
- **WHEN** the focus is in the correct-answer form and the learner presses Tab
- **THEN** nothing plays and the focus moves to the next field or button
