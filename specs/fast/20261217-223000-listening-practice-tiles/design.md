# Design: One "Listening Practice" page with Library and My files tabs, as tiles

## Code Context

From codebase-memory-mcp (`trace_path` inbound, depth 2); route-table and link callers with grep.

| Symbol | depth-1 (will break: update) | depth-2 (should test) | Pattern to follow |
|---|---|---|---|
| `NAV_ITEMS` / `AppLayout` | `routes.tsx` | every learner page test | `limitsQueryKey` query already in `AppLayout` |
| `VideoListPage`, `VideoList`, `VideoRow` | `routes.tsx` | `VideoListPage.test.tsx`, e2e `master-library`, `signup-admin` | — |
| `AddVideoForm` | `VideoListPage` | `AddVideoPage.test.tsx` | — |
| `LibraryFilters` | `VideoList` (moves to `LibraryCategoryPage`) | `LibraryFilters.test.tsx` | — |
| `videoTitle`, `formatDuration` | `VideoRow`, `LessonRow` | `LibraryCategoryPage` | — |
| `LibraryPage`, `LibraryCategoryPage` | `routes.tsx` | `LibraryPage.test.tsx` | — |
| `LessonView` back link (`LessonPage.tsx`) | `LessonLoader` | `LessonPage.test.tsx` | router state, as `ListNotice` |

**Predicted files** (all in `apps/web`):
- `src/app/layout/{navItems.ts,AppLayout.tsx,AppLayout.test.tsx}`, `src/app/routes.tsx`
- new `src/features/listening/{ListeningLayout.tsx,ListeningLayout.test.tsx,LessonTile.tsx,listening.module.css}`,
  new `src/app/Modal.tsx`, `src/app/Modal.module.css`
- `src/features/library/{LibraryPage.tsx,LibraryCategoryPage.tsx,LibraryPage.test.tsx,libraryQuery.ts,library.module.css}`
- `src/features/videos/{VideoListPage.tsx,VideoListPage.test.tsx,AddVideoPage.tsx,AddVideoPage.test.tsx,LibraryFilters.tsx,LibraryFilters.test.tsx,videos.module.css,videosQuery.ts}`
- `src/features/lesson/{LessonPage.tsx,LessonPage.test.tsx}`, `src/test-setup.ts`
- `src/features/settings/LoginPage.test.tsx`, `src/features/signup/SignupPage.test.tsx` (found during 3.1: they
  assert the old page heading "Video")
- `tests/e2e/{master-library,signup-admin}.spec.ts`
- Docs: `specs/004-master-library/{spec.md,contracts/ui-text.md}`, `specs/002-audio-file-dictation/spec.md`, this folder

**Risk**: MEDIUM — the main learner page changes, but no API or data change.

## Decisions

- **Addresses stay** (`/videos` = My files, `/library`, `/library/:categoryId`), under one layout
  route. Links from other pages and bookmarks keep working. After sign-in the learner still lands on
  `/videos`.
- **My files asks for `origin=mine` only when the library is visible.** Without access it sends no
  `origin`: the API then returns own lessons plus lessons moved from this learner to the library
  (FR-009a). With `mine` those would have no place in the app.
- **"Name only" applies to what a learner can open.** Status, queue position, error, cancel and
  delete stay on My files tiles, because FR-028, FR-028a and spec 002 FR-027 need them. The
  suggestion state is still shown on the lesson page.
- **Level and tag filters move to the category page** instead of being dropped (FR-035).
- **Modal = native `<dialog>.showModal()`**: focus trap, inert page and focus return come from the
  browser. jsdom has no `showModal`, so `test-setup.ts` has a small stand-in.
