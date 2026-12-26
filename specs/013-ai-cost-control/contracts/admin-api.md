# Contract: administrator API

All routes under `/api/admin`, admin session only (a moderator or learner is refused). No response
holds a learner's text, score, comment or lesson, or a link to one. Money is US dollars; `null`
means "not known", never zero.

## `GET /admin/ai-cost?month=2027-01`

```jsonc
{
  "month": "2027-01",
  "total": { "costUsd": 4.2, "complete": false, "callsWithoutPrice": 3, "failedWithoutTokens": 1 },
  "budget": { "budgetUsd": 20, "usedPercent": 21, "level": null },   // null | warn | over
  "expectedUsd": 6.8,                                                  // null before day 7
  "maxMonth": { "usd": 37, "missing": [] },                            // features without enough data
  "days": [{ "date": "2027-01-01", "costUsd": 0.1 }],
  "features": [{ "feature": "writing_review", "uses": 310, "tokensIn": 620000, "tokensOut": 250000,
                 "costUsd": 3.9, "avgCostPerUseUsd": 0.013, "failedCalls": 5,
                 "offReason": null }]                                  // null | switched_off | no_limit
}
```

The sum of `features[].costUsd` and the sum of the accounts (with `noAccount`) equal
`total.costUsd` (SC-003).

## `GET /admin/ai-cost/accounts?month=&sort=cost&page=`

```jsonc
{
  "items": [{ "userId": "…", "name": "…", "email": "…", "removed": false,
              "uses": { "writing_review": 42, "report_comments": 11 },
              "costUsd": 0.71, "limitDays": 6 }],
  "spread": { "users": 24, "medianUsd": 0.12, "top10FromUsd": 0.45, "maxUsd": 0.71 },
  "noAccount": { "uses": 0, "costUsd": 0 },
  "page": 1, "total": 24
}
```

A removed account has `userId: null`, `removed: true` and no name or email; all removed accounts are
one row.

## `GET /admin/ai-cost/accounts.csv?month=`

Columns `number,writing_reviews,report_comments,cost_usd,limit_days`. The numbers are a new random
order for each file. No name, email or id.

## Limits of one account (FR-009)

| Route | Body | Result |
|---|---|---|
| `GET /admin/users/{id}/ai-limits` | | `{ limits: [{ key, default, own, usedToday }], writingAboveCalls }` |
| `PUT /admin/users/{id}/ai-limits/{key}` | `{ value: 0–1000 }` | the same; `422 invalid_limit` for empty, negative or not a whole number |
| `DELETE /admin/users/{id}/ai-limits/{key}` | | back to the default |

Unknown account or the library account → `404`. Each change writes an `ai_limit_set` audit row.

## AI access of an account (FR-035)

`PUT /admin/users/{id}/ai-access` `{ enabled }` → the user item, which gains `aiEnabled`. Unknown or
library account → `404`. Writes an `ai_access_set` audit row. The users list carries `aiEnabled`.

## `GET /admin/dashboard/warnings` (changed)

New items:

```jsonc
{ "kind": "ai_budget", "level": "warn" | "over", "spentUsd": 16.2, "budgetUsd": 20 }
{ "kind": "ai_budget_forecast", "expectedUsd": 24.5, "budgetUsd": 20 }
{ "kind": "ai_price_missing", "models": ["…"] }
{ "kind": "ai_app_limit", "limit": 300, "until": "…" }   // today's calls reached the app limit
```
