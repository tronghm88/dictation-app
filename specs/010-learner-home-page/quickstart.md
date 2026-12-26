# Quickstart: Learner home page

## Before you start

1. Spec 008 is merged into `main`, and `main` into `010-learner-home-page`.
2. Apply migrations with `npx prisma migrate deploy` in `apps/api`. **Never accept a database
   reset** from `prisma migrate dev`: it deletes your lessons.
3. In a worktree, run e2e tests on their own port:
   `npx vite --port 5199 --strictPort`, then `E2E_BASE_URL=http://localhost:5199 npx playwright test`.

## Automated checks

```bash
npm run build && npm run typecheck && npm run lint && npm run test
```

## Manual checks

| # | Do | Expect |
|---|---|---|
| 1 | Stop a dictation at sentence 12, open `/`, press "Tiếp tục" | Sentence 12 of that lesson |
| 2 | Study 9 minutes, then 1 more | The day counts only after minute 10; day count +1 once |
| 3 | Finish a short lesson in under 10 minutes | The day counts |
| 4 | Change the goal from 30 to 15 | Only the bar changes |
| 5 | Open `/` with a phone-size window and touch emulation | No dictation or shadowing task; no weekly numbers |
| 6 | Sign in as a new account without library access | Fire not lit; "Luyện tập" shows no library |
| 7 | Finish everything, open `/` | One button to "Luyện tập" |
| 8 | Open `/streak` | "Ngày học", same count and fire, calendar, no current/longest |

The fire table (FR-019) and the Tuesday comparison are checked by unit and integration tests with a
fixed clock.

## Measurement (read-only; run with `psql`)

Set `:from` and `:to` to local dates. For SC-006, `:to` must be at least 8 days ago. The values 600
and 1 are the study-day rule.

```sql
-- SC-005: study days per active learner per week
SELECT date_trunc('week', date)::date AS week,
       round(count(*) FILTER (WHERE qualified OR active_seconds >= 600 OR lessons_completed >= 1)::numeric
             / count(DISTINCT user_id), 2) AS study_days_per_active_learner
FROM daily_activity WHERE date BETWEEN :'from' AND :'to' GROUP BY 1 ORDER BY 1;

-- SC-006: share of missed days followed by a study day within 7 days
WITH s AS (SELECT user_id, date FROM daily_activity
           WHERE qualified OR active_seconds >= 600 OR lessons_completed >= 1),
missed AS (SELECT user_id, date + 1 AS day FROM s x
           WHERE NOT EXISTS (SELECT 1 FROM s y WHERE y.user_id = x.user_id AND y.date = x.date + 1)
             AND date + 1 BETWEEN :'from' AND :'to')
SELECT round(avg((EXISTS (SELECT 1 FROM s y WHERE y.user_id = m.user_id
                          AND y.date > m.day AND y.date <= m.day + 7))::int), 3) AS came_back
FROM missed m;

-- SC-007: share of home page visits that led to an exercise
SELECT round(sum(led_to_exercise)::numeric / nullif(sum(visits), 0), 3)
FROM home_daily_totals WHERE date BETWEEN :'from' AND :'to';
```
