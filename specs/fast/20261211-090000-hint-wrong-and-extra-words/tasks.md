# Tasks: Hint frame shows wrong and extra typed words

## 1. Red

- [x] 1.1 Failing grading tests for "extra typed words are shown where they were typed" and "typed words that replace an expected word are shown in its slot": new `packages/grading/test/check-wrong-extra.test.ts`
- [x] 1.2 Update the test that asserted the old behaviour ("professor whit" → every other slot empty): `packages/grading/test/check-level1.test.ts`
- [x] 1.3 Failing web tests: `HintPanel.test.tsx` draws a `wrong` slot (struck-through word + placeholder, still revealable) and extra words between slots
- [x] 1.4 e2e scenario in `apps/web/tests/e2e/hint-ladder.spec.ts`, tagged `@fast-20261211-090000`

## 2. Build

- [x] 2.1 `packages/grading/src/diff.ts` — `wrong` slot state, `extras` in `CheckResult`, gap pairing by least cost, open-end rule
- [x] 2.2 `apps/web/src/features/lesson/HintPanel.tsx` + `lesson.module.css` — draw `wrong` slots and extra words
- [x] 2.3 `packages/grading/src/diff.ts` `alignTokens` — on an LCS tie take the earlier expected token (found by the e2e run, see design.md Decisions)

## 3. Verify

- [x] 3.1 Red tests, the full grading and web unit suites, api unit suite green; lint and typecheck clean
- [x] 3.2 e2e `hint-ladder.spec.ts` green (incl. `@fast-20261211-090000`)
- [x] 3.3 Changed files inside design.md's Predicted files (git diff, no graph)

## 4. Writeback

- [x] 4.1 Apply the requirements to `specs/001-youtube-dictation-system/spec.md` (US3 scenario 3 changed in place; extra words added under US3) and `contracts/grading-lib.md`, dated 2026-12-11, citing #20261211-090000
- [x] 4.2 Owning `test-cases.md`: none exists for spec 001 — nothing to update
- [x] 4.3 Re-read the owning spec and contract for text that still says unmatched slots are never wrong

## 5. Close

- [x] 5.1 `/speckit-execute-tests`: no test-cases.md and no tracker for spec 001 — not run
- [x] 5.2 MR draft in Evidence (no remote MR tool); a person reviews spec + code
- [x] 5.3 Propose Resolved (no tracker item: the owner confirms in chat)

## Evidence

**Red (before production code)**
- grading `npx vitest run`: 15 failed / 206 passed. Examples:
  - `check-level1` "professor whit": `expected { kind: 'empty' } to deeply equal { kind: 'wrong', typed: 'whit' }`
  - `check-wrong-extra` "big dogs": `expected [ 'I', 'like', '_' ] to deeply equal [ 'I', 'like', '~dogs~' ]`
  - `check-wrong-extra` open end: `expected [ 'where', '_', … ] to deeply equal [ 'where', '~thong~', … ]`
  - every extras test: `expected undefined to deeply equal [ { afterWord: 5, typed: 'big' } ]` (the field did not exist)
- grading, tie-break (checked by putting the old `>=` back): 2 failed —
  `check-level2` "on a tie…": `expected { kind: 'anyPosition', word: 'the' } to deeply equal { kind: 'correct', … }`;
  `check-wrong-extra` "hi i am doug": `expected [ 'Hi', '_', '_', … ] to deeply equal [ 'Hi', '~i~', 'Doug', … ]`
- web `HintPanel.test.tsx`: 3 failed — `Error: no slot 3` (a `wrong` slot was not drawn at all: the
  missing behaviour), `expected [] to deeply equal [ 'so', 'big', 'today' ]`, legend text missing.
- e2e first run: the Doug scenario showed the tie problem (slot 1 `empty`, "doug" wrong in "in").

**Old tests changed because they asserted the old behaviour**: `check-level1` "professor whit"
(slot 1 is now `wrong`); `check-nearmiss` 8 "not a near-miss" lines (`empty` → `wrong`; "look it it"
→ `not.toBe('nearMiss')`, its 2nd "it" is extra); `check-level2` "earliest free position" (new
input without a tie, same intent) + new tie test; e2e Doug scenario (slot 1 `wrong` "i", extra "am").

**Green** — grading 223/223; web unit 198/198; api unit + contract 96/96; Playwright 8/8 (incl.
`@fast-20261211-090000`); typecheck (grading, web, api) and eslint clean. Prettier: changed files
keep their earlier state (`HintPanel.tsx`, CSS clean; `hint-ladder.spec.ts`, grading tests were
already not Prettier-clean and were not reformatted).
Screenshot: `hint-wrong-extra.png` ("I like cats." typed "i like big dogs" → `I like ~big~ ~dogs~` with `____` under "dogs").

**Changed files vs prediction (git diff, no graph)**: all predicted, plus
`packages/grading/test/check-level2.test.ts` and `check-nearmiss.test.ts` (old tests that asserted
the old behaviour, see above). `spec.md` and `lesson.module.css` also hold uncommitted US4 work
from before this change: only the hunks of this change belong to it.

**MR draft** (no MR tool; nothing pushed):
Title: `feat(hints): show wrong and extra typed words in the hint frame (#20261211-090000)`
Body: requirements of `specs/hint-word-feedback/spec.md` (ADDED: extra typed words shown where
they were typed. MODIFIED: US3 scenario 3 [H-05] — typed words that replace an expected word are
shown in its slot), the red → green list above, the LCS tie-break decision, and the writeback to
`spec.md` (US3 scenario 3, FR-046a) and `contracts/grading-lib.md`. Reviewer: the product owner.

**Resolved**: proposed to the owner in chat (no tracker item).
