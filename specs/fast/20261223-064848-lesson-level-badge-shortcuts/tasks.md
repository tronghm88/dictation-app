# Tasks: Lesson page — level badge under the title, shortcut panel collapsed

## 1. Red

- [x] 1.1 Failing test for "Estimated level on a learner's own lesson": `apps/web/src/features/lesson/LessonPage.test.tsx` › "shows the estimated level as a badge under the title on an own lesson (#20261223-064848)" — failed with: `expect(element).toHaveTextContent() Expected element to have text content: B1 · AI ước lượng`
- [x] 1.2 Failing test for "Shortcut panel in the right column": `apps/web/src/features/lesson/LessonPage.test.tsx` › "starts with the shortcut panel collapsed and expands it on click (#20261223-064848)" — failed with: `AssertionError: expected null not to be null` (no `<details>` in the panel)
- [x] 1.3 e2e scenario in `apps/web/tests/e2e/lesson-controls.spec.ts` (the project's e2e uses Playwright `.spec.ts`, no `.feature` files), tagged `@fast-20261223-064848`: panel collapsed, expands on click — failed with: `toBeHidden … Expected: hidden, Received: visible` on `Shift+Enter`

## 2. Build

- [x] 2.1 `LevelEstimatePanel.tsx` — render a badge (`span`) with the short text, full label as `aria-label`, reasons as `title`
- [x] 2.2 `ShortcutHelp.tsx` — wrap the list in `<details>` (closed) with `<summary>` "Phím tắt"
- [x] 2.3 `LessonPage.tsx` (`LessonView`, depth-1 caller) — render the badge under the `h1` in the header; remove it from the side column
- [x] 2.4 `lesson.module.css` — badge and summary styles

## 3. Verify

- [x] 3.1 Run the red tests and the full unit suite and confirm both are green
- [x] 3.2 Run the affected e2e module (`lesson-controls.spec.ts`) and confirm it is green
- [x] 3.3 Run `detect_changes` and confirm the changed files are inside design.md's Predicted files

## 4. Writeback

- [x] 4.1 Apply the requirements: 004 FR-043 + US7 AS3 + ui-text `level.estimate`; 001 FR-025a — dated, citing #20261223-064848
- [x] 4.2 Owning `test-cases.md`: neither `specs/001-…` nor `specs/004-…` has one — nothing to update
- [x] 4.3 Re-read both owning specs and confirm nothing still asserts the old behaviour

## 5. Close

- [x] 5.1 `/speckit-execute-tests` not run: no `test-cases.md` in either owning spec, and no tracker work item to post evidence to
- [ ] 5.2 Write the merge request: quote the requirements from `specs/`, list the red → green tests; ask a person to review
- [ ] 5.3 Propose moving the work item to Resolved (do not transition it yourself)

## Evidence

- **Red** (before production code): 1.1, 1.2 (vitest) and 1.3 (Playwright) failed on their assertions — messages above.
- **Green**: `npx vitest run` → Test Files 53 passed, Tests 608 passed. `npx tsc --noEmit` and `eslint` on the changed files: clean.
- **e2e**: `npx playwright test` (whole suite) → 25 passed, including `@fast-20261223-064848` and the `@fast-20261210-104042` layout check (it still measures the "Phím tắt" region). The run rewrote three old screenshots under `specs/fast/20261211-*`; they were restored with `git checkout`, not part of this change.
- **detect_changes** (vs `main`): code and spec files all inside Predicted files. Outside: `.specify/feature.json` (written by `create-bugfix.sh`, not committed), `layout.png` and `specs/006-worker-continuous-import/` (the user's earlier untracked work, not committed).
- **Writeback**: 004 FR-043 + US7 scenario 3 + ui-text `level.estimate.badge`; 001 FR-025a. Re-read: 004 spec lines 317/324 ("Estimated level: B1") still hold — it is the badge's accessible name; `tasks.md` T080 is history and kept.
- **Not checked**: no manual look in a real browser beyond Playwright; the badge hover text (reasons) was checked through the `title` attribute only.
