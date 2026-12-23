# Proposal: Hotkeys to pick a 2-second time range

## Fast change

- **Work item**: #20261223-104558 — "allow users to use hotkeys to set the time range instead of dragging the sliders; each range is fixed at 2 s; number keys 1–9 with another key control the slider, and one other key pair resets" · requested by the product owner (inline request, no tracker item)
- **Branch**: `fast/20261223-104558-range-hotkeys`
- **Owning spec**: `specs/001-youtube-dictation-system/spec.md` — US2, FR-023 / FR-023a (time range), FR-025 (keyboard shortcuts) — found from `shortcutFor` / `TimeBar` (`apps/web/src/features/lesson/`) → spec corpus

> The person who ran `/speckit-fast` chose this flow. These files are the contract the merge
> request is reviewed against, with the tests and the code; the merge request is the one approval.

## Why

In the requester's words: learners must drag the sliders by hand to set a time range; they
want hotkeys instead.

Clarified with the requester (2026-12-23):
- Keys: **Alt+1 … Alt+9** pick a range, **Alt+0** resets to the whole sentence (Option on a Mac).
  Ctrl/Cmd+1..9 was not offered: browsers use it to switch tabs.
- Picking a range also **plays it at once**.

## What Changes

- Alt+N (N = 1–9) sets the range to the N-th 2-second part of the sentence (seconds 2N−2 to 2N,
  cut at the sentence end) and plays it at the primary speed. It is a range play: it does not
  count toward the hint ladder or the score (FR-023a).
- Alt+N for a part that starts at or after the sentence end does nothing.
- Alt+0 sets the range back to the whole sentence (the same as the reset-range button).
- The keys work in the answer box and outside it, like Alt+R; not in other text fields.
- The shortcut panel lists the two new shortcuts.

## Capabilities

- `range-hotkeys`: new shortcuts to pick a 2-second range and to reset it; FR-025 changed.

## Impact

Web only: `shortcuts.ts` (key matching and help list), `TimeBar.tsx` (range of a part),
`Practice.tsx` (run the action), their tests and the e2e `lesson-controls.spec.ts`. No API change.
