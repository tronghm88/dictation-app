# Spec Delta: worker-daily-cap

## MODIFIED Requirements

### Requirement: Daily worker cap can be switched off
The worker MUST start at most the configured number of jobs per day (default 50) across all
learners and the library, and MUST take waiting jobs oldest first. When the cap is reached,
waiting jobs MUST stay queued and start after the next day begins. When the operator sets
`WORKER_DAILY_JOB_CAP` with an empty value, there SHALL be no daily cap: every waiting job MAY be
claimed, claims are still counted per day, and the playlist daily budget still applies. When the
variable is not set, the cap SHALL be 50. On a worker machine, `"dailyVideoLimit": null` SHALL
mean no machine limit; a missing key SHALL mean 50.

Replaces: "The worker MUST start at most the configured number of jobs per day (default 50) across all learners and the library, and MUST take waiting jobs oldest first. When the cap is reached, waiting jobs MUST stay queued and start after the next day begins." (specs/004-master-library/spec.md, FR-027)

#### Scenario: Empty value means no cap
- **WHEN** `WORKER_DAILY_JOB_CAP=` (empty) and 60 claims were already counted today
- **THEN** the next claim returns the oldest queued job, and today's count becomes 61

#### Scenario: Unset keeps the default
- **WHEN** `WORKER_DAILY_JOB_CAP` is not set
- **THEN** the cap is 50, and a 0 or negative value still stops the api at start-up

#### Scenario: Playlist budget still applies with no cap
- **WHEN** there is no cap and `PLAYLIST_DAILY_BUDGET=60`
- **THEN** the api starts (no "at most WORKER_DAILY_JOB_CAP" error)

#### Scenario: Admin queue page with no cap
- **WHEN** there is no cap and 18 jobs were claimed today
- **THEN** `GET /api/admin/jobs` returns `today: {claimed: 18, cap: null}` and the page header reads "Hôm nay: 18 job (không giới hạn)"

#### Scenario: Lesson progress with no cap
- **WHEN** there is no cap and today's count is above 50
- **THEN** a waiting lesson's progress has `capReached: false`

#### Scenario: Worker with no machine limit
- **WHEN** the worker's `config.json` has `"dailyVideoLimit": null` and it already took 50 jobs today
- **THEN** it claims the next job, and `worker status` prints "Today: 50 jobs, no limit"
