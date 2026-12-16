# Proposal: Browse the library by category, then choose a lesson

## Fast change

- **Work item**: #20261214-203557 — "as a user i want to be able to discover library categories then choose a video or a audio file to practice dictation" · requested by the product owner, inline in `/speckit-fast` (no tracker item)
- **Branch**: `fast/20261214-203557-library-category-browse`
- **Owning spec**: `specs/004-master-library/spec.md` — User Story 6 (Organise and filter the library; FR-032 to FR-038) and FR-004 (who sees the library). Found from the learner list code (`VideoListPage.tsx`, `LibraryFilters.tsx`, `VideosService.list`), which cites spec 004 US6 / FR-035 / FR-036. The create script did not resolve the owner from `--owner 004-master-library`; it was set by hand.

> The person who ran `/speckit-fast` chose this flow. These files are the contract the merge
> request is reviewed against, with the tests and the code; the merge request is the one approval.

## Why

In the requester's words: "as a user I want to be able to discover library categories then choose
a video or an audio file to practice dictation".

Today a learner can only reach library lessons through the lesson list at `/videos`, mixed with
their own lessons, using a category drop-down in a filter bar. They cannot see which categories
exist and how many lessons each one has, so the library is hard to discover.

A review of spec 004 on 2026-12-14 also found that learners see library lessons that are not ready
yet (waiting, preparing or failed), with the admin's queue position and error text. A learner
cannot practise such a lesson, so a page for choosing a lesson must show only ready ones.

## What Changes

- **New learner page "Thư viện"** (`/library`) with a nav item. It shows the library categories in
  the admin's order, each with the number of ready lessons in it, plus "Chưa phân loại" when some
  ready lessons have no category. Categories with no ready lesson are not shown.
- **New category page** (`/library/:categoryId`, `none` for "Chưa phân loại"): the ready library
  lessons of that category, YouTube and audio, each with title, type, length, level and tags, and
  a "Mở bài học" action that opens the lesson for practice (`/videos/:id`).
- **Access**: the nav item and the pages are only for learners who can see the library (library
  switch on and access given, FR-004). Others do not see the nav item; the page says the library
  is not open for them.
- **New API** `GET /api/library/categories` → `{ categories: [{ id, name, lessonCount }],
  uncategorizedCount }`; `404 not_found` when the learner cannot see the library.
- **Changed API** `GET /api/videos`: `categoryId` also accepts `none` (library lessons without a
  category).
- **Changed behaviour**: learners' lists (`GET /api/videos`) show library lessons only when they
  are ready. Own lessons are unchanged (all statuses).
- The existing filter bar on `/videos` stays as it is.

## Capabilities

- `library-discovery`: added — browse categories with lesson counts, open a category, choose a
  ready YouTube or audio lesson to practise; learners see only ready library lessons.

## Impact

- API: `apps/api/src/library/library.controller.ts`, `apps/api/src/videos/videos.service.ts`,
  `apps/api/src/videos/videos.controller.ts`; contract `packages/contracts/openapi.yaml` (one new
  path, one new schema, `categoryId` widened). No database change.
- Web: new `apps/web/src/features/library/` pages, route table, nav items (filtered by library
  visibility in `AppLayout`).
- Docs: spec 004 (US6 scenarios, new FRs), `contracts/public-api-delta.md`, `contracts/ui-text.md`.
- No worker change. No new dependency.
