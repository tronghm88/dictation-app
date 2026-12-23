# Tasks: Hotkeys to pick a 2-second time range

## 1. Red

- [x] 1.1 "Pick a 2-second range": `TimeBar.test.tsx` — `rangeForSlot` (2nd part, cut at the end, minimum length, after the end → null)
- [x] 1.2 "Pick … / Reset": `shortcuts.test.ts` — Alt+Digit1..9 → `range1..9`, Alt+Digit0 → `resetRange`, not in other text fields
- [x] 1.3 "Pick … / Reset" in the page: `LessonPage.test.tsx` — Alt+2 sets 2.0–4.0 and plays the range without counting; Alt+0 resets
- [x] 1.4 "Keyboard shortcuts": `shortcuts.test.ts` — the help list has Alt+1…9 and Alt+0
- [x] 1.5 e2e `lesson-controls.spec.ts`, tagged `@fast-20261223-104558`

## 2. Build

- [x] 2.1 `TimeBar.tsx` — `RANGE_SLOT_S`, `rangeForSlot`
- [x] 2.2 `shortcuts.ts` — actions, matching, help rows
- [x] 2.3 `Practice.tsx` — `runShortcut` cases; `playRange(speed, range)`

## 3. Verify

- [x] 3.1 Red tests green; full web unit suite green; `tsc`, `eslint`
- [x] 3.2 e2e `lesson-controls.spec.ts`, then the whole e2e suite
- [x] 3.3 `detect_changes` inside Predicted files

## 4. Writeback

- [x] 4.1 Spec 001: FR-025 changed; FR-023b added (range hotkeys); US2 scenario added — dated, citing #20261223-104558
- [x] 4.2 Owning `test-cases.md`: none in spec 001 (note)
- [x] 4.3 Re-read spec 001 for shortcut lists that need the new keys

## 5. Close

- [x] 5.1 `/speckit-execute-tests` not run: spec 001 has no `test-cases.md`, and there is no tracker item
- [ ] 5.2 Merge: as the user decides
- [ ] 5.3 Propose Resolved

## Evidence

- **Clarified with the requester** (2026-12-23): keys Alt+1…9 / Alt+0 (chosen from options; Ctrl/Cmd+digit not offered because browsers switch tabs with it); Alt+N selects and plays at once.
- **Before red**: a stub `rangeForSlot` returning `null` and the new `ShortcutAction` members were added so the tests compile and fail on their assertions, not on imports.
- **Red**:
  - 1.1 `TimeBar.test.tsx` › `rangeForSlot`: `AssertionError: expected null to deeply equal { from: +0, to: 2 }` and `… { from: 5.7, to: 6.2 }`. "gives null … after the end" passed with the stub (it returns `null`); it is a guard.
  - 1.2 `shortcuts.test.ts`: `AssertionError: expected null to be 'range1'`.
  - 1.3 `LessonPage.test.tsx`: `toHaveAttribute("aria-valuenow", "2")` failed (still 0).
  - 1.4 `shortcuts.test.ts`: `expected [ 'Tab', 'Shift+Tab', 'Alt+R', …(5) ] to deeply equal ArrayContaining ["Alt+1…9", "Alt+0"]`.
  - 1.5 e2e `@fast-20261223-104558`: `toHaveAttribute … Expected: "2", Received: "0"`.
- **Old test updated**: `shortcuts.test.ts` "lists every action with its keys in Vietnamese" pins the whole help list; it now has the two new rows.
- **Green**: web `vitest` 619 passed; `tsc --noEmit` and `eslint` clean; Playwright whole suite 27 passed (old screenshots under `specs/fast/20261211-*` rewritten by the run were restored).
- **detect_changes**: the code diff is exactly the Predicted files. Not part of this change and not committed: `.specify/feature.json`, `CLAUDE.md`, `layout.png`, `specs/006-worker-continuous-import/`.
- **Writeback** (spec 001): FR-025 changed; FR-023b and US2 scenario 11 added.
- **Not checked**: a real Mac keyboard by hand (Option+digit). Playwright sends `Alt+Digit2` with `code` set, as a Mac would; no manual test was done. Numpad digits are not matched (decision in design.md).
