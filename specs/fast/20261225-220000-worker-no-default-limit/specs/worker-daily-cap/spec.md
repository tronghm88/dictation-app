# Spec Delta: worker-daily-cap

## MODIFIED Requirements

### Requirement: Worker machine limit is optional
The api daily cap (`WORKER_DAILY_JOB_CAP`) SHALL be the only daily job limit unless the operator
sets one on the worker machine. On a worker machine, a missing `dailyVideoLimit` or
`"dailyVideoLimit": null` SHALL mean no machine limit; a number SHALL limit the jobs this machine
claims per local day, and `0` SHALL pause it.

Replaces: "On a worker machine, `"dailyVideoLimit": null` means no machine limit (a missing key means 50)." (specs/004-master-library/spec.md, FR-027)

#### Scenario: Missing key means no machine limit
- **WHEN** the worker's `config.json` has no `dailyVideoLimit` and the machine already took 50 jobs today
- **THEN** it claims the next job (only the api cap can stop it)

#### Scenario: A number still limits the machine
- **WHEN** `config.json` has `"dailyVideoLimit": 2`
- **THEN** the machine claims at most 2 jobs that local day
