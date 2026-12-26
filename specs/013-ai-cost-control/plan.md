# Implementation Plan: AI cost control

**Branch**: `013-ai-cost-control` | **Date**: 2026-12-26 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/013-ai-cost-control/spec.md`, with
`docs/requirements/ai-cost-control.md`.

Delta on the code of `main` ([specs/010-learner-home-page/plan.md](../010-learner-home-page/plan.md)
and the plans before it).

## Summary

Inside the existing api, web app and database (no new deployable, no new dependency):

1. **One gate for every online AI call**: `AiUsageService.call` checks the limits, records the call
   before it is made, and stores tokens and cost after it.
2. **Report comments** go through the gate, with a limit of 3 a day.
3. **Admin page "Chi phí AI"**, budget banners, per-account numbers and CSV.
4. **Own limits** for one account.
5. **AI access**: new accounts start without AI until an administrator turns it on; a limit of calls a
   day for the whole app.

**Spec 011 (writing) waits for step 1 of the delivery order.** What it needs is in
[contracts/ai-usage-service.md](./contracts/ai-usage-service.md). Details: [research.md](./research.md).

## Technical Context

**Language/Version**: TypeScript (NestJS api, React PWA), unchanged. The worker does not change.
**Primary Dependencies**: no new package.
**Storage**: PostgreSQL; 3 new tables, 4 new enums, `users.ai_enabled`, new values in `report_ai_status` and
`audit_kind`; one migration ([data-model.md](./data-model.md)).
**Testing**: Jest unit, contract and Testcontainers integration (api); Vitest (web); Playwright.
**Target Platform**: VPS with Docker Compose; computer browsers for the admin area.
**Project Type**: web application in a monorepo (unchanged).
**Performance Goals**: the month's cost and the top costs are visible within 30 s of opening the page
(SC-005).
**Constraints**: no content in any record; limits hold with parallel requests; the AI never stops
because of the budget; no money value without a price.
**Scale/Scope**: 5–30 accounts; at most a few thousand records a month.

No `NEEDS CLARIFICATION` remains.

## Constitution Check

*GATE: passed before research and again after design. Constitution v10.1.0.*

| Principle | Gate | Pre | Post-design evidence |
|---|---|---|---|
| I. Privacy, controlled AI | Every AI feature has a per-user limit; calls recorded without content | ✅ | One gate (R1), limits before the call (R2), record without text |
| II. Code computes | Costs, forecasts and spread by code | ✅ | Sums and pure functions; no AI involved |
| III. Per-user isolation | Admin sees counts and cost only | ✅ | `ai_calls` holds no content; admin routes only; CSV without identity |
| IV. Test-first | New rules tested first | ✅ | Limits, price and cost, forecast, spread, day rules |
| V. Simplicity | No new service, job or library | ✅ | Sums on read; no background job |
| VI. Resilient pipeline | Not touched | ✅ | The worker does not change |
| VII. Configuration | Limits, prices, budget, thresholds configurable | ✅ | [quickstart.md](./quickstart.md) §2 |
| Administration UI | MASTER.md, icon and text, AA | ✅ | [contracts/ui.md](./contracts/ui.md) |
| Workflow: human approval | Production migration and deployment | ✅ | quickstart §1 |

No violation, so there is no Complexity Tracking entry.

## Project Structure

### Documentation (this feature)

```text
specs/013-ai-cost-control/
├── spec.md  plan.md  research.md  data-model.md  quickstart.md
├── contracts/  ai-usage-service.md  admin-api.md  ui.md
├── checklists/requirements.md
└── tasks.md                    # /speckit-tasks
```

### Source Code (files touched or added)

```text
apps/api/
├── prisma/schema.prisma, migrations/20261227100000_ai_usage/
├── src/ai-usage/                       # NEW module
│   ├── ai-usage.service.ts             # the gate
│   ├── price.ts, limits.ts, cost-math.ts   # pure rules
│   ├── ai-cost.service.ts              # sums, forecast, spread, CSV
│   └── admin-ai-cost.controller.ts, admin-ai-limits.controller.ts
├── src/ai/                             # AiProviderError carries usage
├── src/common/config/config.ts         # aiUsage settings
├── src/reports/                        # AI step through the gate; status `limit`
├── src/playlist-imports/dashboard.service.ts   # budget banners
└── src/audit/audit.service.ts          # ai_limit_set

apps/web/src/
├── admin/                              # AiCostPage, banners, users page action, menu
├── features/reports/ReportItem.tsx     # no AI note for `limit`
└── features/signup/SignupPage.tsx      # data note

packages/contracts/openapi.yaml
```

**Structure Decision**: one new api module; the rest are small changes to existing files.

## Delivery Order (input for /speckit-tasks)

1. **Gate (unblocks spec 011)**: settings, migration, price and cost, `AiUsageService`, usage on
   provider errors, report comments through the gate with their limit, AI access of accounts with its
   admin switch, the app limit with its banner, data note. Covers US1.
2. **Page "Chi phí AI"** (US2): totals, days, features.
3. **Budget banners** (US3).
4. **Accounts, spread, CSV** (US4).
5. **Own limits** (US5).

Step 1 is released and merged into `main` before spec 011 builds its review runner.

## Effects on existing behaviour

- A learner gets AI comments for at most 3 reports a day; more reports have none.
- A new account gets no AI until an administrator turns it on. Existing accounts do not change.
- When the app's daily limit is used up, nobody gets AI until the next day.
- Report AI retries count toward 20 calls a day.
- The sign-up data note and its version change.
- The admin menu and overview have new items.

## Risks

| Risk | Impact | Mitigation |
|---|---|---|
| A later feature calls the AI without the gate | Cost not limited or counted | Test that only the gate calls the provider |
| Failed calls report no tokens | Cost shown lower than the invoice | Usage on errors; count shown on the page; monthly comparison (SC-004) |
| Price missing or wrong | No or wrong money value | No guess; the page says what is missing |
| Model name in the answer differs | Price not found | Look up the configured name first |
| Writing and this feature change the same files | Conflicts | Gate first, merge to `main`, then writing |
| Several accounts of one person | More uses | New accounts start without AI; app limit of calls |
| The administrator forgets to turn an account on | That learner has no AI | The users list shows it |

## To confirm (owner)

See [research.md](./research.md), "Confirm".

## Complexity Tracking

None.
