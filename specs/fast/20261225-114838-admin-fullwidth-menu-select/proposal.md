# Proposal: Admin pages use the full width; user row actions in one menu; styled select boxes

## Fast change

- **Work item**: #20261225-114838 — "Admin UI: full-width container, row actions as a menu on the user page, select boxes in the design system" · requested by the project owner (chat, 2026-12-25; no tracker item)
- **Branch**: `fast/20261225-114838-admin-fullwidth-menu-select`
- **Owning spec**: `specs/003-sign-up-user-admin/spec.md` (FR-051..FR-054, admin look and layout; user management US4, US6, US7) — found by `create-bugfix.sh --owner 003`; continues fast change 20261220-192028.

> The person who ran `/speckit-fast` chose this flow. These files are the contract the merge
> request is reviewed against, with the tests and the code; the merge request is the one approval.

## Why

Owner: "each page still has unused space on the right — make the container full width"; "the user page has too many action buttons in each row — collapse them into a menu"; "the select boxes are not styled by the design system yet".

## What Changes

- The admin page area is no longer capped at 1280px: pages use the full width next to the sidebar. Form fields keep their own reasonable widths.
- User page: each row shows "Duyệt" (pending accounts only) and one "Thao tác" button that opens a menu with every other action of the row. Same actions, names, dialogs and results.
- All select boxes in the admin area use the design-system look: token colours, own chevron, hover, focus, disabled, light and dark.
- `design-system/dictation-admin/MASTER.md` updated (layout width, Select and Action menu components).

## Capabilities

- `admin-ui`: FR-054 changed (full width, row-action menu); select style added.

## Impact

- Code: `apps/web/src/admin/AdminLayout.module.css`, `ui/admin-theme.css`, new `ui/ActionMenu.tsx` (+ test, + CSS in `ui/ui.module.css`), `ui/Icon.tsx` (more icon), `UsersPage.tsx` / `.module.css` / `.test.tsx`, e2e `tests/e2e/signup-admin.spec.ts` (opens the menu before "Khóa").
- No API, data or learner-app change.
