# Contract: what writing uses from AI cost control (spec 013)

The record of AI calls, the limits and the prices belong to
[spec 013](../../013-ai-cost-control/spec.md) and are used by every AI feature (013 FR-012 to
FR-014). Writing builds no record, price setting or cost column of its own, and never calls the
provider directly. The interface is defined in
[spec 013, ai-usage-service.md](../../013-ai-cost-control/contracts/ai-usage-service.md).

## What writing uses

| `AiUsageService` | When writing calls it | Note |
|---|---|---|
| `limitFor(userId, "writing_review")` | submit, lesson read | the account's own limit, else `WRITING_REVIEWS_PER_DAY`. 0 is allowed; `null` = the review is off |
| `callsLeft(userId)` | submit, lesson read | with 0 left: `409 call_limit { resetsAt }`, nothing saved as a review |
| `noteLimitReached(userId, "writing_review")` | the day's last review is taken, or one is refused | for the administrator's page |
| `call({ userId, feature: "writing_review", useId }, provider, request, accept)` | each provider call of a review | `useId` is the review id; `accept` is `checkAnswer`. Limit check, record and result happen inside |

- No text, score, comment, question or lesson is passed for the record (013 FR-013).
- The score evaluation (`writing:eval`) uses `call` with `userId: null` once it exists (013 FR-015).
- The limit of all calls uses the day of the configured time zone, not the learner's day. The two
  limits can end at different times.

## Accounts and the app limit (spec 013, clarifications)

- A new account has no AI until an administrator turns it on: `limitFor` answers 0, and writing shows
  the message for a limit of 0. Test accounts that need a review must have `users.ai_enabled`.
- `callsLeft` also counts the app's daily limit, so `call_limit` covers both.

## Behaviour in writing

- `AiLimitError` on the second call of a review: the review is `failed` with `call_limit`, the review
  is given back, and the learner is told when to try again.
- A failed or repeated call counts toward the 20 calls, also when the review is given back.
