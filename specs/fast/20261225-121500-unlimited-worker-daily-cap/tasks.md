# Tasks: Unlimited worker daily cap during development

## 1. Red

- [x] 1.1 api config: `WORKER_DAILY_JOB_CAP=''` → `dailyJobCap: null`; not set → 50; `PLAYLIST_DAILY_BUDGET=60` with no cap starts — `apps/api/test/unit/config.spec.ts`
- [x] 1.2 api claim: no cap and 60 claims counted today → next claim returns a job and the count is 61 — integration test
- [x] 1.3 api admin queue: no cap → `today.cap` is `null` — `apps/api/test/integration/admin-jobs.spec.ts`
- [x] 1.4 web: `cap: null` → "Hôm nay: 18 job (không giới hạn)" — `apps/web/src/admin/JobsPage.test.tsx`
- [x] 1.5 worker: `dailyVideoLimit: null` and 50 done today → `run_cycle` claims; `run-once` does not stop; `worker status` prints "Today: 50 jobs, no limit" — `apps/worker/tests/`

## 2. Build

- [x] 2.1 `config.ts` — nullable cap, skip the playlist check when null
- [x] 2.2 `jobs.service.ts` — claim upsert and cap error ignore the cap when null
- [x] 2.3 `videos.service.ts` — `capReached` false when null
- [x] 2.4 `admin-jobs.service.ts` + `openapi.yaml` (cap nullable) + regenerate contracts
- [x] 2.5 web `jobsApi.ts`, `JobsPage.tsx`
- [x] 2.6 worker `config.py`, `runner.py`, `cli.py`
- [x] 2.7 READMEs (api env table, worker config table)

## 3. Verify

- [x] 3.1 Red tests green; api unit + integration, web Vitest, worker pytest green; lint and typecheck clean
- [x] 3.2 e2e: `admin-job-queue.spec.ts` still green (no new e2e: the change is one header text, covered by Vitest)
- [x] 3.3 `detect_changes` ⊆ Predicted files

## 4. Writeback

- [x] 4.1 spec 004 FR-027 changed in place; spec 006 FR-026 and FR-039 updated
- [x] 4.2 Owning `test-cases.md`: spec 004 has no `test-cases.md` — nothing to update
- [x] 4.3 Re-read both specs for statements that still say the cap is always on

## 5. Close

- [x] 5.1 `/speckit-execute-tests` — not run: no tracker story (chat request)
- [x] 5.2 MR draft below; no MR tool for this repo
- [x] 5.3 Propose Resolved

## Evidence

### Red (before production code)

| Test | Failure |
|---|---|
| api `config.spec.ts` "an empty WORKER_DAILY_JOB_CAP means no cap" | `Expected "dailyJobCap": null, Received 50` |
| api `worker-cap.spec.ts` "WORKER_DAILY_JOB_CAP empty → no cap" | `Expected: 200, Received: 204` |
| api `admin-jobs.spec.ts` "with WORKER_DAILY_JOB_CAP empty the cap is null" | `Expected cap: null, Received 50` |
| web `JobsPage.test.tsx` "shows không giới hạn" | `Unable to find an element with the text: Hôm nay: 18 job (không giới hạn)` |
| worker `test_run_once.py` "null means no limit" | `ValidationError: 1 validation error for WorkerConfig` (null not accepted: the missing behaviour) |
| worker `test_status.py` "no machine limit is shown" | `assert 'YouTube: allowed' == 'Today: 7 jobs, no limit'` |

### Green

- api unit + contract: 654 passed; api integration: 81 suites, 928 passed (a first run had 1 failure because the working tree was stashed for a moment during it; the clean rerun is green); api lint and `tsc --noEmit` clean.
- web Vitest: 818 passed; typecheck and lint clean. e2e `admin-job-queue.spec.ts` on its own port: 1 passed.
- worker pytest: 688 passed; `ruff check` and `ruff format --check` clean.
- `detect_changes`: all files inside Predicted files. Not part of this change and left uncommitted: `.specify/feature.json`, `CLAUDE.md`, `specs/008-shadowing-practice/` (spec 008 in progress), `layout.png`.

### MR draft

**Unlimited worker daily cap during development (fast 20261225-121500)**

Requirement (specs/worker-daily-cap/spec.md, changes spec 004 FR-027): `WORKER_DAILY_JOB_CAP` set but empty = no daily cap (claims still counted, playlist budget still applies); not set = 50. Worker `"dailyVideoLimit": null` = no machine limit. Admin queue page shows "Hôm nay: N job (không giới hạn)"; `AdminJobQueue.today.cap` is nullable.

Red → green: the six tests in the Red table above. Review: spec and code together are the one approval. Risk MEDIUM: do not set the empty value in production.
