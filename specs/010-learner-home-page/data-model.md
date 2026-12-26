# Data model: Learner home page

Delta on the existing model. **One new table and one new column; no data backfill.**

`segment_attempts.progress_at` (timestamptz, null): set when progress is saved on an open attempt.
Without it, replaying or checking a sentence that is not finished would not count as work on the
lesson. Older rows stay null and use `started_at`/`ended_at`.

## New table `home_daily_totals`

| Column | Type | Rules |
|---|---|---|
| `date` | date, primary key | Day in `QUOTA_TIME_ZONE` |
| `visits` | integer, not null, default 0 | ≥ 0 |
| `led_to_exercise` | integer, not null, default 0 | ≥ 0 |

No `user_id`: it is a counter table (constitution III). Written by one upsert that adds 1.

## Changed use of existing data

- `daily_activity`: **study day** = `qualified OR active_seconds >= minActiveMinutes*60 OR
  lessons_completed >= minLessons`. Writing is unchanged apart from the threshold value.
- `users.settings.dailyGoalMinutes`: optional integer, one of the configured choices.

## Derived values (not stored)

| Value | Rule |
|---|---|
| Day count | Number of study-day rows of the learner |
| Missed days | `today - last study day - 1`, at least 0; 0 when there is no study day |
| Fire | [research.md](research.md) R3; 0 when there is no study day |
| New learner | The learner has no `daily_activity` row |
| Dictation state | `not_started`, `started` or `done` in the current pass |
| Quiz state | `none`, `not_started`, `open` or `submitted` |

A study date after "today" (the learner moved to an earlier time zone) counts in the day count and
is treated as today by the fire.

## Lesson facts and suggestion rules

Per lesson that is readable and `ready`: `lastDictationAt`, `lastQuizAt`, dictation state with
`done/total`, quiz state with `answered/total`.

1. Candidates are lessons worked on (either time is set), newest first.
2. An exercise is **unfinished** when: dictation is not `done`; quiz is `not_started` or `open`.
3. Without dictation (phone), only the quiz counts.
4. **Exercise of a lesson**: the started one (`started` / `open`); if both, the one used last; if
   none, quiz then dictation.
5. **Main** = first candidate with an unfinished exercise. **More** = the next one (not on a
   phone).
6. **Waiting on the computer** (phone only) = first candidate whose dictation is `started`, else
   first whose dictation is not `done`.
7. **Preparing** = no main task, and the learner's own lessons that are not failed exist and all are
   `queued` or `processing`.

## Configuration (`ServerDefaults.streak`)

| Field | Default | Environment variable |
|---|---|---|
| `minActiveMinutes` | 10 (was 30) | `STREAK_MIN_ACTIVE_MINUTES` |
| `minLessons` | 1 | — |
| `fireRisePercent` | 10 | `FIRE_RISE_PERCENT` |
| `fireFadeDays` | 7 | `FIRE_FADE_DAYS` |
| `fireFadePower` | 2 | `FIRE_FADE_POWER` |
| `goalMinutes` | 15, 30, 45 | `DAILY_GOAL_MINUTES` |
| `defaultGoalMinutes` | 30 (must be one of the choices) | `DAILY_GOAL_DEFAULT_MINUTES` |
| `welcomeAfterMissedDays` | 3 | — |

Invalid values stop the api at start-up, like the other settings.
