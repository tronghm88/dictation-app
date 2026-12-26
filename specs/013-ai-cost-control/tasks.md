# Tasks: AI cost control

**Input**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md),
[data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: included (Constitution IV: tests first for new rules). A test task comes before its code
and MUST fail first.

**Spec 011 (writing) waits for Phases 1 to 3** (the gate). Merge them into `main` before the rest.

## Rules for every task

- Work on branch `013-ai-cost-control`. Paths are from the repository root.
- Read the file you change first and follow its style. Make the smallest change.
- No record, log or error holds a prompt, an answer, a key or any learner content.
- Money is US dollars. An unknown amount is `null`, never 0.
- Time comes from the injected `CLOCK`; days and months use `config.quota.timeZone` through
  `apps/api/src/common/time/quota-day.ts`.
- Never read or edit `.env*` files (a permission rule blocks it).
- API tests: `npm test -w @dictation/api` (unit, contract), `npm run test:integration -w
  @dictation/api` (needs Docker). Web: `npm test -w @dictation/web`.
- UI text is Vietnamese; code, comments and docs are English. Admin screens follow
  `design-system/dictation-admin/MASTER.md`.

## Format: `[ID] [P?] [Story?] Description`

`[P]` = can run at the same time as the other `[P]` tasks next to it (different files).


---

## Phase 1: Setup

- [ ] T001 On branch `013-ai-cost-control` merge `main`, run `npm install`, `npm run build -w @dictation/contracts -w @dictation/grading -w @dictation/timeline`, then API unit, contract and integration tests, web tests and e2e tests. Write the counts and any failure that exists before this feature to `specs/013-ai-cost-control/baseline.md`. In a git worktree, start the web server on its own port for e2e (`npx vite --port 5199 --strictPort` in `apps/web`, then `E2E_BASE_URL=http://localhost:5199`).

---

## Phase 2: Foundational (blocks every story)

Settings, database, price rules and what the adapters report.

- [ ] T002 [P] Add failing tests to `apps/api/test/unit/config.spec.ts` for `config.aiUsage`: defaults `limits.all_calls=20`, `limits.writing_review=4`, `limits.report_comments=3` (`AI_CALLS_PER_DAY`, `WRITING_REVIEWS_PER_DAY`, `AI_REPORT_COMMENTS_PER_DAY`); a variable that is set and empty gives `null`; 0 is a valid limit; negative or not a whole number is reported; `AI_MODEL_PRICES="a=1.25/10,b:x=0.5/2"` parses to prices per million tokens, and a bad entry is reported; `AI_MONTHLY_BUDGET_USD` unset = `null`; `AI_BUDGET_WARN_PERCENT=80`, `AI_FORECAST_FROM_DAY=7`, `AI_MAX_COST_WINDOW_DAYS=30`.
- [ ] T003 Implement `config.aiUsage` in `apps/api/src/common/config/config.ts` as the task above says (an empty value differs from an unset one, as `WORKER_DAILY_JOB_CAP` does).
- [ ] T004 In `apps/api/prisma/schema.prisma` add the enums `AiFeature`, `AiCallOrigin`, `AiCallResult`, `AiLimitKey`, the models `AiCall`, `AiUserLimit`, `AiLimitDay` and their relations on `User` exactly as in `specs/013-ai-cost-control/data-model.md` (`AiCall.user` is `onDelete: SetNull`), `ReportAiStatus.limit` and `AuditKind.ai_limit_set`.
- [ ] T005 Write `apps/api/prisma/migrations/20261227100000_ai_usage/migration.sql` with the CHECK `value BETWEEN 0 AND 1000` on `ai_user_limits`; run `npm run prisma:generate -w @dictation/api`. Apply locally only with `npm run prisma:deploy -w @dictation/api`; never accept a `migrate dev` reset.
- [ ] T006 Add `apps/api/test/integration/ai-usage-migration.spec.ts` (pattern: `stats-reports-streak-migration.spec.ts`): applies on a database with reports; deleting a user keeps their `ai_calls` with `user_id` NULL and `origin` `user`, and removes their limits and limit days.
- [ ] T007 [P] Write failing tests `apps/api/test/unit/ai-price.spec.ts`: cost = (tokens in × price in + tokens out × price out) / 1,000,000, rounded to 6 decimals; price found by the configured model first, then the reported model; `null` without a price or without both token counts.
- [ ] T008 Implement `apps/api/src/ai-usage/price.ts` (`priceOf(prices, requestedModel, reportedModel)`, `costUsd(price, tokensIn, tokensOut)`).
- [ ] T009 [P] Add failing cases to `apps/api/test/unit/ai-adapters.spec.ts` for the three adapters: `provider.model` is the configured model; `AiProviderError.usage` holds `{model, inputTokens, outputTokens}` when the provider answered but the answer was refused, cut off or not JSON; no usage for HTTP and connection errors; the message still holds no provider text.
- [ ] T010 Add `readonly model: string` to `AiStructuredProvider` in `apps/api/src/ai/provider.ts` and `usage?` to `AiProviderError` in `adapter-support.ts` (`parseAnswer` accepts it); set both in `openai.adapter.ts`, `anthropic.adapter.ts` and `gemini.adapter.ts`; add `model` to the fake providers in `apps/api/test/unit/report-fakes.ts` and in every test that builds one (search `generateJson`).

---

## Phase 3: User Story 1 — No user can raise the cost without end (P1) — the gate

**Goal**: every online AI call is limited and recorded; reports get AI comments for at most 3 a day.

**Independent test**: with an AI that always fails, count at most 20 calls a day for one account; the 4th report of a day has no AI comments and no error. **Spec 011 waits for this phase.**

- [ ] T011 [US1] Write failing tests `apps/api/test/integration/ai-usage.spec.ts` for `AiUsageService` (contracts/ai-usage-service.md) with a fake provider: a `pending` row exists before the provider is called; `ok` with tokens, price and cost after success; `failed` with the usage of `AiProviderError` after a provider error or when `accept` throws, and the error is rethrown; the 21st call of a day → `AiLimitError { key: "all_calls", resetsAt }`, nothing sent, failed calls counted; `report_comments`: a 4th distinct `useId` is refused, a retry of a counted one is not; 2 parallel calls with 1 left → one call; a limit of 0 refuses; a `null` limit → `AiOffError`; `userId: null` has no limit and `origin` `operator`; when the insert fails the provider is not called; own limit in `ai_user_limits` wins; `ai_limit_days` is written when the last call or use is taken or refused; no text of the request or answer is in any row or log line.
- [ ] T012 [P] [US1] Implement `apps/api/src/ai-usage/limits.ts`: `limitFor(userId, key)` (own row, else `config.aiUsage.limits[key]`), the counts of today (calls of the account and day; distinct `use_id` of `report_comments`) and `noteLimitReached`.
- [ ] T013 [US1] Implement `apps/api/src/ai-usage/ai-usage.service.ts` with `limitFor`, `callsLeft`, `noteLimitReached` and `call` in the 7 steps of `contracts/ai-usage-service.md`; the check and the insert run in one transaction under `pg_advisory_xact_lock(hashtext('ai:' || userId))`, the provider call outside it; `requested_model` is `provider.model`; errors `AiLimitError`, `AiOffError` in `ai-usage.errors.ts`. Create `ai-usage.module.ts` exporting the service and add it to `apps/api/src/app.module.ts`. At start-up log one warning for each feature that is off because its limit is `null`, naming the variable.
- [ ] T014 [P] [US1] Add `apps/api/test/unit/ai-usage-only-gate.spec.ts`: no file under `apps/api/src` except `src/ai/**` and `src/ai-usage/**` calls `.generateJson(`.
- [ ] T015 [US1] Add failing cases to `apps/api/test/integration/ai-step.spec.ts`: each AI try is one row with `feature=report_comments` and `use_id` = report id; the 4th report of the day ends with `aiStatus=limit`, no AI call, rule insights kept, no `aiError`; a report refused by the call limit ends the same way and is not tried again on a later day; with the feature off it is `disabled`.
- [ ] T016 [US1] In `apps/api/src/reports/ai-step.service.ts` call the provider only through `AiUsageService.call({ userId: report.userId, feature: "report_comments", useId: report.id }, …, accept = validateAiAnswer)`; `AiLimitError` → `ai_status=limit`, `ai_next_attempt_at=NULL`; `AiOffError` → `disabled`. Import `AiUsageModule` in `ai-step.module.ts`; update `apps/api/test/integration/restart.spec.ts` and other callers that build `AiStepService`.
- [ ] T017 [US1] Add `limit` to the `aiStatus` enum in `packages/contracts/openapi.yaml`, run `npm run build -w @dictation/contracts`, and in `apps/web/src/features/reports/ReportItem.tsx` show no AI note (no empty paragraph) for `limit`, with a test in `apps/web/src/features/reports/`.
- [ ] T018 [P] [US1] Add to `DATA_NOTE` in `apps/web/src/features/signup/SignupPage.tsx`: "Ứng dụng đếm số lần mỗi người dùng AI; quản trị viên xem được các con số này, không xem được nội dung qua đó." Set the default `SIGNUP_DATA_NOTE_VERSION` to `2026-12-3` in `apps/api/src/common/config/config.ts`, update `apps/api/test/unit/config.spec.ts` and any test with the old text (FR-017). Show the owner the sentence.
- [ ] T019 [US1] Run all API and web tests, lint and typecheck; then ask the owner to merge Phases 1 to 3 into `main` and tell the writing agent that `AiUsageService` is ready (`specs/011-writing-exercise/contracts/ai-usage.md`).

---

## Phase 4: User Story 2 — See what the AI costs (P1)

**Goal**: the page "Chi phí AI" shows a month in total, by day and by feature.

**Independent test**: a known set of calls and prices matches a calculation by hand. **Needs Phase 3.**

- [ ] T020 [P] [US2] Write failing tests `apps/api/test/unit/ai-cost-math.spec.ts`: sums by day and feature; uses = distinct `use_id` with an `ok` call; average = all cost of the feature ÷ uses; `complete=false` and `callsWithoutPrice` when a finished call with tokens has no cost; `failedWithoutTokens`; a `pending` row older than 1 hour counts as failed without tokens; expected cost only for the current month from day 7: cost of days 1…today−1 ÷ (today−1) × days of the month.
- [ ] T021 [US2] Implement `apps/api/src/ai-usage/cost-math.ts` (pure functions for the task above).
- [ ] T022 [US2] Write failing tests `apps/api/test/integration/ai-cost.spec.ts` for `GET /admin/ai-cost?month=` (contracts/admin-api.md): shape; features and days add up to the total; another month keeps its stored cost after a price change; `offReason` `switched_off` or `no_limit`; highest possible cost = for every active learner and moderator account the sum of (limit of each feature × average cost of a use in the last 30 days) × 30, a feature with no priced use listed in `missing`; learner and moderator sessions are refused.
- [ ] T023 [US2] Implement `apps/api/src/ai-usage/ai-cost.service.ts` (`month(month)`) and `admin-ai-cost.controller.ts` (`AdminSessionGuard`); put the controller in a new `ai-cost-admin.module.ts` that imports `AdminModule`, `AuditModule`, `AiUsageModule`; add it to `app.module.ts`. Add the route and schemas to `packages/contracts/openapi.yaml`, run the contracts build, add a contract test `apps/api/test/contract/ai-cost.contract.spec.ts`.
- [ ] T024 [US2] Write failing tests `apps/web/src/admin/AiCostPage.test.tsx` (contracts/ui.md): month choice; unknown money shows "—" with the reason, never $0.00; estimate note with failed calls without tokens; missing price note; feature and day tables; loading, error and empty states.
- [ ] T025 [US2] Implement `apps/web/src/admin/AiCostPage.tsx`, `AiCostPage.module.css` and `aiCostApi.ts`; export it from `admin/index.ts`, add the route `ai-cost` in `apps/web/src/app/routes.tsx` and the menu item "Chi phí AI" after "Người dùng" in `AdminLayout.tsx` (+ `AdminLayout.test.tsx`; add an icon in `admin/ui/Icon.tsx` if none fits).

---

## Phase 5: User Story 3 — Be warned about the budget (P2)

**Goal**: banners at 80% and 100% and for an expected cost over the budget; the AI keeps running.

**Independent test**: a small budget, pass 80% and 100%. **Needs US2.**

- [ ] T026 [US3] Add failing tests to `ai-cost-math.spec.ts` and `apps/api/test/integration/dashboard-warnings.spec.ts`: no budget → nothing; ≥80% `warn`, ≥100% `over`, only the strongest; `ai_budget_forecast` when the expected cost is over the budget and the level is not `over`; a call still works over the budget; `budget` of the page.
- [ ] T027 [US3] Add `budgetWarnings()` to `ai-cost.service.ts`; include them in `apps/api/src/playlist-imports/dashboard.service.ts` (import `AiUsageModule` in `playlist-imports.module.ts` and export `AiCostService` from it); add the two kinds to `DashboardWarning` in `openapi.yaml` and run the contracts build.
- [ ] T028 [US3] Show the two banners in `apps/web/src/admin/DashboardPage.tsx` (`WarningBanner`, `warningKey`) and on `AiCostPage.tsx`, with the texts of `contracts/ui.md`, icon and text, and tests in `DashboardPage.test.tsx` and `AiCostPage.test.tsx`.

---

## Phase 6: User Story 4 — Use and cost for each account (P2)

**Goal**: per-account numbers, spread and a file without identity.

**Independent test**: 20 accounts with prepared use. **Needs US2.**

- [ ] T029 [US4] Add failing tests: `ai-cost-math.spec.ts` (median is the middle value, or the mean of the two middle ones; top-10% start is the lowest cost among the ⌈10%⌉ most expensive accounts; only accounts with a call) and `ai-cost.spec.ts` for the accounts route and CSV: sort by cost, pages of 50, all removed accounts in one row, operator calls in `noAccount`, the accounts add up to the month total, `limitDays` distinct days, no text or lesson field; CSV columns `number,writing_reviews,report_comments,cost_usd,limit_days`, no name, email or id, a new order each time.
- [ ] T030 [US4] Add `accounts(month, sort, page)`, the spread and `accountsCsv(month)` (shuffle with `crypto.randomInt`) to `ai-cost.service.ts`, the two routes to `admin-ai-cost.controller.ts` and `openapi.yaml`; run the contracts build.
- [ ] T031 [US4] Add the spread line, the table "Theo người dùng" with sorting and pages, and "Tải CSV" to `AiCostPage.tsx` and `aiCostApi.ts`, with tests.

---

## Phase 7: User Story 5 — Change the limits (P3)

**Goal**: an administrator sets the limits of one account.

**Independent test**: one account at 0, one at 10, then reset. **Needs Phase 3.**

- [ ] T032 [US5] Write failing tests `apps/api/test/integration/admin-ai-limits.spec.ts` for the three routes of `contracts/admin-api.md`: default and own value and today's use per key; 0 allowed; empty, negative, fraction, over 1000 → `422 invalid_limit`; applies to the next call at once; `writingAboveCalls`; unknown or library account `404`; audit row `ai_limit_set` with old and new value.
- [ ] T033 [US5] Implement `apps/api/src/ai-usage/admin-ai-limits.controller.ts` in `ai-cost-admin.module.ts`; add `aiLimitSet` to `auditDetail` in `apps/api/src/audit/audit.service.ts`; add the routes to `openapi.yaml`; run the contracts build.
- [ ] T034 [US5] Add the row action "Giới hạn AI" with its dialog to `apps/web/src/admin/UsersPage.tsx` (new `AiLimitsDialog.tsx`), with the calls in `adminClient.ts` and tests in `UsersPage.test.tsx`.

---

## Phase 8: Polish and release checks

- [ ] T035 [P] Add `apps/web/tests/e2e/admin-ai-cost.spec.ts` (mocked api, pattern `admin-job-queue.spec.ts`): page, banner, limits dialog; then run all e2e tests.
- [ ] T036 [P] Document the settings of `quickstart.md` §2 in `apps/api/README.md`.
- [ ] T037 [P] Owner task: add the names of `quickstart.md` §2 (no values) to `apps/api/.env.example`. Claude prints the lines and does not edit the file.
- [ ] T038 [P] Note in `specs/001-youtube-dictation-system/spec.md` (FR-064, FR-069) that AI comments are limited per user and day (spec 013).
- [ ] T039 Run `npm run lint`, `npm run typecheck` and all tests; compare with `baseline.md`; search the diff and the API log for keys, prompts and learner text.
- [ ] T040 Run a security review (admin routes, per-user counts, CSV, logs) and a code review, fix confirmed findings, then ask a person to review the code; record it in `specs/013-ai-cost-control/review.md`.
- [ ] T041 Run the manual scenarios of `quickstart.md` §4 and record the results in `specs/013-ai-cost-control/manual-run.md`. Production migration and deployment need human approval.

---

## Dependencies and order

```text
Setup → Foundational → US1 (gate) ─┬→ US2 ─┬→ US3
                                   │       └→ US4
                                   └→ US5
                                        all → Polish
          US1 (T019) → spec 011 review tasks (T034, T035)
```

- In a phase, run tasks in ID order, except `[P]` groups.
- Shared files, one story at a time: `openapi.yaml`, `ai-cost.service.ts`, `AiCostPage.tsx`.

## Parallel examples

| Phase | Can run together |
|---|---|
| Foundational | T002, T007, T009 |
| US1 | T012, T014, T018 |
| US2, US3, US4, US5 | one order each |
| Polish | T035, T036, T037, T038 |

## Implementation strategy

1. **First release**: Setup, Foundational, US1. It closes the two cost gaps and unblocks writing.
   Merge it into `main` (T019).
2. **Before the writing review is opened**: US2, so the cost is seen from the first day.
3. **Then**: US3 (warnings), US4 (accounts), US5 (own limits).
