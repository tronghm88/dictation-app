# Spec Delta: range-hotkeys

## ADDED Requirements

### Requirement: Pick a 2-second range with Alt+1 … Alt+9
While a sentence is open, Alt+N (N = 1–9; Option+N on a Mac) MUST set the time range to the N-th
2-second part of the sentence, from 2N−2 s to 2N s after the sentence start, cut at the sentence
end, and MUST play that range at once at the primary speed. If the part is shorter than the
minimum range length (`player.minRangeS`), its start MUST move back so the range has the minimum
length. If the part starts at or after the sentence end, the key MUST do nothing. The play is a
range play: it MUST NOT count toward the hint ladder or the score. The key MUST work in the
answer box and outside it, but not in other text fields, and MUST NOT type a character.

#### Scenario: Second part of a 7-second sentence
- **WHEN** the learner presses Alt+2 in the answer box of a 7-second sentence
- **THEN** the time bar shows 2.0 s – 4.0 s, the reset-range button is highlighted, only that range plays, and no character is typed

#### Scenario: Last part is cut at the sentence end
- **WHEN** the learner presses Alt+4 on a 7-second sentence
- **THEN** the range is 6.0 s – 7.0 s

#### Scenario: Part after the end
- **WHEN** the learner presses Alt+5 on a 7-second sentence
- **THEN** nothing changes and nothing plays

#### Scenario: Not a hint replay
- **WHEN** the learner presses Alt+1 three times
- **THEN** the replay count stays the same and no hint opens

### Requirement: Reset the range with Alt+0
Alt+0 (Option+0 on a Mac) MUST set the range back to the whole sentence, the same as the
reset-range button, and MUST NOT play anything.

#### Scenario: Reset
- **WHEN** the range is 2.0 s – 4.0 s and the learner presses Alt+0
- **THEN** the range is the whole sentence and the reset-range button is no longer highlighted

## MODIFIED Requirements

### Requirement: Keyboard shortcuts
The system MUST provide keyboard shortcuts for replaying the sentence at the primary speed
(Tab), replaying at the secondary speed (Shift+Tab), replaying the selected range, picking a
2-second range and playing it (Alt+1 … Alt+9), resetting the range (Alt+0), previous/next
sentence and checking. Cmd+Tab is not used: macOS keeps it for switching apps. The shortcut
panel MUST list them.
Replaces: "The system MUST provide keyboard shortcuts for replaying the sentence at the primary speed (Tab), replaying at the secondary speed (Shift+Tab), replaying the selected range, previous/next sentence and checking. Cmd+Tab is not used: macOS keeps it for switching apps." (specs/001-youtube-dictation-system/spec.md, FR-025)

#### Scenario: Shown in the shortcut panel
- **WHEN** the learner opens the "Phím tắt" panel
- **THEN** it lists "Alt+1…9" (choose a 2-second range and play it) and "Alt+0" (whole sentence)
