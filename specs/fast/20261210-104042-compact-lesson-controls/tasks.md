# Tasks: Compact lesson page controls

## 1. Red

- [x] 1.1 Failing test "sentence list in the right column, kept centred": `Outline.test.tsx` (scrolls the current item to the middle), `LessonPage.test.tsx` (list follows the shortcut panel in the right column)
- [x] 1.2 Failing test "one row of playback controls": `LessonPage.test.tsx` checks the order of the labelled buttons/selects
- [x] 1.3 Failing test "primary and secondary speed": `LessonPage.test.tsx` (play uses primary, Shift+Tab and the second play button use secondary)
- [x] 1.4 Failing test "range mode": `LessonPage.test.tsx` (narrowed range → reset highlighted, play plays the range, count unchanged; reset → full); `TimeBar.test.tsx` (no "Cả câu"/"Nghe đoạn đã chọn" buttons)
- [x] 1.5 Failing test "shortcut help names both speeds": `shortcuts.test.ts`
- [x] 1.6 e2e scenario `apps/web/tests/e2e/lesson-controls.spec.ts`, tagged `@fast-20261210-104042`

## 2. Build

- [x] 2.1 `Icons.tsx` + `Practice.tsx` — one control row, two speeds, range mode, reset button
- [x] 2.2 `TimeBar.tsx` — compact one-line bar without buttons
- [x] 2.3 `LessonPage.tsx` + `lesson.module.css` — two columns, right column = shortcuts + list, `rate2` state
- [x] 2.4 `Outline.tsx` — centred auto scroll
- [x] 2.5 `shortcuts.ts` — help labels

## 3. Verify

- [x] 3.1 Red tests and the full web unit suite green; lint and typecheck clean
- [x] 3.2 e2e suite green (incl. `@fast-20261210-104042`); screenshot at 1440×900 shows the hint panel in view
- [x] 3.3 Changed files inside design.md's Predicted files (git diff, no graph)

## 4. Writeback

- [x] 4.1 Apply the requirements to `specs/001-youtube-dictation-system/spec.md` (FR-023, FR-024, FR-025 changed in place; layout + range mode added under US2), dated 2026-12-10 and citing #20261210-104042
- [x] 4.2 Owning `test-cases.md`: none exists for spec 001 — nothing to update
- [x] 4.3 Re-read the owning spec for text that still asserts the old behaviour ("slow speed", single speed)

## 5. Close

- [x] 5.1 `/speckit-execute-tests`: no test-cases.md and no tracker for spec 001 — not run
- [x] 5.2 MR draft in this file's Evidence (no remote MR tool); a person reviews spec + code
- [x] 5.3 Propose Resolved (no tracker item: the owner confirms in chat)

## Evidence

**Red (before production code)** — `npx vitest run src/features/lesson`: 8 failed / 101 passed.
- `LessonPage.test.tsx` layout: `Unable to find an accessible element with the role "combobox" and name "Tốc độ chính"`
- one row: `Unable to find an accessible element with the role "toolbar" and name "Điều khiển phát"`
- right column: `Unable to find an element by: [data-testid="lesson-side"]`
- two speeds: `Unable to find … "combobox" and name "Tốc độ chính"`
- range mode: `Unable to find … "button" and name "Chọn lại cả câu"`
- `Outline.test.tsx`: `expected last "vi.fn()" call to have been called with [ ObjectContaining {"top": 75} ]`
- `TimeBar.test.tsx`: `Found multiple elements with the role "button"`
- `shortcuts.test.ts`: `expected [ [ 'Nghe lại câu', 'Tab' ], …] to deeply equal …`
- e2e `lesson-controls.spec.ts`: `expect(outlineBox.x).toBeGreaterThan(1151)` — received 252 (list was on the left)

The "unable to find" failures are the missing behaviour itself (the new controls do not exist yet), not fixture errors.
"Alt+R still plays the range" passed at once: that behaviour is kept, not new.

**Green** — web unit 170/170; lint and typecheck clean; Playwright 7/7 (incl. `@fast-20261210-104042`).
Screenshot 1440×900: hint panel, word frame and sentence list in view; current sentence centred.

**Changed files vs prediction (git diff, no graph)**: all predicted, plus
`ShortcutHelp.tsx` (one class removed: the old `.side` class now belongs to the right column) and
`.specify/feature.json` (written by the workspace script). Prettier: only `HintPanel.test.tsx`
warns, unchanged by this change (pre-existing).

**MR draft** (no MR tool and no remote action without the owner's request):
Title: `feat(lesson): compact lesson page — sentence list on the right, one control row, two speeds, range mode (#20261210-104042)`
Body: the requirements of `specs/lesson-practice-layout/spec.md` (ADDED: sentence list in the right
column kept centred; one row of playback controls; range mode. MODIFIED: FR-023, FR-024, FR-025),
the red → green list above, and the writeback to `specs/001-youtube-dictation-system/spec.md`
(FR-023, FR-023a, FR-024, FR-025, FR-025a, US3 scenario 1). Reviewer: the product owner.

**Resolved**: proposed to the owner in chat (no tracker item).

**Follow-up (owner, same day): time bar in the row, moving tooltip, horizontal arrows**
- Red: 4 failed / 107 passed — `TimeBar.test.tsx` "no start–end text" (found the old text),
  "tooltip that moves with it" and "tooltip … keyboard" (`Unable to find … role "tooltip"`);
  `LessonPage.test.tsx` row test (`expected <section> to be <div class="_controls_…">`: the time
  bar was not in the row).
- Green: web unit 172/172; lint and typecheck clean; Playwright 7/7. Screenshot while dragging:
  tooltip "0,6 s" above the start handle, arrows ← →.
- Writeback: FR-025a extended in `specs/001-youtube-dictation-system/spec.md`.

**Follow-up 2 (owner): sentence title centred with the control row**
- Cause: the global `h2` margin (24px top, 12px bottom) moved "Câu n / N" 6 px below the row's centre.
- Red: e2e `lesson-controls.spec.ts` — `expect(|title centre − play centre|).toBeLessThanOrEqual(2)`, received 6.
- Fix: `.position { margin: 0 }`. Green: Playwright 7/7, web unit 172/172, lint clean.

**Follow-up 3 (owner): a correct answer moves on and plays the next sentence after 1 s**
- Red: `LessonPage.test.tsx` "moves to the next sentence and plays it after 1 s" —
  `Unable to find an element with the text: Câu 2 / 2` (the page stayed on the result).
  "a play by the learner within 1 s replaces the automatic play" — checked by removing the guard:
  `expected [ 'seek 2.80', 'seek 2.80' ] to have a length of 1 but got 2`.
  "stays on the sentence when the result cannot be saved" passed at once (kept behaviour, guard test).
- Changed old tests that asserted the old flow (result stays, second Enter moves on):
  `LessonPage.test.tsx` (the result of sentence 1 is now checked by opening it from the list),
  e2e `dictation.spec.ts` (two places; sentence 3's automatic play is its first play).
- Code: `useAttempt.ts` (`savedOutcome` in the view, set when the finish is saved), `Practice.tsx`
  (`onCorrectNext`, `autoPlay`, `arrivalNote`, `AUTO_PLAY_DELAY_MS = 1000`), `LessonPage.tsx`,
  CSS `.arrival`. `useAttempt.ts` was not in the first prediction: the "saved" signal lives there.
- Green: web unit 174/174; lint, typecheck clean; Playwright 7/7.
- Writeback: FR-045a added to `specs/001-youtube-dictation-system/spec.md`.
