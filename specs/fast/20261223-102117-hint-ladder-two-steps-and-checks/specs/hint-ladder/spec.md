# Spec Delta: hint-ladder

## MODIFIED Requirements

### Requirement: What unlocks hints
Hints MUST unlock by the number of replays of the current sentence and, separately, by the
number of wrong checks of the current sentence; the first play does not count, and an empty
check does not count. The hint level MUST be the higher of the level reached by replays and the
level reached by wrong checks; the two counts MUST NOT be added together. A level, once
unlocked, MUST NOT go down.
Replaces: "Hints MUST unlock by the number of replays of the current sentence; the first play does not count. [H-01]" (specs/001-youtube-dictation-system/spec.md, FR-040)

#### Scenario: Level 1 at the 3rd play
- **WHEN** a learner plays a new sentence for the first time and then replays it once
- **THEN** no hint is shown (1 replay)
- **WHEN** they replay it once more (the 3rd play, 2 replays)
- **THEN** level 1 opens and "Đã mở thêm gợi ý" is shown

#### Scenario: Level 1 after 2 wrong checks
- **WHEN** a learner with 0 replays checks a wrong answer once
- **THEN** they see only "incorrect", no word slots
- **WHEN** they check a wrong answer a second time
- **THEN** level 1 opens: the word slots are shown and "Đã mở thêm gợi ý" is shown

#### Scenario: The counts are not added together
- **WHEN** a learner has 1 replay and 1 wrong check
- **THEN** the hint level is still 0

#### Scenario: The higher count wins
- **WHEN** a learner has 4 wrong checks and 2 replays
- **THEN** the hint level is 2

### Requirement: Thresholds per level
Thresholds per level MUST be in one configuration (default 2 / +2 / +2 / +2, so levels 1–4 open
at 2 / 4 / 6 / 8), the same steps MUST apply to replays and to wrong checks, and they MUST NOT
be shown to the learner.
Replaces: "Thresholds per level MUST be in one configuration (test values 5 / +3 / +3 / +3 replays) and MUST NOT be shown to the learner. [PRD §4.4]" (specs/001-youtube-dictation-system/spec.md, FR-042)

#### Scenario: Default thresholds
- **WHEN** the replay count (or the wrong-check count) reaches 2, 4, 6 and 8
- **THEN** the hint level becomes 1, 2, 3 and 4; at 1, 3, 5 and 7 it is 0, 1, 2 and 3

#### Scenario: Colour of the replay number
- **WHEN** each threshold 2 / 4 / 6 / 8 is reached
- **THEN** the replay number changes colour at that moment and the UI shows no threshold or level name
- Replaces: "**Given** the test thresholds 5 / 8 / 11 / 14 replays, **When** each one is reached, **Then** the replay number changes colour at that moment and the UI shows no threshold or level name. [H-02]" (specs/001-youtube-dictation-system/spec.md, US3 acceptance scenario 6)
