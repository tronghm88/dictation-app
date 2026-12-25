# Proposal: Google Sign-In and one sign-in page for learners and admins

## Fast change

- **Work item**: #20261225-074000 — "apply Google Signin to my page … they can use same sign in page" · requested by the project owner (no tracker item; request typed in `/speckit-fast`)
- **Branch**: `fast/20261225-074000-google-signin-single-login`
- **Owning spec**: `specs/003-sign-up-user-admin/spec.md` (sign-up, admin sign-in, User Stories 1, 3, 8) — found from the area: learner and admin authentication belong to spec 003.

> The person who ran `/speckit-fast` chose this flow. These files are the contract the merge
> request is reviewed against, with the tests and the code; the merge request is the one approval.

## Why

In the owner's words: "instead of separate learner sign-in page with admin sign-in page, I want
they can use same sign in page … if I use the admin email to sign in, I am both learner and admin …
we don't need the sign-in page for admin anymore. The admin account is seeded when the application
is deployed to production."

## Decisions taken by the owner (2026-12-25)

1. Keep email + password **and** add Google.
2. A new Google user is **active at once** (no admin approval).
3. Admin access still ends after 30 minutes idle or 8 hours.

## What Changes

- "Sign in with Google" on the sign-in page, on only when `GOOGLE_CLIENT_ID` is set.
- A new Google user gets an active account after accepting the data note. This is open only while
  `SIGNUP_ENABLED=true` (the existing sign-up switch, off by default; constitution: features that
  let other people in ship switched off).
- One sign-in page. An admin who signs in there (verified Google email, or the admin password) gets
  the learner session and the admin session. **BREAKING**: the admin sign-in page is removed.
- A "Quản trị" (admin) button at the top right for admin accounts.
- The api creates the admin account at start-up from `ADMIN_EMAIL`.
- Signing out ends both sessions.

## Capabilities

- `google-sign-in`: added — sign in and sign up with a Google account.
- `single-sign-in-admin-access`: modified — one sign-in page, admin button, admin seed.

## Impact

- api: `AuthController`/`AuthService`, new Google token verifier, admin session issuing and admin
  seeding, `/me/role` (`isAdmin`), `/meta` (`googleClientId`), config.
- Database: new nullable column `users.google_sub` (migration). **Applying it in production needs a
  person's approval** (constitution).
- web: sign-in page, header, admin layout, admin route guard; `AdminLoginPage` removed.
- New dependency: `google-auth-library` (api). The web loads Google's script
  `https://accounts.google.com/gsi/client` on the sign-in page.
- **Constitution Principle III changes** (admin/learner credential separation). Approved by
  the project owner on 2026-12-25 (version 8.0.0).

## Scope change, 2026-12-25

The owner asked for one table and one account instead of two records with the same email, and
chose a single role column (`learner` / `moderator` / `admin`) over two flags. `users.role` replaces
`users.is_moderator` and the `admins` table. **BREAKING**: the migration is not reversible, and
`AdminUser` gains `isAdmin`. Where the earlier sections say "two records" or "admin email", read
"one account with the role `admin`".
