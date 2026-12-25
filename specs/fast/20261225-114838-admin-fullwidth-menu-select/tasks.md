# Tasks: Admin pages use the full width; user row actions in one menu; styled select boxes

## 1. Red

- [x] 1.1 Failing tests for the action menu (opens, first item focused, arrows, Esc returns focus, closes after an action): `apps/web/src/admin/ui/ActionMenu.test.tsx`
- [x] 1.2 Failing test "row actions of a user in a menu" + "pending keeps Duyệt visible": `apps/web/src/admin/UsersPage.test.tsx`
- [x] 1.3 Full width and select style are CSS only (not measurable in jsdom): verified by screenshots in group 3 (see Evidence)

## 2. Build

- [x] 2.1 `AdminLayout.module.css` — remove the 1280px cap
- [x] 2.2 `ui/admin-theme.css` — select style (light, dark, hover, focus, disabled, multiple)
- [x] 2.3 `ui/ActionMenu.tsx` + styles in `ui/ui.module.css`, `more` icon in `ui/Icon.tsx`
- [x] 2.4 `UsersPage.tsx` / `.module.css` — row actions in the menu; sticky 300px actions column removed
- [x] 2.5 Update the tests that click row actions (`UsersPage.test.tsx`, e2e `signup-admin.spec.ts`) to open the menu first; asserted results unchanged

## 3. Verify

- [x] 3.1 Full web unit suite, typecheck, lint, build green
- [x] 3.2 Admin e2e (`signup-admin`, `master-library`) green
- [x] 3.3 Changed files inside design.md's Predicted files; screenshots 1920px/1440px light and dark, 390px

## 4. Writeback

- [x] 4.1 spec 003 FR-054 rewritten in place with `(changed 2026-12-25, #20261225-114838; was: "…")`; FR-055 (select) added
- [x] 4.2 spec 003 has no `test-cases.md` — nothing to update
- [x] 4.3 MASTER.md updated (layout width, Select, Action menu)

## 5. Close

- [x] 5.1 `/speckit-execute-tests`: not run — no tracker story, no `test-cases.md`
- [ ] 5.2 Merge into `main` locally as the owner asked before; human review before any push or deploy
- [x] 5.3 No tracker item to move

## Evidence

**Red (before production code):**
- 1.1 `ui/ActionMenu.test.tsx` (stub component) — 3 failed: `expect(element).toHaveAttribute("aria-expanded", "false")` (×2), `expect(element).toHaveFocus()`.
- 1.2 `UsersPage.test.tsx` "row actions in a menu" — 2 failed: `Unable to find an accessible element with the role "button" and name "Thao tác cho bob@example.com"`; `expect(element).not.toBeInTheDocument()` ("Từ chối anna@…" still in the row).

**Green:** admin 16 files / 141 tests; full web suite 806 tests — 805 passed + 1 flaky failure in `src/features/reports/ReportsPage.test.tsx` ("filters by scope and keeps the filter in the address"), a learner page not touched by this change; it failed about 1 run in 4 and passed 5 runs in a row when run alone (follow-up). `tsc -b`, `eslint .` clean; `vite build` OK.
- 2.5 Test updates: 25 row-action queries in `UsersPage.test.tsx` now go through `rowAction()` / `opened()` (open the row menu first); every asserted result is unchanged. e2e `signup-admin.spec.ts` opens "Thao tác cho anna@example.com" before "Khóa".
- 3.2 e2e `signup-admin`, `master-library`, `playlist-import` (stubbed backend, `E2E_BASE_URL=http://localhost:5199`): 12/12 passed.
- 1.3 / 3.3 Screenshots (`tools/shot.mjs`, new `--click=` option): users 1920px (cards and table reach the right edge), library 1920px, users 1440px light with the menu open, dark with the menu open on a pending row, dark select. Found and fixed during the check: the open menu was drawn under the sticky "Thao tác" cells of the rows below (each sticky cell is its own layer) → the cell with the open menu is lifted (`:has([aria-expanded='true'])`).
- Changed files: inside design.md's Predicted files, plus `specs/fast/20261220-192028-admin-design-system/tools/shot.mjs` (screenshot tool, `--click=` option).
