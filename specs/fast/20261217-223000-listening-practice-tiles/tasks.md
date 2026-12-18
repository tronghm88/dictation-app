# Tasks: One "Listening Practice" page with Library and My files tabs, as tiles

## 1. Red

- [x] 1.1 Failing tests for "One menu item with two tabs": `ListeningLayout.test.tsx`
- [x] 1.2 Failing tests for category tiles, back link and filters: `LibraryPage.test.tsx`, `LibraryFilters.test.tsx`, `LessonPage.test.tsx`
- [x] 1.3 Failing tests for "Own lessons as tiles": `VideoListPage.test.tsx`
- [x] 1.4 Failing tests for "Add a lesson in a modal": `AddVideoPage.test.tsx`
- [x] 1.5 e2e scenario tagged `@fast-20261217-223000`: `master-library.spec.ts`

## 2. Build

- [x] 2.1 Navigation, layout route and tabs; 1.1 passes
- [x] 2.2 Tile, category page, filters, lesson back link; 1.2 passes
- [x] 2.3 My files tiles and modal; 1.3 and 1.4 pass

## 3. Verify

- [x] 3.1 Full web suite, lint and typecheck green
- [x] 3.2 Full e2e green; look at the pages in a browser (wide and phone)
- [x] 3.3 `detect_changes` inside design.md's Predicted files

## 4. Writeback

- [x] 4.1 Specs 004 and 002 and `ui-text.md`, dated and citing #20261217-223000
- [x] 4.2 Owning `test-cases.md` — N/A: specs 002 and 004 have none
- [x] 4.3 Re-read the owning specs: nothing asserts the old behaviour

## 5. Close

- [x] 5.1 `/speckit-execute-tests` — N/A: no `test-cases.md` and no tracker story
- [x] 5.2 Merge request — merged locally into `main` at the user's request (2026-12-18), as earlier fast changes were; no pull request opened
- [x] 5.3 Propose moving the work item to Resolved — N/A: no tracker item

## Evidence

### Red (before the production code, 2026-12-17)

48 of 110 tests in the touched files failed, for example `Unable to find … role "button" and name
"Thêm bài học"`, `… role "heading" and name "Luyện nghe"`, `… role "link" and name "Job interview"`,
`… role "link" and name "← Danh sách bài"`. "goes back to the library category" first failed on a
missing import (`act`), so its red run was not valid by itself. "says the library is not open at
/library" passed at once; kept as a guard. The e2e scenario was written after the build, so it has no
red run.

### Green

- Web: 39 files, 449 passed; lint, `tsc` and the production build clean
- e2e: all 20 passed
- Looked at in Chrome with a fake API: `/library`, a category, `/videos` and the modal at 1440 px;
  `/videos` at 390 px
- Not run: the real API and database (no change there)

### detect_changes vs prediction

Inside the prediction, plus `LoginPage.test.tsx` and `SignupPage.test.tsx` (they assert the old page
heading) and `.specify/feature.json` (written by the create script). `apps/api/.env.example` was
already changed before this work and is not part of it.
