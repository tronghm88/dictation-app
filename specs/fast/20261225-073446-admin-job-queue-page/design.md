# Design: Admin job queue page

## Code Context

From codebase-memory-mcp `trace_path(direction: inbound, depth: 2)` and reading the files.

| Symbol | depth-1 (will break: update) | depth-2 (should test) | Pattern to follow |
|---|---|---|---|
| `AdminModule` (`apps/api/src/admin/admin.module.ts`) | none (a controller and a provider are added to its lists) | `AppModule` boot (integration tests start the whole app) | `DashboardController` / `DashboardService` (`apps/api/src/playlist-imports/dashboard.*.ts`): raw SQL in a service, `AdminSessionGuard` on the controller |
| `AdminLayout` `LINKS` (`apps/web/src/admin/AdminLayout.tsx`) | 0 callers in the graph (rendered by the router) | `AdminLayout.test.tsx` checks the menu order: "Tổng quan" first, "Nhập từ YouTube" right after "Thư viện" — still true | the existing `LINKS` entries |
| admin routes (`apps/web/src/app/routes.tsx`) | none (one child route added) | `AdminLayout.test.tsx`, route tests | the `dashboard` / `imports` entries |
| `JobsService.claimIn` (`apps/api/src/jobs/jobs.service.ts`) | not changed | — | its `ORDER BY (j.playlist_item_id IS NOT NULL), j.created_at, j.id` and the `users.status = 'active'` join are copied, so the page shows the real claim order |
| `quotaDayDate` + `worker_day_counts` | not changed | — | read the same way as the claim, for "today" |

**Predicted files**:
- `apps/api/src/admin/admin-jobs.controller.ts` (new)
- `apps/api/src/admin/admin-jobs.service.ts` (new)
- `apps/api/src/admin/admin.module.ts`
- `apps/api/test/integration/admin-jobs.spec.ts` (new)
- `packages/contracts/openapi.yaml`, `packages/contracts/src/openapi.d.ts` (generated; whichever file `npm run generate` writes)
- `apps/web/src/admin/jobsApi.ts` (new), `apps/web/src/admin/JobsPage.tsx` (new), `apps/web/src/admin/JobsPage.module.css` (new), `apps/web/src/admin/JobsPage.test.tsx` (new)
- `apps/web/src/admin/index.ts`, `apps/web/src/admin/AdminLayout.tsx`, `apps/web/src/admin/AdminLayout.test.tsx`, `apps/web/src/app/routes.tsx`
- `apps/web/tests/e2e/admin-job-queue.spec.ts` (new)
- `specs/006-worker-continuous-import/spec.md` (writeback), this folder

**Risk**: LOW — read-only, one new admin GET behind the existing admin session guard, no schema
change, no change to claiming. The one point to review is privacy (below).

## Decisions

- **Learner jobs are anonymous rows.** Constitution III lets the admin see account data and library
  content, but not a learner's lesson content; a learner's lesson title is content and the job
  error can quote it. So a learner's job has `owner: "learner"`, `title: null`, no error, no user
  id. The page still lists it, because it holds a place in the queue. Rejected: hiding learner jobs
  (the queue order would look wrong); showing the email (not needed to see the queue).
- **Same order as the claim.** The queued list copies the claim query's `ORDER BY` and its
  active-user join, so position 1 is the job the worker gets next. Playlist videos that have no job
  yet (they are made only when the queue is empty, `claimNextPlaylistVideo`) are not listed; the
  imports page already shows them.
- **At most 100 queued rows** plus `queuedTotal`: a display limit, not a business threshold, so it
  is a constant in the service (Constitution VII covers business thresholds).
- **No actions** (cancel, move up) in this change; follow-up if wanted.
- **Refresh every 30 s** with TanStack Query `refetchInterval`, like the Dashboard (60 s there).
