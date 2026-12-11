# Tasks: Hint legend in a tooltip, wrong-word placeholder close to the word

Work item #20261211-160449 · owning spec `specs/001-youtube-dictation-system/spec.md` (US3, FR-046a)

## 1. Red

- [x] 1.1 Failing unit tests in `apps/web/src/features/lesson/HintPanel.test.tsx`: legend in a tooltip described by a "(!)" button; wrong slot is one overlay cell; first letter of a wrong slot outside the placeholder at level 3
- [x] 1.2 e2e in `apps/web/tests/e2e/hint-ladder.spec.ts`, tagged `@fast-20261211-160449`: legend hidden, shown on hover; the placeholder of a wrong slot is 3–5px under the word and on the line of an empty slot's placeholder

## 2. Build

- [x] 2.1 `HintPanel.tsx` — legend moves into a tooltip on a "(!)" button; wrong slot renders the struck word and placeholder in one cell, first letter before it
- [x] 2.2 `lesson.module.css` — `.slotWrong` overlay grid, tooltip styles, small first-letter style

## 3. Verify

- [x] 3.1 Run the red tests and the full unit suite and confirm both are green
- [x] 3.2 Run the affected e2e module (scenarios tagged `@fast-20261211-160449`) and confirm it is green
- [x] 3.3 Check the changed files are inside design.md's Predicted files (`git diff --stat`; detect_changes unavailable)

## 4. Writeback

- [x] 4.1 Apply the requirements to `specs/001-youtube-dictation-system/spec.md` (FR-046a changed, legend requirement added), dated and citing #20261211-160449
- [x] 4.2 Owning `test-cases.md`: none exists for 001 — nothing to update
- [x] 4.3 Re-read the owning spec and confirm nothing still asserts the old behaviour

## 5. Close

- [x] 5.1 `/speckit-execute-tests`: no test-cases.md and no tracker — not run
- [x] 5.2 No remote / no tracker: commit on the fast branch and merge locally as before; the user reviews spec and code together
- [x] 5.3 Propose closing the item

## Evidence

- **Red (unit)**, `npx vitest run src/features/lesson/HintPanel.test.tsx`, 3 failed / 27 passed:
  - `explains wrong and extra words in the legend` — `TestingLibraryElementError: Unable to find an element with the role "tooltip"`
  - `shows the legend only as the tooltip of a "(!)" button` — `Unable to find an accessible element with the role "button" and name "Chú thích màu gợi ý"`
  - `draws a wrong word and its placeholder in one cell…` — `AssertionError: expected null not to be null` (no `[data-wrong-cell]`)
- **Red (e2e)**, `@fast-20261211-160449` — `expect(locator).toBeVisible() failed … getByRole('button', { name: 'Chú thích màu gợi ý' }) … element(s) not found`
- **Changed tests**: the two slot-button counts now count `[data-reveal]` (the "(!)" button is not a slot); the H-08 hover test checks the placeholder has no `aria-describedby` instead of "no tooltip on the page".
- **Green**: web unit 17 files, 200/200; `tsc --noEmit` clean; `npm run lint` no errors; e2e `hint-ladder.spec.ts` 5/5 (includes `@fast-20261211-160449`).
- **Diff vs prediction**: all files predicted. Extra: `specs/fast/20261211-090000-hint-wrong-and-extra-words/hint-wrong-extra.png` is rewritten by that change's e2e on every run (it now shows the new layout).
- **Screenshots**: `hint-wrong-underline.png` (level 1), `hint-wrong-level3.png` (small first letter), `hint-legend-tooltip.png` (tooltip on hover).
- 4.2: no `test-cases.md` for 001. 5.1: not run (no test cases, no tracker). 5.2: no remote; the user reviewed it in the browser and asked to commit and merge (2026-12-11).
