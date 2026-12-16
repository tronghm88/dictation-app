# Design: Browse the library by category, then choose a lesson

## Code Context

From codebase-memory-mcp (index built 2026-12-14). `trace_path` finds no inbound calls for Nest
controller/service methods (routes are bound by decorators) or for route-table entries, so the
HTTP and route callers below were confirmed with grep.

| Symbol | depth-1 (will break: update) | depth-2 (should test) | Pattern to follow |
|---|---|---|---|
| `VideosService.list` (`apps/api/src/videos/videos.service.ts`) | `VideosController.list` (`GET /api/videos`) | web `VideoListPage`, `LibraryFilters` consumers; integration tests that list videos: `library-organise`, `library-practice`, `library-remove`, `lesson-access`, `lesson-stage`, `level-estimate`, `admin-users` | its own `readableVideoWhere` + `OR` filter |
| `LIST_QUERY_SCHEMA` (`videos.controller.ts`) | `VideosController.list` | contract test `expectMatchesContract(…, '/videos')` | existing `categoryId` property |
| `LibraryController` (`apps/api/src/library/library.controller.ts`) | new route `GET /library/categories` | — | `filters()` → `VideosService.libraryFilters` (404 when the library is not visible) |
| `VideosService.libraryFilters` | unchanged; copied for `libraryCategories` | `library-organise.spec.ts` | `prisma.libraryCategory.findMany({ where: { videos: { some } } })` |
| `NAV_ITEMS` (`apps/web/src/app/layout/navItems.ts`) | `AppLayout` | `AppLayout.test.tsx` | — |
| `AppLayout` | `routes.tsx` | every learner page test through `renderApp` (an unmocked `/me/limits` answers 404, so the item stays hidden) | `VideoListPage`'s `useQuery({ queryKey: limitsQueryKey })` |
| `routes` (`apps/web/src/app/routes.tsx`) | `main.tsx`, `renderApp` | — | `videos` / `videos/:videoId` children |
| `VideoRow` helpers (`videoTitle`, `formatDuration`) in `VideoListPage.tsx` | not exported today; the new page needs them | `VideoListPage.test.tsx` | export them unchanged |

**Predicted files**:
- API: `apps/api/src/videos/videos.service.ts`, `apps/api/src/videos/videos.controller.ts`,
  `apps/api/src/library/library.controller.ts`, new `apps/api/test/integration/library-discovery.spec.ts`
- Contract: `packages/contracts/openapi.yaml`, `packages/contracts/src/generated/public-api.ts` (generated)
- Web: new `apps/web/src/features/library/LibraryPage.tsx`, `LibraryCategoryPage.tsx`,
  `libraryQuery.ts`, `library.module.css`, `LibraryPage.test.tsx`;
  `apps/web/src/app/routes.tsx`, `apps/web/src/app/layout/navItems.ts`,
  `apps/web/src/app/layout/AppLayout.tsx`, `apps/web/src/app/layout/AppLayout.test.tsx`,
  `apps/web/src/api/types.ts`, `apps/web/src/features/videos/VideoListPage.tsx` (export helpers)
- e2e: `apps/web/tests/e2e/master-library.spec.ts`
- Docs (writeback): `specs/004-master-library/spec.md`, `specs/004-master-library/contracts/public-api-delta.md`,
  `specs/004-master-library/contracts/ui-text.md`, this folder

**Risk**: MEDIUM — the "ready only" rule changes what every learner's `GET /api/videos` returns
for library lessons (a filter on a shared query). Own lessons and the read rule
(`readableVideoWhere`) are not changed, so lesson pages, notebook and practice routes behave as
before. No migration, no worker change.

## Decisions

- **Separate pages, not a section on `/videos`**: `/library` (category cards) and
  `/library/:categoryId` (lessons). `/videos` already holds the add form, the quota line, the
  origin filter and the filter bar; a separate page keeps "discover" apart from "my lessons".
  The filter bar on `/videos` stays.
- **New endpoint for counts** `GET /api/library/categories` instead of adding counts to
  `GET /api/library/filters`: the filter values are "used by any readable lesson", the counts are
  "ready lessons only"; mixing them would change a contract the filter bar relies on.
- **Reuse `GET /api/videos?origin=library&categoryId=`** for a category's lessons, with
  `categoryId=none` for lessons without a category. Rejected: a new lessons endpoint (duplicate DTO
  mapping and states).
- **"Ready only" is applied in `VideosService.list`, not in `readableVideoWhere`**: the read rule
  is also used by the lesson, audio and practice routes, which already refuse a non-ready lesson,
  and by the notebook; changing it would widen the change. Lessons moved from the learner
  (FR-009a) are always ready, so they are not affected.
- **Nav item visibility from `GET /me/limits`** (`libraryEnabled && libraryAccess`), the same
  source the lesson list uses; no new endpoint.

## Follow-ups (not in this change)

- A type filter (Video / Audio) and a level filter on the category page.
- Showing the learner's own progress (sentences done) on library lessons.
- Paging for large categories (gap 2 of the 2026-12-14 review).
