# Data model: AI cost control

One migration, `20261227100000_ai_usage`. IDs are UUID v7. No table here holds any text, score,
comment, question or lesson (FR-013).

## New enums

| Enum | Values |
|---|---|
| `ai_feature` | `writing_review`, `report_comments` |
| `ai_call_origin` | `user`, `operator` |
| `ai_call_result` | `pending`, `ok`, `failed` |
| `ai_limit_key` | `writing_review`, `report_comments`, `all_calls` |

Added values: `report_ai_status.limit`; `audit_kind.ai_limit_set`, `ai_access_set`.

## `users` (changed)

`ai_enabled` boolean, not null. The migration creates it `true` for existing rows, then sets the
default `false` (FR-035).

## `ai_calls` (one row per request to an online AI)

| Column | Notes |
|---|---|
| `id` | |
| `user_id?` | FK `users`, **set null**; null for operator calls and removed accounts |
| `origin` | `operator` = no user caused it (FR-015) |
| `feature` | |
| `use_id` | the report id or writing review id; no FK |
| `provider`, `requested_model`, `model?` | `model` = name the provider reports |
| `tokens_in?`, `tokens_out?` | null when the provider told none |
| `price_in?`, `price_out?` | US$ per million tokens at the time of the call |
| `cost_usd?` | `numeric(12,6)`; null without a price or without tokens; never changed later |
| `result` | `pending` → `ok` or `failed` |
| `day` | date in the configured time zone |
| `created_at`, `finished_at?` | |

Indexes: `(user_id, day)`, `(day, feature)`, `(use_id)`.

A `pending` row older than 1 hour is read as `failed` without tokens.

## `ai_user_limits` (own limits of one account, FR-009)

`user_id` (FK, cascade), `key`, `value` (CHECK 0 to 1000), `updated_at`,
`updated_by_admin_id` (no FK). Primary key `(user_id, key)`. No row = the default.

## `ai_limit_days` (days on which a limit was reached, FR-026)

`user_id` (FK, cascade), `day`, `key`. Primary key `(user_id, day, key)`. Written when the last use
or call of a day is taken, or a request is refused.

## Computed when read

- **Month, day and feature totals**: sums over `ai_calls` by `day`.
- **Uses**: distinct `use_id` with an `ok` call.
- **Spread**: median, start of the top 10% and highest cost among accounts with a call in the month.
- **Expected cost**: from day 7, cost of the full days so far ÷ their number × days of the month.
- **Highest possible cost**: for every active learner and moderator account, the limit of each
  feature × the average cost of one use of the last 30 days, × 30. A feature without a priced use in
  that time is named as not enough data.
