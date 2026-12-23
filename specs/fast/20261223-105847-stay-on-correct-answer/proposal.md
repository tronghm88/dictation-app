# Proposal: Stay on a correct answer until the learner moves on

## Fast change

- **Work item**: #20261223-105847 — "review the auto-next feature that moves to the next sentence after a correct check; it makes users unable to read or review sentences" · requested by the product owner (inline request, no tracker item)
- **Branch**: `fast/20261223-105847-stay-on-correct-answer`
- **Owning spec**: `specs/001-youtube-dictation-system/spec.md` — US2, FR-045a — found from `onCorrectNext` (`apps/web/src/features/lesson/Practice.tsx`) → spec corpus

> The person who ran `/speckit-fast` chose this flow. These files are the contract the merge
> request is reviewed against, with the tests and the code; the merge request is the one approval.

## Why

In the requester's words: auto-next after a correct answer "makes users cannot read or review
sentences".

Clarified with the requester (2026-12-23):
- A correct answer **stays** on the sentence; Enter or "Tiếp theo" moves on.
- The next sentence then **still plays by itself** after 1 s.

## What Changes

- A correct answer no longer opens the next sentence. The result (score, answer, translation,
  vocabulary) stays on screen. **BREAKING** for the flow of #20261210-104042.
- Enter or "Tiếp theo ⏎" after a correct answer opens the next sentence, which plays after 1 s
  and shows "Câu n chính xác · x điểm" as before.
- Skip, "Xem cả câu", sentences finished earlier, and the last sentence behave as before.

## Capabilities

- `correct-answer-advance`: FR-045a changed.

## Impact

Web only: `Practice.tsx`, its page tests and e2e `dictation.spec.ts`; spec 001.
