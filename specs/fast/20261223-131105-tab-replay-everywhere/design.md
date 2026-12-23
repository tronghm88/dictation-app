# Design: Tab only replays

## Code Context

| Symbol | depth-1 (will break: update) | depth-2 (should test) | Pattern to follow |
|---|---|---|---|
| `shortcutFor` | `Practice.onKeyDown` | — | the existing Alt branch |
| `targetKind` | `Practice.onKeyDown` | — | the existing kinds |
| `Practice` | `LessonPage` | — | click handlers that focus the answer box |

**Predicted files**: `apps/web/src/features/lesson/shortcuts.ts`, `shortcuts.test.ts`, `Practice.tsx`,
`lesson.module.css`, `LessonPage.test.tsx`, `apps/web/tests/e2e/lesson-controls.spec.ts`,
`specs/001-youtube-dictation-system/spec.md`, this folder

**Risk**: MEDIUM — code change is small, but keyboard-only users can no longer move through the
lesson page with Tab or Shift+Tab (WCAG 2.1.1 / 2.1.2).

## Decisions

- Shift+Tab also replays everywhere. Chosen by the project owner on 2026-12-23 over the recommended
  option (keep Shift+Tab for moving backwards), after the accessibility effect was stated.
- Forms, text fields and dropdowns keep normal Tab (chosen by the project owner), so a new target
  kind `form` marks buttons inside a form.
- `readOnly` instead of `disabled` for a finished sentence: a disabled box cannot take the focus.
  While the attempt is loading the box stays disabled.
