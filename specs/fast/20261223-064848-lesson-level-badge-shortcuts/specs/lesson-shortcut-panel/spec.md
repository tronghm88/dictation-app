# Spec Delta: lesson-shortcut-panel

## MODIFIED Requirements

### Requirement: Shortcut panel in the right column
The lesson page MUST have two desktop columns: the practice column, and a right column with the
shortcut panel on top and the sentence list under it. The shortcut panel MUST start collapsed,
showing only its title "Phím tắt"; the learner MUST be able to expand and collapse it by
clicking the title (or with the keyboard). The rest of FR-025a (sentence list height and
scrolling, playback control row, time bar) is unchanged.
Replaces: "The lesson page MUST have two desktop columns: the practice column, and a right column with the shortcut panel on top and the sentence list under it." (specs/001-youtube-dictation-system/spec.md, FR-025a, first sentence)

#### Scenario: Collapsed on open
- **WHEN** a learner opens a lesson
- **THEN** the "Phím tắt" panel is at the top of the right column, collapsed: the title is visible, the list of keys is not

#### Scenario: Expand and collapse
- **WHEN** the learner clicks "Phím tắt"
- **THEN** the list of keys (for example "Shift+Enter") is visible
- **WHEN** the learner clicks "Phím tắt" again
- **THEN** the list is hidden again

#### Scenario: Shortcuts still work while collapsed
- **WHEN** the panel is collapsed and the learner presses a shortcut (for example Tab)
- **THEN** the shortcut works as before (FR-025)
