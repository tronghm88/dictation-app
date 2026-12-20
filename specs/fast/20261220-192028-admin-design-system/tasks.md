# Tasks: Admin area follows the admin design system

## 1. Red

- [x] 1.1 Failing tests for "Admin shell with sidebar navigation" and "Admin light and dark theme": `apps/web/src/admin/AdminLayout.test.tsx`
- [x] 1.2 Failing test for "Status with icon and text": `apps/web/src/admin/ui/StatusBadge.test.tsx`
- [ ] 1.3 Page agents: one failing test each for their page layout (page header h1 + status badges with icon where the page has a status)
- [ ] 1.4 e2e: the existing admin e2e specs (`tests/e2e/signup-admin.spec.ts`, `master-library.spec.ts`) stub the backend; they are the regression check. No new e2e scenario: the new requirements are covered by component tests

## 2. Build

- [x] 2.1 Foundation: fonts, admin theme tokens, `Icon`, `StatusBadge`, `PageHeader`, shared styles, `AdminRoot` theme root, `AdminLayout` shell
- [ ] 2.2 Agent users: `UsersPage`
- [ ] 2.3 Agent library: `LibraryPage`, `LibraryLessonPage`, `MetaFields`, `LevelSuggestion`
- [ ] 2.4 Agent suggestions/categories: `SuggestionsPage`, `SuggestionPage`, `CategoriesPage`
- [ ] 2.5 Agent login/editor/reports: `AdminLoginPage`, `AdminReportsPage`, `AdminEditorPage`
- [ ] 2.6 Merge each agent branch into `main`, resolve conflicts

## 3. Verify

- [ ] 3.1 Full web unit suite, typecheck, lint and build green on `main` after the last merge
- [ ] 3.2 Run the admin e2e specs (`signup-admin`, `master-library`) on `main` after the last merge
- [ ] 3.3 `detect_changes` / `git diff --stat` inside design.md's Predicted files

## 4. Writeback

- [ ] 4.1 Add the admin-ui requirements to `specs/003-sign-up-user-admin/spec.md`, dated, citing #20261220-192028
- [ ] 4.2 No `test-cases.md` for spec 003 (none exists) — nothing to update
- [ ] 4.3 Re-read spec 003 for statements about the old top navigation

## 5. Close

- [ ] 5.1 `/speckit-execute-tests`: not run — no tracker story and no `test-cases.md`
- [ ] 5.2 Merge request: the owner asked to merge into `main` locally; human review of the merged diff is still required before any push or deploy
- [ ] 5.3 No tracker item to move

## Evidence

**Red (2026-12-20, before production code):**
- 1.1 `AdminLayout.test.tsx` — 3 failed: `Unable to find role="complementary" and name "Thanh bên quản trị"` (×2), `Unable to find role="button" and name "Thu gọn thanh bên"`.
- 1.2 `ui/StatusBadge.test.tsx` — 4 failed on `expect(element).toHaveAttribute("data-tone", "success")` (stub component without tone or icon).

**Green after 2.1 (foundation):** `vitest run src/admin` 11 files / 87 tests passed; full web suite 53 files / 596 tests passed; `tsc -b`, `eslint src/admin` clean; `vite build` OK (the chunk-size warning existed before this change).

**Visual check:** `tools/shot.mjs` (Playwright Chromium + stubbed backend) — users page in light, dark and 390px width: shell, sidebar, topbar and theme correct; page bodies still in the old layout (agents' work).
