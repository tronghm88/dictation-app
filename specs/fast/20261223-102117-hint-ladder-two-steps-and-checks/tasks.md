# Tasks: Hint ladder — a level every 2 replays or every 2 wrong checks

## 1. Red

- [x] 1.1 "Thresholds per level": `packages/grading/test/ladder.test.ts` — default `[2,2,2,2]` gives 2/4/6/8 → 1/2/3/4
- [x] 1.2 "What unlocks hints": `apps/web/src/features/lesson/useAttempt.test.tsx` — 2 wrong checks → level 1 and a hint use recorded; 1 replay + 1 wrong check → 0; 4 checks + 2 replays → 2; resume with saved submits
- [x] 1.3 e2e `apps/web/tests/e2e/hint-ladder.spec.ts`, tagged `@fast-20261223-102117`: level 1 at the 3rd play; level 1 after 2 wrong checks with "Đã mở thêm gợi ý"

## 2. Build

- [x] 2.1 `packages/grading/src/config.ts` — default `[2, 2, 2, 2]`
- [x] 2.2 `useAttempt.ts` — `levelFor(replays, checks, saved)`; `registerPlay`, constructor, `merge` use both counts; `check` raises the level on a wrong check and returns `'hint'` when a level opens
- [x] 2.3 `Practice.tsx` (`enter`) — `'hint'` behaves like `'incorrect'` and shows "Đã mở thêm gợi ý"
- [x] 2.4 Update the tests that pinned the old default (5 / 8 / 11 / 14)

## 3. Verify

- [x] 3.1 Red tests green; full unit suites green (grading, web, api unit)
- [x] 3.2 Affected e2e (`hint-ladder.spec.ts`, then the whole e2e suite) green
- [x] 3.3 `detect_changes` inside Predicted files

## 4. Writeback

- [x] 4.1 Spec 001: FR-040, FR-042, US3 scenario 6, the "thresholds 5 / 8 / 11 / 14" assumption; data-model §7; grading-lib contract — dated, citing #20261223-102117
- [x] 4.2 Owning `test-cases.md`: none in spec 001 (note)
- [x] 4.3 Re-read spec 001 for anything still asserting 5 / 8 / 11 / 14

## 5. Close

- [x] 5.1 `/speckit-execute-tests` not run: spec 001 has no `test-cases.md`, and there is no tracker item
- [ ] 5.2 Merge request / merge: as the user decides
- [ ] 5.3 Propose Resolved

## Evidence

- **Clarified with the requester** (2026-12-23): replays and wrong checks are separate counts (the higher level wins, not added together); steps `[2, 2, 2, 2]`.
- **Red** (before production code):
  - 1.1 `packages/grading/test/ladder.test.ts`: 9 failed — `AssertionError: expected +0 to be 1`, `expected [ 5, 3, 3, 3 ] to deeply equal [ 2, 2, 2, 2 ]`.
  - 1.2 `useAttempt.test.tsx` "wrong checks unlock hints too": 4 failed — `expected 'incorrect' to be 'hint'`, `expected +0 to be 2`. "does not add replays and wrong checks together" passed at once, as expected: today checks do not count at all. It guards the "not added" rule.
  - 1.3 e2e `@fast-20261223-102117`: failed — `toHaveCSS … Expected: "rgb(161, 98, 7)", Received: "rgb(21, 128, 61)"` (still level 0 at 2 replays).
- **Old tests updated** (they pinned 5 / 8 / 11 / 14): 10 in `useAttempt.test.tsx`; `packages/grading/test/config.test.ts`; `apps/api/test/unit/learner-config.spec.ts`, `apps/api/test/integration/lesson.spec.ts` (default is now `[2,2,2,2]`, so the override example became `[3,3,3,3]`); e2e `hint-ladder.spec.ts` (thresholds 2/4/6/8, score 75 → 84 with 2 replays) and `dictation.spec.ts` (sentence 3 stays at level 0 with 1 replay + 1 wrong check).
- **Green**: grading `vitest` 243 passed; web `vitest` 613 passed; api unit + contract 460 passed; api integration `lesson.spec.ts` 11 passed; `tsc --noEmit` (web, grading) and `eslint` clean; Playwright whole suite 26 passed. The e2e runs rewrite three old screenshots under `specs/fast/20261211-*`; they were restored each time, not part of this change.
- **detect_changes** (vs `main` e2aa7ca): inside Predicted files except `packages/grading/test/config.test.ts` — it pins the default config, so it had to change (prediction missed it). `LessonPage.test.tsx` was predicted but did not need a change. Not part of this change and not committed: `.specify/feature.json`, `CLAUDE.md`, `layout.png`, `specs/006-worker-continuous-import/` (the user's own work in progress).
- **Writeback** (spec 001): FR-040, FR-042, US3 scenario 6 changed, scenario 10 added, the thresholds assumption; data-model §7; grading-lib contract (config comment, example, test table). `tasks.md` T080/T089 are history and stay as they are.
- **Follow-up (not done)**: the level-0 message "Chưa có gợi ý ở bước này. Nghe lại để tự sửa, gợi ý sẽ mở dần." only talks about replaying; wrong checks now open hints too. Consider new wording (product decision).
- **Effect to watch**: hints open much sooner, and the score counts replays and revealed words, not checks, so scores may rise.
