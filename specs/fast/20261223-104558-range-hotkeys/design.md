# Design: Hotkeys to pick a 2-second time range

## Code Context

From `trace_path(direction: "inbound", depth: 2)` and grep:

| Symbol | depth-1 (will break: update) | depth-2 (should test) | Pattern to follow |
|---|---|---|---|
| `shortcutFor`, `ShortcutAction`, `SHORTCUTS` (`shortcuts.ts`) | `Practice` keydown effect → `runShortcut`; `ShortcutHelp` | `LessonPage` | the `Alt+R` branch (`e.code`, because Option+key types a character on macOS) |
| `Practice.playRange` | `play`, `runShortcut('replayRange')`, play buttons | `LessonPage` range tests | reuse with an explicit range |
| `TimeBar` (`RelativeRange`) | `Practice` | — | add a pure `rangeForSlot` next to it |

**Predicted files**:
`apps/web/src/features/lesson/shortcuts.ts`, `apps/web/src/features/lesson/shortcuts.test.ts`,
`apps/web/src/features/lesson/TimeBar.tsx`, `apps/web/src/features/lesson/TimeBar.test.tsx`,
`apps/web/src/features/lesson/Practice.tsx`, `apps/web/src/features/lesson/LessonPage.test.tsx`,
`apps/web/tests/e2e/lesson-controls.spec.ts`,
`specs/001-youtube-dictation-system/spec.md`,
`specs/fast/20261223-104558-range-hotkeys/**`

**Risk**: LOW — new keys only; existing shortcuts and range rules are unchanged; no API change.

## Decisions

- **Alt+1…9 / Alt+0** (requester's choice from options): same modifier as Alt+R and Alt+↑/↓.
  Matched on `e.code` (`Digit1`…`Digit9`, `Digit0`) because Option+digit types "¡™£…" on a Mac.
  The number row only; numpad keys are not matched (rejected: they differ by layout).
- **Plays at once** (requester's choice): `playRange` gets the new range directly, since the
  React state is not updated yet in the same handler.
- **2 s is a constant in the web app** (`RANGE_SLOT_S`), not server config: the requester fixed
  it. Rejected: a new `player.rangeSlotS` setting (API + contract change).
- `ShortcutAction` grows `'resetRange'` and `` `range${1..9}` `` strings rather than becoming an
  object type: smallest change to the existing `switch`.
