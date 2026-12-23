# Tasks: Stay on a correct answer until the learner moves on

## 1. Red

- [x] 1.1 `LessonPage.test.tsx` — a correct answer stays; a second Enter moves on and plays; a skipped sentence does not auto-play
- [x] 1.2 e2e `dictation.spec.ts`, tagged `@fast-20261223-105847` — stays on the result, then moves on

## 2. Build

- [x] 2.1 `Practice.tsx` — remove the auto-advance effect; `enter` calls `onCorrectNext` after a correct answer

## 3. Verify

- [x] 3.1 Full web unit suite, `tsc`, `eslint`
- [x] 3.2 Whole e2e suite
- [x] 3.3 `detect_changes` inside Predicted files

## 4. Writeback

- [x] 4.1 Spec 001 FR-045a — dated, citing #20261223-105847
- [x] 4.2 Owning `test-cases.md`: none
- [x] 4.3 Re-read spec 001 for anything still asserting auto-next

## 5. Close

- [x] 5.1 `/speckit-execute-tests`: no `test-cases.md`, no tracker item
- [ ] 5.2 Merge: as the user decides
- [ ] 5.3 Propose Resolved

## Evidence

- **Clarified** (2026-12-23): stay on a correct answer, Enter moves on; the next sentence still plays by itself.
- **Red**: page test "a correct answer stays…" — `Unable to find an element by: [data-testid="sentence-result"]`; e2e `@fast-20261223-105847` — `getByTestId('sentence-result').getByText('Chính xác!')` not found. "a skipped sentence … without playing" passed before the change: it guards unchanged behaviour.
- **Green**: web `vitest` 620 passed; `tsc --noEmit`, `eslint` clean.
- **detect_changes / git**: `audio-lesson.spec.ts` was not predicted (it also asserted the jump); added to design.md. `.specify/feature.json`, `CLAUDE.md`, `layout.png`, `specs/006-*` are not part of this change.
- **Writeback**: spec 001 FR-045a.
