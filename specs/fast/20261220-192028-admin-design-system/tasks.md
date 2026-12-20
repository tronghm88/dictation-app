# Tasks: Admin area follows the admin design system

## 1. Red

- [x] 1.1 Failing tests for "Admin shell with sidebar navigation" and "Admin light and dark theme": `apps/web/src/admin/AdminLayout.test.tsx`
- [x] 1.2 Failing test for "Status with icon and text": `apps/web/src/admin/ui/StatusBadge.test.tsx`
- [x] 1.3 Page agents: one failing test each for their page layout (page header h1 + status badges with icon where the page has a status)
- [x] 1.4 e2e: the existing admin e2e specs (`tests/e2e/signup-admin.spec.ts`, `master-library.spec.ts`) stub the backend; they are the regression check. No new e2e scenario: the new requirements are covered by component tests

## 2. Build

- [x] 2.1 Foundation: fonts, admin theme tokens, `Icon`, `StatusBadge`, `PageHeader`, shared styles, `AdminRoot` theme root, `AdminLayout` shell
- [x] 2.2 Agent users: `UsersPage`
- [x] 2.3 Agent library: `LibraryPage`, `LibraryLessonPage`, `MetaFields`, `LevelSuggestion`
- [x] 2.4 Agent suggestions/categories: `SuggestionsPage`, `SuggestionPage`, `CategoriesPage`
- [x] 2.5 Agent login/editor/reports: `AdminLoginPage`, `AdminReportsPage`, `AdminEditorPage`
- [x] 2.6 Merge each agent branch into `main`, resolve conflicts

## 3. Verify

- [x] 3.1 Full web unit suite, typecheck, lint and build green on `main` after the last merge
- [x] 3.2 Run the admin e2e specs (`signup-admin`, `master-library`) on `main` after the last merge
- [x] 3.3 `detect_changes` / `git diff --stat` inside design.md's Predicted files

## 4. Writeback

- [x] 4.1 Add the admin-ui requirements to `specs/003-sign-up-user-admin/spec.md`, dated, citing #20261220-192028
- [x] 4.2 No `test-cases.md` for spec 003 (none exists) — nothing to update
- [x] 4.3 Re-read spec 003 for statements about the old top navigation

## 5. Close

- [x] 5.1 `/speckit-execute-tests`: not run — no tracker story and no `test-cases.md`
- [ ] 5.2 Merge request: the owner asked to merge into `main` locally (done, not pushed). OPEN: a person must review the merged diff (`git diff a129784..f24daf6`) before any push or deploy
- [x] 5.3 No tracker item to move

## Evidence

**Red (2026-12-20, before production code):**
- 1.1 `AdminLayout.test.tsx` — 3 failed: `Unable to find role="complementary" and name "Thanh bên quản trị"` (×2), `Unable to find role="button" and name "Thu gọn thanh bên"`.
- 1.2 `ui/StatusBadge.test.tsx` — 4 failed on `expect(element).toHaveAttribute("data-tone", "success")` (stub component without tone or icon).

**Green after 2.1 (foundation):** `vitest run src/admin` 11 files / 87 tests passed; full web suite 53 files / 596 tests passed; `tsc -b`, `eslint src/admin` clean; `vite build` OK (the chunk-size warning existed before this change).

**Visual check:** `tools/shot.mjs` (Playwright Chromium + stubbed backend) — users page in light, dark and 390px width: shell, sidebar, topbar and theme correct; page bodies still in the old layout (agents' work).

**Page agents (each in its own git worktree, red → build → verify, then merged into `main` with `--no-ff`; no conflicts):**

| Agent | Branch / commit | Red failure (before build) | Result |
|---|---|---|---|
| login/editor/reports | `worktree-agent-a2098e270910a085c` @ `966d7c5` → merge `6e43fce` | `expect(received).toBeInTheDocument()` (brand missing); `expected +0 to be truthy` (error under fields) | 89/89 admin tests |
| suggestions/categories | `worktree-agent-a92c7c48d5b895d43` @ `0927186` → merge `d50459c` | `toHaveAttribute("data-tone", "warning")`; `…("data-tone", "success")`; `expected null not to be null` (icons on move buttons) | 90/90 |
| library | `worktree-agent-ada87dce7b3002103` @ `615d0b9` → merge `e4ba910` | `toHaveAttribute("data-tone", "success") … Received: null`; `expected '_main_…' to match /pageHeadText/` | 89/89 |
| users | `worktree-agent-ac69a9aa34e934ecb` @ `a88ce97` → merge `3c3271b` | `toHaveAttribute("data-tone", "warning")`; `… to match /pageHead/`; `… to match /brand-pink/` | 90/90 |

**Follow-up on shared files (lead, `f24daf6`):** editor overflow found by the login/editor agent (editor needs ~1216px, sidebar open left ~1144px at 1440px) → sidebar starts collapsed in the editor. Red: `toHaveAttribute("aria-expanded", "false")` failed; then green. Also `ui.num` alignment in tables and `ui.iconButton`, reported by two agents.

**Verify on `main` @ `f24daf6`:** full web suite 53 files / 607 tests passed; `tsc -b`, `eslint .` clean; `vite build` OK. e2e `signup-admin.spec.ts` + `master-library.spec.ts` (stubbed backend, `E2E_BASE_URL=http://localhost:5199`): 10/10 passed. Changed files (`git diff --name-only a129784..HEAD`): all inside `apps/web/src/admin/**`, the font deps (`package.json`, lock), spec 003, the constitution and `design-system/**` — as predicted; extra: `MetaFields.module.css` (library agent, page module). No file in `src/app/**` or `src/features/**` changed: the learner app is untouched.

**Visual check (final, `main`, real fonts):** users (light), library (dark), suggestions (light), categories (390px), editor (1440px, sidebar collapsed) — clean.

**Writeback:** spec 003 FR-051..FR-054 (`0ddbd55`). Spec 003 has no `test-cases.md`; no statement about the old top navigation was found.

**Known follow-ups (not done, need decisions or shared `features/**` changes):**
1. Shared editor/reports components (`features/lesson-editor`): count chips ("2 báo cáo", "1 báo cáo") and "Đang dùng" have colour without icon (MASTER §2.3). They are also used by moderators, so the change belongs to spec 005.
2. Users page: nine columns do not fit next to the open sidebar at 1440px; Thư viện/Moderator/quota columns scroll under a sticky actions column. A grouped "more actions" menu would need a test/behaviour decision.
3. Dialogs in Users/Suggestion pages are `div role="dialog"` without focus trap or Esc (as before). MASTER §5 asks for both — behaviour change, separate fast change.
4. Categories delete has no confirmation step (as before).
