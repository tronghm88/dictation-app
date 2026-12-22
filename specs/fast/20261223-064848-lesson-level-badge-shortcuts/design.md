# Design: Lesson page — level badge under the title, shortcut panel collapsed

## Code Context

From `trace_path(direction: "inbound", depth: 2)`:

| Symbol | depth-1 (will break: update) | depth-2 (should test) | Pattern to follow |
|---|---|---|---|
| `LevelEstimatePanel` (`apps/web/src/features/lesson/LevelEstimatePanel.tsx`) | `LessonView` (renders it in the side column) | `LessonLoader` | `.suggestState` pill in `lesson.module.css` (rounded badge) |
| `ShortcutHelp` (`apps/web/src/features/lesson/ShortcutHelp.tsx`) | `LessonView` | `LessonLoader` | `VocabPanel` `<details open={!collapsed}>` with a `<summary>` title |

Tests that assert the old behaviour: `LessonPage.test.tsx` ("shows "Trình độ ước lượng" with
the reasons on an own lesson", "shows no estimate…", and the two uses of the "Phím tắt"
complementary region), `tests/e2e/lesson-controls.spec.ts` (layout check measures the "Phím tắt"
panel; it stays a `complementary` region, so the check still holds).

**Predicted files**:
`apps/web/src/features/lesson/LevelEstimatePanel.tsx`,
`apps/web/src/features/lesson/ShortcutHelp.tsx`,
`apps/web/src/features/lesson/LessonPage.tsx`,
`apps/web/src/features/lesson/lesson.module.css`,
`apps/web/src/features/lesson/LessonPage.test.tsx`,
`apps/web/tests/e2e/lesson-controls.spec.ts`,
`specs/004-master-library/spec.md`, `specs/004-master-library/contracts/ui-text.md`,
`specs/001-youtube-dictation-system/spec.md`,
`specs/fast/20261223-064848-lesson-level-badge-shortcuts/**`

**Risk**: LOW — presentation only, two leaf components with one caller; no API or data change.

## Decisions

- **Reasons kept on hover, not dropped.** FR-043 asks for the reasons; the request asks for a
  "simple badge". The badge shows only "B1 · AI ước lượng"; the reasons go into its `title`
  (hover text). Rejected: dropping the reasons (would delete part of FR-043 without the owner
  saying so). The reviewer can drop them if that is what was meant.
- **Native `<details>`/`<summary>` for the shortcut panel**, like `VocabPanel`: keyboard and
  screen-reader support with no state code. The outer `<aside aria-label="Phím tắt">` stays so
  the region and the layout checks keep their name.
- The component keeps the name `LevelEstimatePanel` and its file (no rename: no drive-by changes).
