# Research: AI cost control

**Date**: 2026-12-26 | **Code studied**: `main` at `4ebb706` (holds specs 008 and 010).

Markers: **Fact** (read in the code or documents), **Assumption**, **Recommendation**, **Confirm**.

## R1. One place for every call

**Fact**: the only online AI call today is in `reports/ai-step.service.ts` (`provider.generateJson`).
The writing review (spec 011) will be the second. The worker uses only local models.

**Decision**: a new module `ai-usage` with one method that does the limit check, the record, the call
and the result: `AiUsageService.call(...)`. No other code calls `generateJson`; a test keeps it so.

**Rationale**: FR-012, FR-014, SC-002; a new feature cannot forget the record (requirement section 9).

**Alternatives**: separate "before" and "after" calls made by each feature (easy to forget one); a
record inside each adapter (the adapter does not know the account or feature).

## R2. Limits count before the call

**Decision**: under a per-account advisory lock, count today's records, then save a `pending` record,
then call the provider outside the transaction.

**Rationale**: FR-005, SC-001, US1 scenario 5. "The record cannot be saved: the AI is not called"
follows. A `pending` record left by a crash still counts, and reports show it as failed without
tokens after 1 hour; no clean-up job is needed.

**Existing code**: `videos/quota.service.ts` (lock and ledger), `common/time/quota-day.ts`
(`quotaDayDate`, `nextQuotaReset`, `formatInZone`).

## R3. Uses and calls

- **Call limit** (all features): counts records of the account and day, failed ones too (FR-004).
- **Report comments** (3 a day): counts distinct `use_id` (the report id) of the day. A retry of the
  same report is the same use.
- **Writing review** (4 a day): writing keeps its own ledger (spec 011), because its day is the
  learner's day and a failed review gives the review back. It asks this module for the number.
- **Uses shown to the administrator**: distinct `use_id` with at least one successful call. The
  average cost of one use is all cost of the feature, failed calls included, divided by the uses.

## R4. Days and months

The record stores `day` in the configured time zone (`QUOTA_TIME_ZONE`, Vietnam by default). The
call limit, the report limit, the month and the daily costs use it (spec Assumptions). A changed
learner time zone has no effect.

## R5. Cost and price

**Decision**: prices are a setting, `AI_MODEL_PRICES`, as `model=in/out` in US dollars per million
tokens, comma separated. The price is looked up when the call ends, first by the configured model
name, then by the name the provider reports. Price and cost are stored in the record.

**Rationale**: FR-018 to FR-020, US2 scenario 3. Providers often answer with a dated model name.

**Fact**: the adapters drop the token counts when they reject an answer (refusal, cut off, not
JSON). **Decision**: `AiProviderError` carries the usage when the provider sent it, so those calls
are not recorded as free (SC-004).

## R6. Features without a limit

**Decision**: each feature has a limit setting with a default in code. A setting that is present and
empty means "no limit configured": the feature is off, a warning is logged at start, and the page
shows why (FR-002, US1 scenario 4). An empty limit of all calls turns every feature off.

| Setting | Default |
|---|---|
| `AI_CALLS_PER_DAY` | 20 |
| `WRITING_REVIEWS_PER_DAY` | 4 |
| `AI_REPORT_COMMENTS_PER_DAY` | 3 |

`WRITING_REVIEWS_PER_DAY` is read here, so writing has no second copy of it.

The limits apply to every learner and moderator account; no role is exempt (FR-010). Each feature
keeps its own switch: `AI_REPORTS_ENABLED`, and `WRITING_REVIEW_ENABLED` of spec 011 (FR-011). The
learner sees reviews left in the writing screens of spec 011, never a cost (FR-008).

## R7. Reports without AI comments

**Decision**: a new report state `limit`. The report keeps its rule insights, shows no note about AI,
and is not tried again (FR-007, spec edge case).

**Alternative**: reuse `disabled` — rejected, its note says AI comments are switched off.

## R8. Budget and warnings

The overview banners of spec 006 (`DashboardService.warnings`) get one more kind, `ai_budget`. No
job and no stored state: the month's cost is summed when the page or the overview is read. The volume
is small (at most a few thousand records a month).

The strongest of the 80% and 100% warnings is shown; the forecast warning is shown with the 80% one,
not with the 100% one.

## R9. Deleted accounts

`ai_calls.user_id` becomes `NULL` when the account is deleted, and `origin` stays `user`, so the page
can tell "Tài khoản đã xóa" from "Không thuộc tài khoản nào" (operator calls).

**Fact**: today only pending accounts can be deleted (`AdminUsersService.reject`).

## R10. Release order

Spec 011 waits for the record and the limit of all calls. So step 1 of the delivery order is only
what writing and the reports need; the admin page follows. Migration name
`20261227100000_ai_usage`: it sorts before writing's `20261228000000_writing_exercise`.

## R11. AI access of an account

**Decision** (owner, clarification): `users.ai_enabled`. The migration adds it as `true` for every
row that exists and then makes `false` the default, so every later way of making an account
(Google sign-in, sign-up, operator tools) starts without AI, with no change to those paths.

An account without access: `limitFor` answers 0, `call` refuses with `AiLimitError { key: "access" }`,
and no limit day is noted. Writing and reports behave as for a limit of 0.

**Recommendation**: tests and fixtures that expect AI must set `ai_enabled`.

## R12. Limit for the whole app

**Decision** (owner, clarification): `AI_APP_CALLS_PER_DAY`, 300 by default, counts today's calls of
all users. Empty = all online AI off. Operator calls are not counted and not refused.

The check runs under one app lock taken before the account lock, so two accounts cannot pass the
last call together. The transaction is short and the volume small.

## R13. Missing price

The overview gets a warning `ai_price_missing` with the models: the model of each switched-on
feature without a price, and models of this month's calls that have no cost for that reason. The AI
keeps running.

## Confirm (owner)

1. **Prices**: the owner enters them for the model in use, from the provider's price list.
2. The two days differ: writing uses the learner's day, the other limits Vietnam time.
3. "Uses" counts successful ones only (R3).
