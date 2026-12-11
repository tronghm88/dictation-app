# Design: Hint legend in a tooltip, wrong-word placeholder close to the word

## Code Context

codebase-memory-mcp did not connect in this session; the impact is traced by grep (UNVERIFIED).

- **Changed symbols**: `HintPanel` (`apps/web/src/features/lesson/HintPanel.tsx`): the legend
  markup and the `wrong` branch of `renderSlot`. CSS classes `.slotWrong`, `.legend` in
  `lesson.module.css`.
- **Depth 1 (callers)**: `HintPanel` is used by the lesson page (`LessonPage.tsx`); its props do not
  change, so no caller changes.
- **Depth 2 (should test)**: `HintPanel.test.tsx` (legend and wrong-slot tests),
  `tests/e2e/hint-ladder.spec.ts` (wrong slot, placeholder text).
- **Copy from**: the hover-only pattern of `.slotReveal:hover::after` in `lesson.module.css`.

## Predicted files

- `apps/web/src/features/lesson/HintPanel.tsx`
- `apps/web/src/features/lesson/HintPanel.test.tsx`
- `apps/web/src/features/lesson/lesson.module.css`
- `apps/web/tests/e2e/hint-ladder.spec.ts`
- `specs/001-youtube-dictation-system/spec.md`, `specs/001-youtube-dictation-system/tasks.md` (writeback note, if needed)
- this workspace, `.specify/feature.json`

Risk: LOW (presentation only, one component).

## Decisions

- **Overlay instead of two rows**: the wrong slot is an `inline-grid` with the struck word and the
  placeholder in the same cell, so both share the text baseline. The `_` glyph sits just under the
  baseline, which gives the 3–5px gap and the same line as empty slots, with no pixel tuning.
- **First letter of a wrong slot at level ≥ 3**: a small letter before the slot (owner decision
  2026-12-11, chosen over "tooltip only" and "keep b___ under the word").
- **Tooltip by CSS** (`:hover` / `:focus-within`), with `role="tooltip"` and `aria-describedby`, so
  keyboard and screen-reader users get the legend too; no new state or library.
