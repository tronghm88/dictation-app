# Proposal: Hint legend in a tooltip, wrong-word placeholder close to the word

## Fast change

- **Work item**: #20261211-160449 — "hint legend as an (!) tooltip; underline of a wrong word 3–5px under it" · requested by the product owner (inline request, no tracker item)
- **Branch**: `fast/20261211-160449-hint-legend-tooltip-and-underline`
- **Owning spec**: `specs/001-youtube-dictation-system/spec.md` (US3 hint ladder, FR-046a) — found by `create-bugfix.sh --owner 001` and grep of the hint panel criteria; the area was last changed by #20261211-090000

> The person who ran `/speckit-fast` chose this flow. These files are the contract the merge
> request is reviewed against, with the tests and the code; the merge request is the one approval.

## Why

In the requester's words: the colour legend under the hint words takes space all the time; once the
learner knows it, it does not need to show. And the placeholder under a wrong word is too far from
the word; the placeholders of empty and wrong slots should be on one line, 3–5px under the word.

## What Changes

- The legend of the hint panel is no longer shown under the words. A small "(!)" button next to the
  title "Gợi ý" shows it as a tooltip on mouse hover or keyboard focus.
- A wrong word is drawn on the same line as its placeholder: the struck word sits right on the
  `____`, so the placeholder is about 3–5px under the letters and on the same line as the
  placeholders of empty slots.
- At level 3 and higher, the first letter of a wrong slot shows as a small letter before the slot
  (owner decision 2026-12-11), because "b___" would overlap the typed word. Empty slots keep "b___".

## Capabilities

- `hint-word-feedback`: modifies the wrong-word requirement (placeholder position, first letter);
  adds the legend tooltip requirement.

## Impact

Web only: `apps/web/src/features/lesson/HintPanel.tsx`, `lesson.module.css`, their unit test and the
hint-ladder e2e. No change to grading, API or data.
