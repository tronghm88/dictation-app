# Design: Unlimited worker daily cap during development

## Code Context

`trace_path(inbound, depth 2)`: `loadConfig` ← `bootstrap`, `ConfigModule.useFactory` ← `main`.
`Runner.run_cycle` has no static caller: it is passed as a callback to `Server` in `cli.serve`.
The field `config.worker.dailyJobCap` is read, not called, so its readers come from grep (UNVERIFIED by graph):

| Symbol | depth-1 (will break: update) | depth-2 (should test) | Pattern to follow |
|---|---|---|---|
| `AppConfig.worker.dailyJobCap` (`number` → `number \| null`) | `JobsService.claimNext` (claim upsert + `DailyCapReached`), `VideosService` progress `capReached`, `AdminJobsService.queue` (`today.cap`), the start-up check in `loadConfig` | `GET /api/ingest/jobs/next` (ingest integration), `GET /api/videos` progress, `GET /api/admin/jobs` | `int()` helper in `config.ts`; nullable OpenAPI fields |
| `WorkerConfig.dailyVideoLimit` (`int` → `int \| None`) | `Runner.run_cycle`, `Runner._run`, `cli.serve.status_extra`, `cli.status` | `worker serve`, `worker run-once`, `worker status` | `Field(default=…, ge=0)` |
| `AdminJobQueue.today.cap` (web) | `JobsPage` header | `JobsPage.test.tsx` | — |

**Predicted files**:
- `apps/api/src/common/config/config.ts`, `apps/api/src/jobs/jobs.service.ts`, `apps/api/src/videos/videos.service.ts`, `apps/api/src/admin/admin-jobs.service.ts`
- `apps/api/test/unit/config.spec.ts`, `apps/api/test/integration/admin-jobs.spec.ts`, `apps/api/test/integration/<claim cap test>`
- `packages/contracts/openapi.yaml`, `packages/contracts/src/generated/public-api.ts`
- `apps/web/src/admin/jobsApi.ts`, `apps/web/src/admin/JobsPage.tsx`, `apps/web/src/admin/JobsPage.test.tsx`
- `apps/worker/src/worker/config.py`, `apps/worker/src/worker/runner.py`, `apps/worker/src/worker/cli.py`, `apps/worker/tests/test_run_once.py` (and a status test)
- `apps/api/README.md`, `apps/worker/README.md`
- `specs/004-master-library/spec.md`, `specs/006-worker-continuous-import/spec.md`, this workspace

**Risk**: MEDIUM — the cap protects the YouTube IP and the machine. With no cap, a large backlog can run all day. The default (variable not set) stays 50, so production only changes if the operator sets the empty value on purpose. The playlist budget and the worker's random delay and YouTube cool-down still apply.

## Decisions

- **Empty vs not set.** Empty (`WORKER_DAILY_JOB_CAP=`) = no cap; not set = 50. A not-set default of "no cap" would silently lift the limit in production. Rejected: a magic number such as `0` (today `0` is a start-up error and some docs use it as "invalid").
- **Worker limit too.** The worker has its own machine limit (`dailyVideoLimit`, default 50); "the lower applies". Lifting only the api cap would still stop the worker at 50, so `null` = no limit there too (JSON has no "empty").
- **Claims still counted** in `worker_day_counts`, so the admin page still shows today's number.
