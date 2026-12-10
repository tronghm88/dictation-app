# Design: Compact lesson page controls

## Code Context

UNVERIFIED by graph: codebase-memory-mcp did not connect in this session; callers were traced with grep.

| Symbol | depth-1 (will break: update) | depth-2 (should test) | Pattern to follow |
|---|---|---|---|
| `LessonView` (LessonPage.tsx) | `LessonLoader` | `LessonPage.test.tsx`, e2e `dictation`, `hint-ladder` | existing `rate` state → add `rate2` the same way |
| `Practice` | `LessonView` | `LessonPage.test.tsx`, e2e | `play()`, `playRange()` in the same file |
| `TimeBar` | `Practice` | `TimeBar.test.tsx`, `LessonPage.test.tsx` ("plays the selected time range") | keep the slider code; drop the head buttons and `onPlay` |
| `Outline` | `LessonView` | `Outline.test.tsx`, `LessonPage.test.tsx`, e2e outline checks | scroll the list element, not the page |
| `SHORTCUTS`, `shortcutFor` | `ShortcutHelp`, `Practice` | `shortcuts.test.ts` | labels only; key mapping unchanged (`replaySlow` = secondary speed) |
| `SLOW_RATE` (Practice.tsx) | `Practice` | — | becomes the default secondary speed in `LessonView` |

**Predicted files**:
`apps/web/src/features/lesson/LessonPage.tsx`, `Practice.tsx`, `TimeBar.tsx`, `Outline.tsx`,
`shortcuts.ts`, `lesson.module.css`, new `Icons.tsx`; tests `LessonPage.test.tsx`,
`TimeBar.test.tsx`, `Outline.test.tsx`, `shortcuts.test.ts`; new e2e
`apps/web/tests/e2e/lesson-controls.spec.ts`; writeback `specs/001-youtube-dictation-system/spec.md`;
this workspace (`specs/fast/20261210-104042-compact-lesson-controls/*`).

**Risk**: LOW — web UI only; no api, contract, data or grading change. The one behaviour risk is
range mode: while a range is narrowed, Tab no longer counts toward the hint ladder; the
highlighted reset button shows that state.

## Decisions

- **Secondary-speed shortcut is Shift+Tab, not Cmd+Tab.** macOS takes Cmd+Tab for switching apps
  before the browser sees it, so a web page cannot use it. Shift+Tab already meant "Nghe chậm"
  (slow replay), which is what the secondary speed replaces.
- **Each speed is a play button joined with its speed select** (`[▶ | 1x ▾] [▶ | 0.75x ▾]`), so
  mouse users can still play at the secondary speed; the requested order is kept.
- **Previous before next** (the request listed "next, back"; the usual reading order is kept).
- **Range mode**: with the play buttons as the only way to play, a narrowed range must be played by
  them; otherwise mouse users could not play a range at all. Alt+R is kept.
- **Centred scroll** uses `list.scrollTo` on the list itself, never `scrollIntoView`, so the page
  does not jump while the learner types.
- **Video at most a third of the window height** (`max-width: min(720px, 60vh)`) and the answer
  box 72 px high: at 1440×900 the hint panel was still below the fold after the layout change
  alone, which is the problem this change exists to fix.
- **Speeds stay per page** (as the single speed did before); not saved between visits.
- Rejected: a custom overlay on the video in this change (research only, see
  `research-player-overlay.md`).
