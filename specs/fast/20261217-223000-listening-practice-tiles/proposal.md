# Proposal: One "Listening Practice" page with Library and My files tabs, as tiles

## Fast change

- **Work item**: #20261217-223000 — "combine menu video and library to one menu item "Listening Practice" … switch between 2 tab, library and my files … tiled layout … import và upload file thì mở 1 modal" · requested by the product owner, inline in `/speckit-fast` (no tracker item)
- **Branch**: `fast/20261217-223000-listening-practice-tiles`
- **Owning specs**: `specs/004-master-library/spec.md` (FR-005, FR-035, FR-036, FR-038a to FR-038c, US6) and `specs/002-audio-file-dictation/spec.md` (FR-026, US3). Found from the code (`VideoListPage.tsx`, `features/library/`), which cites these requirements. The create script did not resolve the owner; it was set by hand.

> The person who ran `/speckit-fast` chose this flow. These files are the contract the merge
> request is reviewed against, with the tests and the code; the merge request is the one approval.

## Why

The request gives the wanted result, not a reason. Today "Video" and "Thư viện" are two menu items,
and library lessons are listed on both pages.

## What Changes

- **One menu item** "Luyện nghe" ("Listening Practice"; the UI is Vietnamese, `contracts/ui-text.md`)
  replaces "Video" and "Thư viện".
- **Two tabs**: "Thư viện" (Library) and "File của tôi" (My files). The Library tab is only for
  learners who can see the library.
- **Tiles**: lessons are shown as tiles, at most 4 in a row: thumbnail and name (reference:
  `layout.png`). YouTube lessons use the YouTube thumbnail, audio lessons the shared placeholder.
- **Library tab**: categories first (with "Chưa phân loại"), then the lessons of the chosen one.
- **My files tab**: own lessons only, plus one "Thêm bài học" button that opens a modal with the
  existing YouTube link and audio file forms.
- **Removed from the list**: the "Hiển thị" filter (the tabs replace it), length, date, level, tags,
  type badge and suggestion state. The level and tag filters move to the category page.

## Capabilities

- `library-discovery`: modified — menu item and tab, tiles in a category, filters on the category page
- `my-files`: added — own lessons as tiles, add a lesson in a modal

## Impact

- Web only: `apps/web/src/features/{library,videos,lesson}`, routes, navigation. No API, database,
  worker or dependency change. Addresses `/videos`, `/library` and `/library/:categoryId` stay.
- Thumbnails are loaded by the browser from `i.ytimg.com` (YouTube). The lesson page already loads
  the YouTube player, so no new third party is added.
