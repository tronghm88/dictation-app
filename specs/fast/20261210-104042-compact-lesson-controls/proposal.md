# Proposal: Compact lesson page controls

## Fast change

- **Work item**: #20261210-104042 — "Update the dictation page UI: compact controls, sentence list on the right" · requested by the product owner (pasted in chat, no tracker item)
- **Branch**: `fast/20261210-104042-compact-lesson-controls`
- **Owning spec**: `specs/001-youtube-dictation-system/spec.md` (US2 dictation practice: FR-023, FR-024, FR-025) — found by the area changed (`apps/web/src/features/lesson/*`, built in US2/US3 of feature 001); no graph (codebase-memory-mcp did not connect), traced by grep.

> The person who ran `/speckit-fast` chose this flow. These files are the contract the merge
> request is reviewed against, with the tests and the code; the merge request is the one approval.

## Why

In the requester's words: the page places its blocks apart and wastes space, so the hint panel is
pushed to the bottom of the screen and out of view, and cannot be followed while practising.

## What Changes

- The sentence list moves from the left column to the right column, under the shortcut panel; the
  practice column gets the freed width. The list scrolls by itself so the current sentence stays
  in the middle of the list.
- The playback controls become one row of icon buttons, in this order: play (primary speed),
  primary speed, play at secondary speed, secondary speed, previous sentence, next sentence,
  reset time range, hide video.
- **Changed**: one speed becomes two. Primary speed (default 1x) is used by play and Tab;
  secondary speed (default 0.75x) is used by Shift+Tab and its own play button. It replaces the
  fixed "Nghe chậm 0.75x" button and the single "Tốc độ" select.
- **Changed**: the time bar loses its "Cả câu" and "Nghe đoạn đã chọn" buttons. When the learner
  narrows the range, the reset icon is highlighted and play / Tab / Shift+Tab play the selected
  range; the reset icon sets the range back to the whole sentence.
- Follow-up from the owner (same day): the time bar moves into the control row, between the
  sentence title and the buttons; the "x s – y s" text is removed and each handle shows its time
  in a tooltip while it moves; previous/next use horizontal arrows.
- Research only (no code): a custom layer over the video (`research-player-overlay.md`). The
  owner decided not to build an overlay.

## Capabilities

- `lesson-practice-layout`: page layout, sentence-list auto scroll, the control row, two speeds,
  and range mode of the time bar (modifies FR-023, FR-024, FR-025 of spec 001).

## Impact

Web only: `apps/web/src/features/lesson/*` (LessonPage, Practice, TimeBar, Outline, shortcuts,
CSS) and their tests, plus the e2e specs that use the changed controls. No api, contract, data or
grading change. Range plays still do not count toward the hint ladder (owner decision 2026-12-10).
