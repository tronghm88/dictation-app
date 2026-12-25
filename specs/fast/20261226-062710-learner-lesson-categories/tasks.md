# Tasks: Learners' own lesson categories

## 1. Red

- [x] 1.1 API integration tests for all requirements: `apps/api/test/integration/my-categories.spec.ts`
- [x] 1.2 Web unit tests: `apps/web/src/features/videos/MyCategories.test.tsx`
- [x] 1.3 e2e scenario tagged `@fast-20261226-062710`: `apps/web/tests/e2e/my-categories.spec.ts`

## 2. Build

- [x] 2.1 Migration and Prisma schema; the migration applies on an empty Postgres
- [x] 2.2 Contract (`openapi.yaml`, generated types, web types); typecheck passes
- [x] 2.3 API service and controller, `myCategoryId` in `toVideoDto`, clear on move to library; 1.1 passes
- [x] 2.4 Web: filter, management modal, per-lesson choice, add modal; 1.2 passes

## 3. Verify

- [x] 3.1 Red tests, full unit, contract and integration suites, typecheck and lint are green
- [x] 3.2 e2e `my-categories` and `master-library` are green (own port, not 5173)
- [x] 3.3 `detect_changes` / `git diff --stat` inside the Predicted files; justify anything else

## 4. Writeback

- [x] 4.1 Apply the requirements to `specs/004-master-library/spec.md`, dated, citing #20261226-062710
- [x] 4.2 Not needed: spec 004 has no `test-cases.md`
- [x] 4.3 Re-read spec 004; nothing still says own lessons cannot have a category

## 5. Close

- [x] 5.1 Not run: spec 004 has no `test-cases.md` and there is no tracker story to post to
- [x] 5.2 Write the merge request draft and ask for review
- [ ] 5.3 Propose moving the work item to Resolved

## Evidence

**Red** (before the production code)

- API, `my-categories.spec.ts`: 9 of 9 failed, routes did not exist (`Expected: 201 Received: 404`).
  The migration and Prisma schema were added first, so that the fixtures compile.
- Web, `MyCategories.test.tsx`: 9 of 9 failed (`Unable to find role="button" and name "Quản lý chủ đề"`,
  `Unable to find role="group" and name "Lọc theo chủ đề"`).
- e2e `my-categories.spec.ts`: written before the UI; first run was after the build and failed once
  on its own selector (`getByLabel('Link YouTube')` matched 3 elements), fixed in the test.

**Green** (2026-12-26)

- API unit, contract and integration: 127 suites, 1591 tests passed.
- `packages/grading` 243 passed, `packages/timeline` 79 passed.
- Web unit: 64 files, 827 tests passed. e2e: 38 passed (own server on port 5199).
- Typecheck, lint (all workspaces) and web build: exit 0.
- Visual check by screenshot (1280 px and 390 px): found the lesson dropdown cut off by the global
  `.input { width: 100% }`; fixed in `videos.module.css`.

**Diff against the prediction**: checked with `git status` (the code graph indexes the main
checkout, not this worktree, so `detect_changes` was not used). One file outside the prediction:
`apps/api/test/contract/editor.contract.spec.ts`, whose hand-built `Video` row needs the new field.

**Not verified**: not run against a real api with a real database from the browser; the migration
was applied only to throwaway test containers, not to the local dev database. The api and worker
Python tests in `apps/worker` were not run (no worker change).

**Merge** (2026-12-26): the owner asked to merge into `main` at once. No merge request was opened
and no independent code or security review was done before the merge.
