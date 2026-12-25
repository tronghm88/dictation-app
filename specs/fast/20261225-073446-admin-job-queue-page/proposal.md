# Proposal: Admin job queue page

## Fast change

- **Work item**: #20261225-073446 — "i want to build an admin page to see all jobs are in process" · requested by the project owner (no tracker item; request typed in `/speckit-fast`)
- **Branch**: `fast/20261225-073446-admin-job-queue-page`
- **Owning spec**: `specs/006-worker-continuous-import/spec.md` (User Story 3, the admin Dashboard and worker warnings, FR-036–FR-038) — found from the area: the admin pages that report on the worker (`DashboardService`, `/admin/dashboard`) belong to spec 006. `create-bugfix.sh` did not find it from the `--owner` value; set by hand.

> The person who ran `/speckit-fast` chose this flow. These files are the contract the merge
> request is reviewed against, with the tests and the code; the merge request is the one approval.

## Why

The owner imported a YouTube playlist and it stayed at "Đang đọc danh sách" with no sign of why.
The cause was 100 quiz jobs queued before it and the daily job cap; nothing in the admin area
shows the queue. The owner asked for "an admin page to see all jobs are in process".

## What Changes

- New read-only admin page **Hàng đợi xử lý** (`/admin/jobs`), in the admin navigation right after
  "Tổng quan".
- It shows the jobs being processed now, then the queued jobs in the order the worker will get
  them, and today's claimed jobs against the daily cap. It refreshes every 30 seconds.
- New admin endpoint `GET /api/admin/jobs` (admin session only).
- A learner's job shows no title, no error and no account: only its type, state and times.

## Capabilities

- `admin-job-queue`: added — the admin can see the worker's job queue.

## Impact

- api: new `AdminJobsController` + `AdminJobsService` in `AdminModule`; OpenAPI contract
  (`packages/contracts/openapi.yaml`) gets the path and the `AdminJob` schema.
- web: new `JobsPage`, a route, a menu link.
- No schema change, no migration, no worker change. No change to the order jobs are claimed in.
