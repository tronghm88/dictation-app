# Proposal: Lesson page — level badge under the title, shortcut panel collapsed

## Fast change

- **Work item**: #20261223-064848 — "enhance UI: remove the CEFR level estimate section, add a simple badge label under the title instead; the hot keys section is collapsed by default and can be expanded" · requested by the product owner (inline request, no tracker item)
- **Branch**: `fast/20261223-064848-lesson-level-badge-shortcuts`
- **Owning specs** (found with grep + `trace_path` from `LevelEstimatePanel` / `ShortcutHelp` → `LessonView`, then the spec corpus):
  - `specs/004-master-library/spec.md` — US7, FR-043 (estimated level shown on a learner's own lesson) → capability `lesson-level-badge`
  - `specs/001-youtube-dictation-system/spec.md` — FR-025a (right column: shortcut panel on top, sentence list under it) → capability `lesson-shortcut-panel`

> The person who ran `/speckit-fast` chose this flow. These files are the contract the merge
> request is reviewed against, with the tests and the code; the merge request is the one approval.

## Why

The requester wants a cleaner lesson page. The request gives no further reason. Both cards
take room in the right column above the sentence list.

## What Changes

- The "Trình độ ước lượng" card in the right column of a learner's own lesson is removed.
- A small badge under the lesson title shows the AI-estimated level ("B1 · AI ước lượng").
  The full label and the reasons are kept as the badge's accessible name and hover text.
- The "Phím tắt" panel starts collapsed; the learner can click its title to expand it. It
  stays in the same place (top of the right column).
- No API, data or keyboard behaviour changes.

## Capabilities

- `lesson-level-badge`: FR-043 changed — the estimate is a badge under the title, reasons on hover.
- `lesson-shortcut-panel`: FR-025a changed — the shortcut panel is collapsed by default and expandable.

## Impact

Web app only: `apps/web/src/features/lesson/` (LessonPage, LevelEstimatePanel, ShortcutHelp,
lesson.module.css) and their unit test; one e2e check in `lesson-controls.spec.ts`; the ui-text
contract of spec 004. design.md has the detail.
