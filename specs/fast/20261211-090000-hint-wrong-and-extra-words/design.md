# Design: Hint frame shows wrong and extra typed words

## Code Context

UNVERIFIED by graph: codebase-memory-mcp did not connect in this session; callers were traced with grep.

| Symbol | depth-1 (will break: update) | depth-2 (should test) | Pattern to follow |
|---|---|---|---|
| `hintSlots` (grading `diff.ts`) | `checkAnswer` | grading `check-*.test.ts` | near-miss pass in the same function (gap between ordered anchors) |
| `checkAnswer` / `CheckResult` / `SlotState` | web `Practice.tsx` (hints → `HintPanel`), web `useAttempt.ts` (`isExactMatch` only), api `practice.service.ts` (`accuracy` only) | `HintPanel.test.tsx`, `LessonPage.test.tsx`, e2e `hint-ladder.spec.ts` | additive field, like `firstLetters` |
| `wordState` | `checkAnswer` | `check-words.test.ts` | `nearMiss` rule: only for a word of one token |
| `HintPanel` | `Practice.tsx` | `HintPanel.test.tsx`, e2e `hint-ladder.spec.ts` | `NearMiss` rendering and the reveal button of the `empty` slot |

**Predicted files**:
`packages/grading/src/diff.ts`, `packages/grading/test/check-level1.test.ts`, new
`packages/grading/test/check-wrong-extra.test.ts`, `apps/web/src/features/lesson/HintPanel.tsx`,
`apps/web/src/features/lesson/HintPanel.test.tsx`, `apps/web/src/features/lesson/lesson.module.css`,
`apps/web/tests/e2e/hint-ladder.spec.ts`, writeback `specs/001-youtube-dictation-system/spec.md`
and `specs/001-youtube-dictation-system/contracts/grading-lib.md`, this workspace,
`.specify/feature.json`.

**Risk**: LOW — hint display only. `isExactMatch`, `accuracy`, `words` and the score are not
touched; the api uses only `accuracy`. The new result field is additive.

## Decisions

- **Slots stay one per original word** (owner decision 2026-12-10). Extra words are a separate
  list `extras: { afterWord, typed }[]` (`afterWord` = index of the slot they follow, −1 = before
  the first slot), so `slots[i]` and `revealedWordIdx` keep their meaning.
- **Pairing in a gap**: after ordered matches, any-position matches (level ≥ 2) and near-misses,
  each gap between two of these anchors pairs its free typed and expected tokens with an in-order
  alignment of least cost: a pair costs `distance / longer length` (0..1), leaving a token
  unpaired costs 1. So as many tokens as possible are paired, and the most similar ones are
  chosen ("big dogs" for "cats": "dogs" takes the slot). Ties: pair first, then expected skip.
- **Open end**: after the last anchor the learner may not have finished; the typed tokens there
  are paired with the next free slots only (the first `typed` count of them), so a word is never
  put far ahead in the sentence.
- **Words of several tokens** keep their placeholder (same rule as near-miss); their tokens are
  not paired, so the typed tokens show as extra words and nothing typed is hidden.
- **Wrong slot is still revealable** (H-08): the eye/click works as on an empty slot.
- **LCS tie-break** (found by the e2e run): `alignTokens` chose the later expected token on a tie,
  so "hi i am doug" matched "i" with "and I live" and the new pass then showed "doug" wrong in the
  slot of "in". On a tie the match now takes the earlier expected token. The number of matches
  (and `accuracy`) is the same; only which of two equal-length alignments is chosen changes.
  `result.words` is not used by app code (api uses `accuracy` only); `classifyErrors` (F-31) is
  not built yet. One level-2 test that fixed the old tie result was rewritten (same intent).
- Rejected: showing only the count-based surplus as extra (option A of the analysis): which word
  is "extra" would be arbitrary. Rejected: putting extra words into `slots`: breaks word indexes.
