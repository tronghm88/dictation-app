# Design: Admin pages use the full width; user row actions in one menu; styled select boxes

## Code Context

`trace_path` does not resolve the lazily loaded admin components (see fast 20261220-192028); hand-traced with grep (UNVERIFIED by the graph).

| Symbol | depth-1 (will break: update) | depth-2 (should test) | Pattern to follow |
|---|---|---|---|
| `.main` in `AdminLayout.module.css` | every admin page | page screenshots | — |
| select styles in `ui/admin-theme.css` | 7 selects with `className="input"` (MetaFields ×2, UsersPage, ImportsPage, SuggestionsPage, ImportPage, LibraryPage) and the editor's selects inside the admin area | their page tests (no behaviour change) | `.input` rules in admin-theme.css |
| `UsersPage` row actions | `UsersPage.test.tsx` (row-action queries), `tests/e2e/signup-admin.spec.ts` ("Khóa anna@…") | spec 003 US4/US6/US7 flows | WAI-ARIA disclosure pattern (button + `aria-expanded` + `aria-controls`) |

**Predicted files**: `apps/web/src/admin/AdminLayout.module.css`, `apps/web/src/admin/ui/admin-theme.css`, `apps/web/src/admin/ui/ActionMenu.tsx`, `apps/web/src/admin/ui/ActionMenu.test.tsx`, `apps/web/src/admin/ui/ui.module.css`, `apps/web/src/admin/ui/Icon.tsx`, `apps/web/src/admin/UsersPage.tsx`, `apps/web/src/admin/UsersPage.module.css`, `apps/web/src/admin/UsersPage.test.tsx`, `apps/web/tests/e2e/signup-admin.spec.ts`, `design-system/dictation-admin/MASTER.md`, `specs/003-sign-up-user-admin/spec.md`, `specs/fast/20261225-114838-admin-fullwidth-menu-select/**`

**Risk**: LOW — styling plus one interaction change on one page; tests that click row actions must open the menu first (test updates are expected, the asserted results stay the same).

## Decisions

| Decision | Why | Rejected |
|---|---|---|
| Disclosure (button + list of buttons), not ARIA `role="menu"` | Simple, robust keyboard behaviour (Tab, arrows, Esc); actions stay real buttons with the same names | Full ARIA menu: needs roving focus and type-ahead; more code for 4–7 items |
| Menu panel `position: fixed` from the trigger's position | The table scrolls inside `ui.tableWrap` (overflow), which would clip an absolute panel | Portal to `body` (loses the admin theme tokens); native `popover` (not in jsdom tests) |
| "Duyệt" stays visible for pending accounts | Approving sign-ups is the main task of the page (spec 003 US4) | Everything in the menu: one more click for the most common action |
| Full width by removing the 1280px cap | Owner's request; form fields keep their own max widths, so lines stay readable | A larger cap (e.g. 1600px) |
