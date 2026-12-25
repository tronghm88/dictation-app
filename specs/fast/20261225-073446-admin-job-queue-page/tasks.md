# Tasks: Admin job queue page

## 1. Red

- [x] 1.1 Failing api test for "Job queue page", "Today's job count" and "Learner jobs stay private": `apps/api/test/integration/admin-jobs.spec.ts` — fails with 404 on `GET /api/admin/jobs`
- [x] 1.2 Failing web test for the page, the empty state, the cap line and the learner label: `apps/web/src/admin/JobsPage.test.tsx`; menu order in `AdminLayout.test.tsx` ("Hàng đợi xử lý" right after "Tổng quan")
- [x] 1.3 e2e scenario `apps/web/tests/e2e/admin-job-queue.spec.ts`, tagged `@fast-20261225-073446`

## 2. Build

- [x] 2.1 `packages/contracts/openapi.yaml` — `GET /admin/jobs` + `AdminJob`, `AdminJobQueue` schemas; regenerate types
- [x] 2.2 `apps/api/src/admin/admin-jobs.service.ts` + `admin-jobs.controller.ts`, registered in `admin.module.ts`; 1.1 passes
- [x] 2.3 `apps/web/src/admin/jobsApi.ts`, `JobsPage.tsx`, `JobsPage.module.css`, route, menu link, export; 1.2 and 1.3 pass

## 3. Verify

- [x] 3.1 Run the red tests and the full unit suites (api, web) and confirm both are green; lint and typecheck clean
- [x] 3.2 Run the e2e scenario tagged `@fast-20261225-073446` and confirm it is green
- [x] 3.3 Run `detect_changes` and confirm the changed files are inside design.md's Predicted files

## 4. Writeback

- [x] 4.1 Append FR-039 (job queue page) under the admin Dashboard requirements of `specs/006-worker-continuous-import/spec.md`, dated and citing #20261225-073446
- [x] 4.2 No `test-cases.md` exists for spec 006: nothing to update (noted)
- [x] 4.3 Re-read the owning spec and confirm nothing contradicts the new page (FR-036 says the Dashboard holds only the banners — still true; the queue is a separate page)

## 5. Close

- [x] 5.1 `/speckit-execute-tests`: spec 006 has no `test-cases.md` and no tracker story; not run (noted)
- [x] 5.2 Merge request draft: quote the requirements, list red → green tests; ask for review
- [x] 5.3 No tracker item to move to Resolved

## Evidence

**Red (before any production code)**
- 1.1 `apps/api/test/integration/admin-jobs.spec.ts`: 7 failed — `Expected: 200, Received: 404` (and `Expected: 401, Received: 404`).
- 1.2 `apps/web/src/admin/JobsPage.test.tsx`: 4 failed — `Unable to find role="heading" and name "Hàng đợi xử lý"`, `Unable to find role="table" and name "Đang xử lý"`, `Unable to find role="alert"`; `AdminLayout.test.tsx`: `Expected: "Hàng đợi xử lý", Received: "Người dùng"`.
- 1.3 `apps/web/tests/e2e/admin-job-queue.spec.ts`: failed waiting for the "Hàng đợi xử lý" menu link.

**Green**
- api: `admin-jobs.spec.ts` 7/7; full integration suite 78 suites, 891 tests passed; unit + contract 44 suites, 652 tests passed; eslint and `tsc --noEmit` clean.
- web: Vitest 61 files, 801 tests passed; eslint and `tsc -b` clean.
- contracts: regenerated `src/generated/public-api.ts`; typecheck and lint clean.
- e2e (dev server on :5174, because :5173 runs an old `vite preview` build): `admin-job-queue.spec.ts` passed; admin specs `playlist-import`, `signup-admin`, `master-library` 12/12 passed.
- `detect_changes`: every changed file is in design.md's Predicted files, plus `.specify/feature.json` (written by `create-bugfix.sh`) and `layout.png` (the owner's untracked file, not part of this change).

**Writeback**: FR-039 appended in `specs/006-worker-continuous-import/spec.md`. Spec 006 has no `test-cases.md`; no tracker story, so `/speckit-execute-tests` was not run.

**MR draft** (not opened: commit and push wait for the owner)

> feat(admin): job queue page (fast 20261225-073446)
>
> Requirements (`specs/admin-job-queue/spec.md`): Job queue page; Today's job count; Learner jobs stay private.
> Red → green: `admin-jobs.spec.ts` (7), `JobsPage.test.tsx` (4) + `AdminLayout.test.tsx` menu order, e2e `@fast-20261225-073446`.
> Review points: privacy of learner rows (Constitution III), the queue order copied from `JobsService.claimIn`.
