# Tasks: Browse the library by category, then choose a lesson

<!-- Work the groups in order and tick each box as it is done; re-running /speckit-fast <id>
     picks up at the first open box. Each task says how it is verified. -->

## 1. Red

- [x] 1.1 Failing integration test for "Browse library categories" and "Library discovery only for learners who can see the library" (API part): `GET /api/library/categories` returns categories in admin order with ready-lesson counts, hides empty ones, gives `uncategorizedCount`; 404 without access and with the switch off — `apps/api/test/integration/library-discovery.spec.ts`
- [x] 1.2 Failing integration test for "Choose a lesson in a category" (API part): `GET /api/videos?origin=library&categoryId=none` lists only ready library lessons without a category — same file
- [x] 1.3 Failing integration test for "Learners see only ready library lessons": queued, processing and failed library lessons are not in `GET /api/videos` (any origin); own queued lessons still are — same file
- [x] 1.4 Failing component tests: nav item only when the library is visible; `/library` shows categories with counts, "Chưa phân loại", the empty text and the no-access text; `/library/:id` lists lessons with type, length, level, tags and a "Mở bài học" link, the empty text and the back link — `apps/web/src/features/library/LibraryPage.test.tsx`, `apps/web/src/app/layout/AppLayout.test.tsx`
- [x] 1.5 e2e scenario: browse categories → open a category → open an audio lesson, tagged `@fast-20261214-203557` — `apps/web/tests/e2e/master-library.spec.ts`

## 2. Build

- [x] 2.1 `packages/contracts/openapi.yaml` — `GET /library/categories` + `LibraryCategories` schema; `categoryId` accepts `none`; regenerate `src/generated/public-api.ts`
- [x] 2.2 `apps/api/src/videos/videos.service.ts` — `list()`: library rows only when `ready`; `categoryId: 'none'` → no category; new `libraryCategories()`
- [x] 2.3 `apps/api/src/videos/videos.controller.ts` — `LIST_QUERY_SCHEMA.categoryId` accepts `none`
- [x] 2.4 `apps/api/src/library/library.controller.ts` — `GET /library/categories`
- [x] 2.5 Web: `features/library/` pages and query; `routes.tsx`; `navItems.ts` + `AppLayout.tsx` (library item only when visible); export `videoTitle` / `formatDuration` from `VideoListPage.tsx`; `api/types.ts`

## 3. Verify

- [x] 3.1 Run the red tests and the full unit suites (api unit + integration, web) and confirm both are green
- [x] 3.2 Run the affected e2e module (`master-library.spec.ts`, scenarios tagged `@fast-20261214-203557`) and confirm it is green
- [x] 3.3 Run `detect_changes` and confirm the changed files are inside design.md's Predicted files; justify or revert anything else

## 4. Writeback

- [x] 4.1 Apply every requirement to `specs/004-master-library/spec.md`, dated and citing #20261214-203557 — US6 acceptance scenarios and new FRs under "Categories, levels and tags"; update `contracts/public-api-delta.md` and `contracts/ui-text.md`
- [x] 4.2 Update the owning `test-cases.md` and confirm no retired case remains — N/A: spec 004 has no `test-cases.md`; the one test that asserted the old behaviour (`lesson-stage.spec.ts`, queued library lesson listed with progress) was changed to the new rule
- [x] 4.3 Re-read the owning spec and confirm nothing still asserts the old behaviour

## 5. Close

- [x] 5.1 Run `/speckit-execute-tests --story 004` — not run: spec 004 has no `test-cases.md` and there is no tracker story to post to
- [ ] 5.2 Write the merge request: quote the requirements from `specs/`, list the red → green tests, link the work item; ask a person to review — spec and code together are the one approval
- [ ] 5.3 Propose moving the work item to Resolved (do not transition it yourself)

## Evidence

### Red (before any production code, 2026-12-14)

- `apps/api/test/integration/library-discovery.spec.ts` — 4 of 5 failed:
  - categories list: `expect(res.status).toBe(200)` → `Received: 404` (route missing)
  - categories 404 without access: `OpenAPI has no operation GET /library/categories` (contract missing)
  - category lessons: `ids(business.body)` had 1 extra item (the queued library lesson)
  - ready only: `GET /videos` had 3 extra items (queued, processing, failed library lessons)
  - "404 while the switch is off" passed at once: with no route every call is 404; kept as a guard
- `apps/web/src/features/library/LibraryPage.test.tsx` — 7 of 7 failed, for example
  `Unable to find role="link" and name /Thư viện/`, `Unable to find role="list" and name "Chủ đề"`,
  `Unable to find an element with the text: Thư viện chưa mở cho tài khoản của bạn.`
- e2e `@fast-20261214-203557` (`master-library.spec.ts`) — failed:
  `waiting for getByRole('navigation').getByRole('link', { name: /Thư viện/ })`

### Green (after the build)

- API: `npm test` (unit + contract) 24 suites, 216 passed, 4 todo; `npm run test:integration`
  44 suites, 459 passed (after updating `lesson-stage.spec.ts`, see below); lint clean; `tsc` clean
- Web: `vitest run` 31 files, 372 passed; lint clean; `tsc` clean
- e2e: `playwright test tests/e2e/master-library.spec.ts` 6 passed (5 old + the new `@fast` scenario)

### Old-behaviour tests changed

- `apps/api/test/integration/lesson-stage.spec.ts` — "a readable library lesson that is still
  queued is shown with progress but never cancellable" asserted the behaviour FR-038d removes;
  now "… is not listed and cannot be cancelled".
- `apps/web/src/features/lesson/LessonPage.test.tsx` — "is hidden without library access" counted
  exactly one `GET /me/limits`; the layout now loads the same query for the nav item, so it
  waits for at least one (depth-2 of `AppLayout`).

### detect_changes vs prediction

Inside the prediction, plus: `.specify/feature.json` (written by the workspace script),
`apps/web/src/api/index.ts` (one re-export line for the new type), and the two test files above.
`apps/web/src/app/layout/AppLayout.test.tsx` was predicted but not changed: the nav-item test is
in `LibraryPage.test.tsx`.

### Merge request

Not opened yet — waiting for the user to approve commit, push and MR (draft below).

#### MR draft

**Title**: feat(004): browse the library by category, then choose a lesson (fast 20261214-203557)

**Requirements** (`specs/library-discovery/spec.md`, written back to spec 004 as US6 scenarios
8–11 and FR-038a–FR-038d):
- Browse library categories — categories in the admin's order with ready-lesson counts,
  "Chưa phân loại" last, empty categories hidden.
- Choose a lesson in a category — ready YouTube and audio lessons with type, length, level, tags
  and "Mở bài học".
- Library discovery only for learners who can see the library — nav item hidden, page shows
  "Thư viện chưa mở cho tài khoản của bạn.", API 404.
- Learners see only ready library lessons — waiting, preparing and failed library lessons are no
  longer listed for learners.

**Red → green**: `library-discovery.spec.ts` (5), `LibraryPage.test.tsx` (7), e2e
`@fast-20261214-203557` (1); changed: `lesson-stage.spec.ts` (1), `LessonPage.test.tsx` (1).

**Risk**: MEDIUM — `GET /api/videos` no longer returns non-ready library lessons to learners.

Please review the spec files and the code together; this MR is the one approval.
