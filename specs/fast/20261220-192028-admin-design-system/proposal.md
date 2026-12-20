# Proposal: Admin area follows the admin design system

## Fast change

- **Work item**: #20261220-192028 — "Apply a modern UI/UX administration template to all admin pages" · requested by the project owner (chat, 2026-12-20; no tracker item)
- **Branch**: `fast/20261220-192028-admin-design-system`
- **Owning spec**: `specs/003-sign-up-user-admin/spec.md` (the admin area and its layout, US3–US7) — found by `create-bugfix.sh --owner 003`; spec 004 (library pages) and 005 (editor, reports) own the page contents, which keep their behaviour.

> The person who ran `/speckit-fast` chose this flow. These files are the contract the merge
> request is reviewed against, with the tests and the code; the merge request is the one approval.

## Why

The owner asked for "a modern UI/UX administration template" for the admin area, using the
WGSN × Coloro 2027 colours (Luminous Blue with Energy Orange, Pop Pink, Clay and Meadowland
Green), while red and green keep showing errors and success.

## What Changes

- New admin design system: `design-system/dictation-admin/MASTER.md` + `preview.html`;
  constitution v6.1.0 section "Administration UI" makes it binding (separate commit).
- Admin shell: top navigation bar → sidebar (collapsible) + topbar (breadcrumb, theme switch,
  admin email). Same links, texts and report badge.
- Admin theme: brand palette, self-hosted fonts (Be Vietnam Pro, Inter, Fira Code), light by
  default, dark mode remembered on the device.
- Status shown with icon + text in semantic colours on admin pages.
- Every admin page laid out with the design system (page header, cards, toolbar, tables, dialogs).
- No behaviour, API, route, text or permission changes. The learner app is unchanged.

## Capabilities

- `admin-ui`: look and layout of the admin area (added requirements).

## Impact

- Code: `apps/web/src/admin/**` only (+ new font dependencies in `apps/web/package.json`).
- Dependencies: `@fontsource/be-vietnam-pro`, `@fontsource-variable/inter`, `@fontsource/fira-code`
  (OFL-1.1, static files, loaded only in the admin chunk).
- The shared lesson editor and reports view (`features/lesson-editor`) are not restyled; inside
  the admin area they take the admin colour tokens.
- No API, database or worker change.
