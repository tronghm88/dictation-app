# Proposal: Hint frame shows wrong and extra typed words

## Fast change

- **Work item**: #20261211-090000 — "Từ gõ thừa không được đánh dấu là bị sai" · requested by the product owner after testing dictation rounds (pasted in chat, no tracker item)
- **Branch**: `fast/20261211-090000-hint-wrong-and-extra-words`
- **Owning spec**: `specs/001-youtube-dictation-system/spec.md` (US3 hint ladder: acceptance scenario 3 [H-05], FR-046) and its contract `contracts/grading-lib.md` ("Hint slots") — found by the area changed (`packages/grading/src/diff.ts`, `HintPanel.tsx`, built in US3 of feature 001); no graph (codebase-memory-mcp did not connect), traced by grep.

> The person who ran `/speckit-fast` chose this flow. These files are the contract the merge
> request is reviewed against, with the tests and the code; the merge request is the one approval.

## Why

In the requester's words: after a few dictation rounds, extra typed words are not marked as wrong.
The hint frame can show every slot green while the answer is still "incorrect", and the learner
cannot see where the problem is. The owner asked that a wrong word is put into the slot it
replaces, marked wrong, with the `____` placeholder under it, and that an extra word is shown
where it was typed, marked wrong, without a placeholder.

## What Changes

- **Changed**: at hint level ≥ 1, a typed word that takes the place of an expected word (and is
  not correct, any-position or a near-miss) is shown in that word's slot: the learner's own word in
  red, struck through, with the slot's placeholder under it. Before: the slot stayed an empty
  placeholder and the typed word was not shown.
- **New**: a typed word that has no slot (an extra word) is shown between the slots where it was
  typed, red and struck through, without a placeholder.
- When a part of the answer has more typed words than free slots, the typed words most similar to
  the expected words (by letters) take the slots, the rest are extra.
- Unchanged: slots the learner has not reached stay placeholders and are not marked wrong; level 0
  shows only correct / incorrect; `isExactMatch`, `accuracy`, `words` and the score do not change;
  the answer is never revealed (only the learner's own letters are shown).

## Capabilities

- `hint-word-feedback`: how the hint frame shows wrong and extra typed words (modifies US3
  acceptance scenario 3 [H-05] of spec 001 and the level-1 slot rule of the grading contract).

## Impact

`packages/grading` (`checkAnswer` gets a `wrong` slot state and an `extras` list; additive to the
result type) and its tests; web `HintPanel.tsx` + CSS and their tests; e2e `hint-ladder.spec.ts`.
The api calls `checkAnswer` only for `accuracy` at level 0: no change. No data, api contract or
migration change.
