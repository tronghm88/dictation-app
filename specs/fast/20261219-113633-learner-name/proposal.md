# Proposal: Learner name

## Fast change

- **Work item**: #20261219-113633 — "i want to allow users has a name, it's not really fullname, users can enter any name, allow alphanumberic only" · requested by the product owner (inline request, no tracker item)
- **Branch**: `fast/20261219-113633-learner-name`
- **Owning spec**: `specs/003-sign-up-user-admin/spec.md` — the sign-up form (FR-002), the user management page (FR-030, FR-031) and the Learner account entity live there; found by searching the spec corpus for the sign-up form and the admin user list.

> The person who ran `/speckit-fast` chose this flow. These files are the contract the merge
> request is reviewed against, with the tests and the code; the merge request is the one approval.

## Why

The requester wants each learner to have a name. In their words: "it's not really fullname, users
can enter any name, allow alphanumeric only". The request gives no further reason.

Decisions taken with the requester on 2026-12-19:

- The name is asked on the sign-up form (required) and can be changed later in Settings.
- Allowed: ASCII letters, digits and single spaces between words; 1–30 characters after leading and
  trailing spaces are removed.
- The name is shown in the learner's app header and on the admin user list (with search by name).

## What Changes

- Sign-up form: new required **Tên** (name) field. **BREAKING** for API clients:
  `POST /auth/signup` now requires `name`.
- Settings: new **Hồ sơ** (profile) tab where the learner sees and changes their name.
- App header: shows "Xin chào, <name>" when the learner has a name.
- Admin user list: new **Tên** column; the search box matches part of the email or of the name.
- Database: new nullable column `users.display_name`. Existing accounts and accounts made by
  `seed:user` have no name until the learner sets one in Settings.

## Capabilities

- `learner-name`: the name rule, asking for it at sign-up (changes FR-002), changing it in
  Settings, showing it in the header, and the admin list column and search (changes FR-030, FR-031).

## Impact

- API: `POST /auth/signup`, `GET/PATCH /me/settings`, `GET /admin/users` (and every admin
  endpoint that returns `AdminUser`); `packages/contracts/openapi.yaml` and generated types.
- DB: one Prisma migration adding `users.display_name varchar(30) NULL`.
- Web: sign-up page, settings (new tab + route), app header, admin users page.
- Not changed: work sent to workers carries no name (FR-042 still holds); audit records do not
  store the name.
