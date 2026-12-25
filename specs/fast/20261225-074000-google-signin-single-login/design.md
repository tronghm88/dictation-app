# Design: Google Sign-In and one sign-in page

## Code Context

<!-- Traced by reading the callers with grep: the index covers the main checkout, not this worktree. -->

| Symbol | depth-1 (will break: update) | depth-2 (should test) | Pattern to follow |
|---|---|---|---|
| `AuthService.login` | `AuthController.login` | web `AuthContext.login`, `LoginPage` | `AdminAuthService.login` |
| `AdminAuthService.login` (session creation) | `AdminAuthController.login` | `AdminSessionGuard` users | — |
| `RoleController.get` / `MyRole` | web `useRole` → `AppLayout`, `LessonPage` | moderator tests | — |
| `MetaController.meta` / `Meta` | web `useMeta` → `LoginPage`, `SignupPage`, `WorkersPage` | — | — |
| `AuthContext.logout` | `AppLayout` | — | — |
| `AdminAuthContext.login/logout` | `AdminLoginPage` (removed), `AdminLayout` | admin page tests | — |
| `RequireAdmin` | every `/admin/*` route | admin page tests, e2e | `RequireAuth` |

**Predicted files**:
api — `prisma/schema.prisma`, `prisma/migrations/20261225080000_google_sign_in/migration.sql`,
`src/common/config/config.ts`, `src/meta/meta.controller.ts`, `src/me/role.controller.ts`,
`src/auth/{auth.controller,auth.service,auth.module,google-verifier}.ts`,
`src/admin/{admin-session,admin-session.guard,admin-auth.service,admin-sessions.module,admin-sessions.service,admin-seeder,admin.module,admin-auth.controller}.ts`,
`package.json`, `README.md`, tests.
contracts — `openapi.yaml`.
web — `src/app/{routes.tsx,meta.ts,role.ts,auth/AuthContext.tsx,layout/AppLayout.tsx,layout/AppLayout.module.css}`,
`src/api/{client,types}.ts`, `src/features/settings/{LoginPage,GoogleSignInButton}.tsx`, `settings.module.css`,
`src/features/signup/{SignupPage.tsx,dataNote.ts}`, `src/admin/{AdminAuthContext,AdminLayout,RequireAdmin,index}.ts(x)`,
`src/admin/AdminLoginPage*` (deleted), tests, e2e specs.
root — `package-lock.json`, `.specify/memory/constitution.md`, `specs/003-sign-up-user-admin/spec.md`, this folder.

**Outside the prediction** (and why): `admin-users.service.ts`, `auth/seed-user.ts`,
`auth/password.ts` — fixes from the security review; `tests/e2e/{playlist-import,admin-job-queue}.spec.ts`
— they signed in on the removed admin page (the second arrived from `main` during the work);
`app/auth/AuthContext.test.tsx`, `app/role.test.ts`, `test/googleStub.ts` — tests;
`.specify/feature.json` — written by the workspace script.

**Risk**: HIGH — authentication and admin privilege change.

## Scope change: one account table (2026-12-25)

**Code context** (by grep): `prisma.admin` in `AdminAuthService`, `AdminSessionsService`,
`RoleController`, `seed-admin`, `editor-data`; `is_moderator` in `lesson-access`,
`admin-users.service`; 7 columns that hold an admin id (`audit_events.admin_id`,
`videos.timeline_saved_by_admin_id`, `segment_reports`, `playlist_imports`, `library_suggestions`,
`timeline_versions`, `quiz_question_reports`).

**Decisions**:

- **One `users.role` column** (owner's choice over two flags). An admin does not also get the
  moderator tools on the learner pages (least privilege; the dashboard has them all).
- **The API keeps `isModerator`** (derived) and adds `isAdmin`, so the web and contract change little.
- **Column names with `admin_id` stay**; they now hold a `users.id`.
- **The migration gives a merged account the admin password**, not the learner one: anyone may have
  signed up with the admin's email. `seed:admin` and `ADMIN_EMAIL` follow the same rule.
- **Admin accounts are on the user list** (one table), protected against disable, password and role
  changes there. Library access and quota stay editable.
- **`seed:user` refuses an admin account**: one password, changed only by `seed:admin`.
- The statements above about "admin passwords" and "learner passwords" of one email are replaced:
  there is one password per account.

**Security review of the scope change** (fresh context): no path to the admin role or an admin
session for a non-admin. Fixed: workers paired to an account survived it becoming admin (medium);
now ended unless the operator flagged them shared or library. **Open for the owner**: the first
Google sign-in links to an existing password account and keeps its password, so someone who signed
up with another person's address and was approved by the admin keeps access (medium).

**Residual risks**: the migration is not reversible (back up first); admin-only accounts now count
as users in lists and totals.

## Decisions

- **Admin session is started only at sign-in**, not exchanged later from the learner session. A
  30-day learner session would otherwise mint admin sessions at will and FR-024 would mean nothing.
- **Identify Google users by `sub`**, and trust an email for linking or admin rights only when Google
  is authoritative for it (`@gmail.com`, or `email_verified` with `hd`). Google's guidance.
- **ID token flow** (Google Identity Services button → `POST /api/auth/google`), verified with
  `google-auth-library`. No client secret, no redirect. Rejected: authorization-code flow (needs a
  secret and gives API access we do not use).
- **New Google accounts follow `SIGNUP_ENABLED`.** Rejected: always open — it would let anyone in the
  day the client ID is set, against the constitution's switched-off rule.
- **A Google-only account has password hash `!`** (never verifies), like the library account.
- **`/api/admin/login` stays** (no page uses it): removing it is a follow-up.
- **The admin cookie is set only when the request `Origin` is the web app**, as `/api/admin/login`
  already requires.

## Residual risks

- A password account that was pending under someone else's control and was **approved by an admin**
  before the real owner first used Google keeps that password. This risk exists today with
  password sign-up.
- Active-at-once Google accounts can use the shared worker and, if enabled, paid AI reports.
- The sign-in rate limit counts an attempt after the password check, so a burst of parallel
  requests gets more than 5 guesses. This is older than this change and now also reaches the admin
  password. Follow-up.
- A wrong `ADMIN_EMAIL` creates an admin for whoever owns that address, and changing the variable
  does not remove it. Check `SELECT email FROM users WHERE role = 'admin'` before setting `GOOGLE_CLIENT_ID` in production.
- The host nginx is not in this repository: a Content-Security-Policy there must allow
  `https://accounts.google.com/gsi/`.
