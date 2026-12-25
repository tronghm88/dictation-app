# Tasks: Google Sign-In and one sign-in page

## 1. Red

- [x] 1.1 Failing api test for the google-sign-in requirements: `apps/api/test/integration/google-auth.spec.ts`
- [x] 1.2 Failing api test for admin access, seed and `isAdmin`: `apps/api/test/integration/single-sign-in.spec.ts`; update `admin-auth.spec.ts` (admin password now works on `/auth/login`)
- [x] 1.3 Failing web tests: `LoginPage.test.tsx`, `app/layout/AdminButton.test.tsx`; replace `AdminLoginPage.test.tsx` with `RequireAdmin.test.tsx`
- [x] 1.4 e2e scenario `apps/web/tests/e2e/google-signin.spec.ts` tagged `@fast-20261225-074000`; update `signup-admin.spec.ts`

## 2. Build

- [x] 2.1 `packages/contracts/openapi.yaml` — `POST /auth/google`, `Meta.googleClientId`, `MyRole.isAdmin`
- [x] 2.2 api: migration `users.google_sub`, config, Google verifier, admin sessions module and seeder, auth service/controller, meta, role; 1.1, 1.2 pass
- [x] 2.3 web: Google button, sign-in page, admin button, route guard, sign-out, remove `AdminLoginPage`; 1.3, 1.4 pass
- [x] 2.4 `apps/api/README.md` — new variables and the Google setup

## 3. Verify

- [x] 3.1 Full unit, contract and integration suites; lint and typecheck clean
- [x] 3.2 e2e suite green
- [x] 3.3 Changed files compared with design.md by `git status` (the code index covers the main checkout, not this worktree, so `detect_changes` was not run)
- [x] 3.4 Fresh-context security review of the diff; findings fixed or recorded in design.md

## 4. Writeback

- [x] 4.1 Apply every requirement to `specs/003-sign-up-user-admin/spec.md`, dated, citing #20261225-074000
- [x] 4.2 No `test-cases.md` exists for spec 003: nothing to update
- [x] 4.3 Re-read spec 003 for leftover assertions of the old behaviour
- [x] 4.4 Amend the constitution (Principle III, 8.0.0) — approved by the project owner on 2026-12-25

## 5. Close

- [x] 5.1 `/speckit-execute-tests`: spec 003 has no `test-cases.md` and no tracker story; not run
- [x] 5.2 Merge request draft: below; no request opened: the owner asked for a direct merge into local `main` (2026-12-25), not pushed
- [x] 5.3 No tracker item to move to Resolved

## 6. Scope change: one account table (2026-12-25)

- [x] 6.1 Red: `single-sign-in.spec.ts` and `one-account-migration.spec.ts` rewritten for `users.role`; `UsersPage` admin row
- [x] 6.2 Migration `20261225090000_one_account_table`; API, contract and web changes
- [x] 6.3 Old tests that used `is_moderator` or the `admins` table updated
- [x] 6.4 API, web and e2e suites, lint, typecheck, build
- [x] 6.5 Migration rehearsed on a copy of the local database; schema and migrations match
- [x] 6.6 Fresh-context security review of the scope change; worker finding fixed, one finding left to the owner
- [x] 6.7 Constitution, spec 003, README, this folder
- [x] 6.8 Apply to the local database (2026-12-25, with the merge the owner asked for): backup taken, both migrations applied, row counts unchanged apart from `admins`, `admin_sessions` and `_prisma_migrations`; API and web rebuilt and restarted

## Evidence

**Red** (before the production code): api — 20 of 20 new tests failed, e.g. `Expected: 200
Received: 404` (no `/auth/google`), `Expected: true Received: undefined` (`isAdmin`). Web — 14 new
tests failed, e.g. `Unable to find role="button" and name "Đăng nhập bằng Google"`, `Unable to find
role="link" and name "Quản trị"`; the two "no button" cases passed already. The e2e scenario was
written before the build but first run after it. Review fixes: 5 api and 1 web tests failed first
(e.g. `Expected: 401 Received: 200`, `Received array: ["!"]`); "two first sign-ins at once" passed
before its fix, so it does not prove the race was there.

**Scope change, one account table** (on `main` at e8fe42f after a rebase): red first — 14 new api
tests and 1 web test failed on their assertions, then 3 more for the worker finding (the column
`users.role` was added before the red run so the tests could reach their assertions). Green: api
1579/1579 · web 817/817 · e2e 37/37 · lint, typecheck, build clean. Migration rehearsed on a copy
of the local database: the account is admin, its library worker stays, no schema drift.

**Green before the scope change** (on `main` at 26fe1e3): api 1570/1570 (125 suites) · web 811/811 · grading and timeline
pass · e2e 37/37 · lint and typecheck clean · api and web build.

**Not verified**: a real Google sign-in (no client ID; Google is stubbed in every test), the host
nginx headers, and the migration on production data.

**Security review**: no path to admin rights for a non-admin. Fixed: sign-out with an expired token
(high); timing of accounts without a password, disabled admin account keeping its password, password
reset keeping the Google link (medium); new accounts for non-Google-run addresses, creation races,
audit of refused Google sign-ins (low). Recorded as follow-ups in design.md: parallel-request
rate-limit gap (older), wrong `ADMIN_EMAIL`.

## Merge request draft

**Title**: feat(auth): Google sign-in and one sign-in page for learners and admins (fast 20261225-074000)

- Requirements: `specs/fast/20261225-074000-google-signin-single-login/specs/`
- **BREAKING**: the admin sign-in page is removed; `/admin/login` leads to `/login`.
- **BREAKING**: `users.role` replaces `users.is_moderator` and the `admins` table. Code older than
  this change cannot run against the migrated database.
- Constitution 8.0.0 (Principle III): approved by the project owner on 2026-12-25.
- **Needs approval at deploy**: migrations `20261225080000_google_sign_in` and
  `20261225090000_one_account_table` (**not reversible: back up first**).
- New variables: `GOOGLE_CLIENT_ID`, `ADMIN_EMAIL`. New direct dependency: `google-auth-library`.
- Red → green: `google-auth.spec.ts`, `single-sign-in.spec.ts`, `password.spec.ts`,
  `LoginPage.test.tsx`, `RequireAdmin.test.tsx`, `AdminButton.test.tsx`, `AuthContext.test.tsx`,
  `google-signin.spec.ts`.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_01SDh6xbSk2pmL4pwfiEMsvY
