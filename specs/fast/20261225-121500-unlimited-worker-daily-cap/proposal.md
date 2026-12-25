# Proposal: Unlimited worker daily cap during development

## Fast change

- **Work item**: #20261225-121500 — "tôi muốn update lại giới hạn của worker trong giai đoạn phát triển này nếu WORKER_DAILY_JOB_CAP= rỗng nghĩa là không giới hạn để job chạy liên tục" · requested by the project owner (chat, no tracker item)
- **Branch**: `fast/20261225-121500-unlimited-worker-daily-cap`
- **Owning spec**: `specs/004-master-library/spec.md` (FR-027, the daily worker cap) — found with grep from `dailyJobCap` → spec 004 research R7/R15 → FR-027. `specs/006-worker-continuous-import/spec.md` (FR-026, FR-039) also names the cap and is updated in the writeback.

> The person who ran `/speckit-fast` chose this flow. These files are the contract the merge
> request is reviewed against, with the tests and the code; the merge request is the one approval.

## Why

In the requester's words: during this development phase, an empty `WORKER_DAILY_JOB_CAP=` should
mean "no limit", so jobs run continuously. On 2026-12-25 the quiz backfill used all 50 claims of the
day and a playlist listing job had to wait until the next day.

## What Changes

- api: `WORKER_DAILY_JOB_CAP` present with an empty value → no daily cap; claims are still counted
  in `worker_day_counts`. Variable absent → default 50 (unchanged). A number → that cap (unchanged).
- api: with no cap, `GET /api/ingest/jobs/next` never answers "daily cap reached"; the start-up
  check `PLAYLIST_DAILY_BUDGET ≤ WORKER_DAILY_JOB_CAP` is skipped; lesson progress never shows
  "cap reached"; `GET /api/admin/jobs` returns `today.cap: null` (contract: `cap` nullable).
- worker: `"dailyVideoLimit": null` in `config.json` → no machine limit (key absent → 50, unchanged).
  `worker status` shows "Today: N jobs, no limit".
- web admin "Hàng đợi xử lý": with no cap the header reads "Hôm nay: N job (không giới hạn)".
- The playlist daily budget (`PLAYLIST_DAILY_BUDGET`) still applies.

## Capabilities

- `worker-daily-cap`: changes FR-027 (spec 004) so the cap can be switched off, on the api and the worker.

## Impact

api config, job claim, lesson progress, admin job queue; OpenAPI `AdminJobQueue.today.cap`; web
JobsPage; worker config, runner and `status`; READMEs. No database change.
