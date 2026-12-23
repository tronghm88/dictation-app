# Spec Delta: lesson-level-badge

## MODIFIED Requirements

### Requirement: Estimated level on a learner's own lesson
For a learner's own lesson, the estimate MUST be shown to that learner as a small badge under
the lesson title, labelled as an AI estimate ("B1 · AI ước lượng"). The full label ("Trình độ
ước lượng: B1 (AI ước lượng)") MUST be the badge's accessible name, and its reasons MUST be
shown when the learner hovers the badge. There MUST NOT be a separate level estimate card in
the right column.
Replaces: "For a learner's own lesson, the estimate MUST be shown to that learner labelled as an AI estimate ("Estimated level"), with its reasons." (specs/004-master-library/spec.md, FR-043)

#### Scenario: Own lesson with an estimate
- **WHEN** a learner opens their own lesson that has the estimate B1 with the reason "Nói chậm, rõ"
- **THEN** a badge "B1 · AI ước lượng" is shown in the page header, after the title
- **AND** the badge's accessible name is "Trình độ ước lượng: B1 (AI ước lượng)" and its hover text contains "Nói chậm, rõ"
- **AND** the right column has no "Trình độ ước lượng" card

#### Scenario: Library lesson or no estimate
- **WHEN** a learner opens a library lesson, or an own lesson without an estimate
- **THEN** no estimated-level badge is shown
