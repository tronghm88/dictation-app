# Proposal: Hint ladder — a level every 2 replays or every 2 wrong checks

## Fast change

- **Work item**: #20261223-102117 — "update the mechanism that controls the dictation hint. Now it is only shown after 5 replays, now I want only 2, means the hint shows at the 3rd time; this rule applies to checking too, not combined" · requested by the product owner (inline request, no tracker item)
- **Branch**: `fast/20261223-102117-hint-ladder-two-steps-and-checks`
- **Owning spec**: `specs/001-youtube-dictation-system/spec.md` — US3 (hint ladder), FR-040, FR-042, scenario 6 — found from `hintLevelForReplays` (`packages/grading/src/ladder.ts`, H-01/H-02) → spec corpus

> The person who ran `/speckit-fast` chose this flow. These files are the contract the merge
> request is reviewed against, with the tests and the code; the merge request is the one approval.

## Why

In the requester's words: today the hint is shown only after 5 replays; they want it after 2,
so the hint shows on the 3rd play. Wrong checks should unlock hints too. No further reason given.

Clarified with the requester (2026-12-23):
- "not compact" = replays and wrong checks are **separate** counts; they are not added together.
- Every level is 2 steps: thresholds **2 / 4 / 6 / 8** (was 5 / 8 / 11 / 14).

## What Changes

- Default `hint.replaysPerLevel` changes from `[5, 3, 3, 3]` to `[2, 2, 2, 2]`.
- Wrong checks (Enter with a wrong answer) now unlock hint levels with the same steps.
- Hint level = the higher of (level by replays) and (level by wrong checks). Levels never go down.
- When a wrong check opens a new level, the learner sees "Đã mở thêm gợi ý" as with replays.
- A learner whose `users.settings.hint` overrides the steps keeps their own steps for both counts.
- No API or data change: `submits` and `hintLevel` are already saved on the attempt.

## Capabilities

- `hint-ladder`: FR-040, FR-042 and US3 scenario 6 changed (thresholds and what counts).

## Impact

`packages/grading` (default config), `apps/web/src/features/lesson/useAttempt.ts` and
`Practice.tsx`, their tests, the e2e hint ladder; spec 001 (spec, data-model, grading-lib
contract). The API takes the default from `@dictation/grading`, so the lesson's `config.hint`
changes too. design.md has the detail.
