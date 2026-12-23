# Tasks: Tab only replays

## 1. Red

- [x] 1.1 Unit tests for `shortcutFor` / `targetKind`: `shortcuts.test.ts`
- [x] 1.2 Component tests: Tab from a button, on a finished sentence, in a form: `LessonPage.test.tsx`
- [x] 1.3 e2e scenario `@fast-20261223-131105` in `lesson-controls.spec.ts`

## 2. Build

- [x] 2.1 `shortcuts.ts` — Tab outside text fields and forms; `form` kind; help label
- [x] 2.2 `Practice.tsx`, `lesson.module.css` — focus the box on replay; read-only when finished

## 3. Verify

- [x] 3.1 Full web unit suite, `tsc`, `eslint`
- [x] 3.2 Full Playwright suite
- [x] 3.3 `detect_changes` inside the predicted files

## 4. Writeback

- [x] 4.1 FR-025 in the owning spec
- [x] 4.2 Owning `test-cases.md` (if it has a Tab case)
- [x] 4.3 Re-read the owning spec

## 5. Close

- [x] 5.1 `/speckit-execute-tests` (or note why not)
- [x] 5.2 Merge request or merge approval from the project owner
- [ ] 5.3 Propose Resolved

## Evidence

- Red: 5 failed / 61 passed. `expected null to be 'replay'`; `expected 'control' to be 'form'`;
  help list mismatch; `expected [] to include 'seek 0.80'`; missing `readonly` attribute. The
  read-only test first used a wrong answer; after the fix it was run again on the old `Practice.tsx`
  and failed on `toHaveAttribute("readonly")`. The form test passed from the start: it guards
  behaviour that stays.
- Green: web vitest 623 passed (53 files); `tsc` and `eslint` clean; Playwright 28/28 (e2e scenario
  written together with the code, not run red).
- `detect_changes`: only predicted files, besides the owner's own uncommitted files.
- 4.2: the owning spec folder has no Tab case to change.
- 5.1: not run — no tracker item (no Azure DevOps story to post to).
- Not checked by hand in a browser.
