# Quickstart: check AI cost control

## 1. Setup

```bash
npm install
npm run build -w @dictation/contracts
npm run prisma:deploy -w @dictation/api   # never accept a `migrate dev` reset
```

Production migration and deployment need human approval.

## 2. Settings

| Setting | Default | Meaning |
|---|---|---|
| `AI_CALLS_PER_DAY` | 20 | all features together, per account; empty = all AI off |
| `WRITING_REVIEWS_PER_DAY` | 4 | empty = writing review off |
| `AI_REPORT_COMMENTS_PER_DAY` | 3 | empty = report comments off |
| `AI_APP_CALLS_PER_DAY` | 300 | all accounts together; empty = all AI off |
| `AI_MODEL_PRICES` | unset | `model=in/out` in US$ per million tokens, comma separated |
| `AI_MONTHLY_BUDGET_USD` | unset | unset = no warnings |
| `AI_BUDGET_WARN_PERCENT` | 80 | |
| `AI_FORECAST_FROM_DAY` | 7 | |
| `AI_MAX_COST_WINDOW_DAYS` | 30 | |

## 3. Automated checks

```bash
npm test -w @dictation/api && npm run test:integration -w @dictation/api
npm test -w @dictation/web
npm run lint && npm run typecheck
```

## 4. Manual scenarios

| # | Do | Expect |
|---|---|---|
| 1 | Finish 4 library lessons in one day with AI reports on | The 4th report has no AI comments and no error |
| 2 | Give a wrong AI key and make reports | At most 20 calls for the account that day; each in the record as failed |
| 3 | Start with `AI_REPORT_COMMENTS_PER_DAY=` | A warning in the log; the page says why; the rest works |
| 4 | Open the page with and without a price | Tokens always; money only with a price; a note when incomplete |
| 5 | Change a price, open last month | Same cost as before |
| 6 | Set a budget under the month's cost | Banner on the overview and the page; AI still runs |
| 7 | Set one account's limit to 0, then reset | No AI for that account at once; audit rows |
| 8 | Download the CSV twice | No name or email; different numbers |
| 9 | Sign in as a moderator, open `/admin/ai-cost` | Refused |
| 10 | Compare total, features and accounts of a month | The same sum |
| 11 | Make a new account with Google and one with a password, approve it | Neither gets AI until "Bật AI"; old accounts still do |
| 12 | Set `AI_APP_CALLS_PER_DAY=2` and use AI three times | The third sends nothing; banner on the overview; no use lost |
| 13 | Switch to a model without a price | Banner on the overview names the model; AI still runs |
