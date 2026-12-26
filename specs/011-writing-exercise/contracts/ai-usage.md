# Contract: what writing needs from AI cost control (spec 013)

The record of AI calls, the limits and the prices belong to
[spec 013](../../013-ai-cost-control/spec.md) and are used by every AI feature (013 FR-012, FR-014).
Writing builds no record, price setting or cost column of its own. This page says what the review
needs, so that the two builds fit. Names and storage are decided by the plan of spec 013.

## Needed before the review can run

| Operation | When writing calls it | Rule |
|---|---|---|
| `reviewLimit(userId)` | submit, lesson read | the account's own limit if an administrator set one (013 FR-009), else `WRITING_REVIEWS_PER_DAY`. 0 is allowed. Until 013 offers own limits, the default |
| `beginCall({ userId, feature: "writing_review", useId })` | before each provider call | checks the limit of all calls (20 a user and day, 013 FR-004) under a lock and saves the record first. Refuses with `call_limit` and the time it ends. If the record cannot be saved, the AI is not called |
| `finishCall(callId, { model, tokensIn?, tokensOut?, result })` | after each call, also a failed one | code works out the cost from the model's price (013 FR-018, FR-019). Missing tokens are recorded as such |

- `useId` is the review id. No text, score, comment, question or lesson is passed (013 FR-013).
- The score evaluation (`writing:eval`) records its calls without an account (013 FR-015).
- The limit of all calls uses the day of the lesson quota (configured time zone), not the learner's
  day (013 Assumptions). The two limits can end at different times.

## Behaviour in writing

- Submit, when no call is left: `409 call_limit { resetsAt }`. Nothing is saved as a review and no
  review is used.
- The limit is reached before the second call of a running review: the review is `failed` with
  `call_limit`, the review is given back, and the learner is told when to try again.
- A failed or repeated call counts toward the 20, also when the review is given back.
