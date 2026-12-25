# Design: Worker has no daily limit by default

## Code Context

`WorkerConfig.dailyVideoLimit` is a field, not a call: its readers (grep, UNVERIFIED by graph) are
`Runner.run_cycle`, `Runner._run`, `cli.serve.status_extra` and `cli.status`. All four already
handle `None` since fast 20261225-121500, so only the default changes.

| Symbol | depth-1 (will break: update) | depth-2 (should test) | Pattern to follow |
|---|---|---|---|
| `WorkerConfig.dailyVideoLimit` default `50` → `None` | `test_daily_video_limit_default_is_50` (asserts the old default) | `run_cycle`, `run_once`, `worker status` | the `None` handling from fast 20261225-121500 |

**Predicted files**: `apps/worker/src/worker/config.py`, `apps/worker/tests/test_run_once.py`,
`apps/worker/README.md`, `specs/004-master-library/spec.md`, this workspace.

**Risk**: LOW-MEDIUM — the worker machine loses its default safety limit. The api cap (default
50 when not set) still limits all workers, and the random delay and YouTube cool-down remain.
