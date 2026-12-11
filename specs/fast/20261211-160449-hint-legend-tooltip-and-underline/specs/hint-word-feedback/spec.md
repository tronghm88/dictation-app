# Spec Delta: hint-word-feedback

## ADDED Requirements

### Requirement: The hint legend is shown on demand
The hint panel SHALL NOT show the colour legend under the hint words. A "(!)" button next to the
title "Gợi ý" SHALL show the legend as a tooltip while the mouse is over it or it has keyboard focus,
and SHALL hide it otherwise. The legend text SHALL stay the same as before.

#### Scenario: Legend hidden by default
- **WHEN** the hint panel is shown at level 1
- **THEN** no legend line is visible under the hint words and a "(!)" button is next to "Gợi ý"

#### Scenario: Legend on hover or focus
- **WHEN** the learner moves the mouse over the "(!)" button, or moves keyboard focus to it
- **THEN** a tooltip shows the legend, including "đỏ gạch ngang từ gõ sai: có ____ bên dưới là sai ở ô đó, không có là từ thừa"
- **WHEN** the mouse leaves the button and focus moves away
- **THEN** the tooltip is hidden

## MODIFIED Requirements

### Requirement: Typed words that replace an expected word are shown in its slot
At level 1 or higher, a typed word that takes the place of an expected word, and is not a
near-miss (or, from level 2, the same word somewhere else in the sentence), SHALL be shown in that
word's slot as the learner's own word, in red and struck through, drawn on the same line as the
placeholder of the expected word, so the placeholder is 3–5px under the letters and on the same line
as the placeholders of empty slots. At level 3 or higher, the first letter of the expected word
SHALL show as a small letter before the slot instead of inside the placeholder. The rest of the
requirement is unchanged (slots after the last typed word stay "not yet"; the slot can still be
revealed; correctness and the score do not change).
Replaces: "MUST be shown in that word's slot as the learner's own word, red and struck through, with the placeholder under it; the slot can still be revealed." (specs/001-youtube-dictation-system/spec.md, FR-046a)

#### Scenario: Wrong word sits on its placeholder
- **WHEN** the sentence is "I like cats." and the learner types "i like dogs" at level 1
- **THEN** "dogs" is shown struck through in red in the slot of "cats", with `____` 3–5px under its letters, on the same line as the placeholders of empty slots

#### Scenario: First letter of a wrong slot at level 3
- **WHEN** the learner types "one" for "only" at level 3
- **THEN** the slot shows a small "o" before the struck "one", and the placeholder under it is `____` (no letter inside); an empty slot at level 3 still shows "b_______"
