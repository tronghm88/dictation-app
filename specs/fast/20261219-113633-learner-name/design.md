# Design: Learner name

## Code Context

From `trace_path(direction: "inbound", depth: 2)` on the code graph. The graph does not record
NestJS controller → service calls (dependency injection) or React route → page links, so those
rows were added by reading the code (marked *read*).

| Symbol | depth-1 (will break: update) | depth-2 (should test) | Pattern to follow |
|---|---|---|---|
| `AuthService.signup` | `AuthController.signup` (*read*) | `POST /auth/signup` — `test/integration/signup.spec.ts`, e2e `signup-admin.spec.ts` | the raw `INSERT … ON CONFLICT (email) DO NOTHING` already there; add one column |
| `SIGNUP_SCHEMA` / `trimEmail` (auth.controller.ts) | `AuthController.signup` | `signup.spec.ts` | `trimEmail` → trim `name` too before `validateBody` |
| `SettingsService.get` / `setLocale` / `toDto` | `toDto` ← `get`, `setLocale` (graph); `SettingsController.get/update` (*read*) | `test/integration/my-settings.spec.ts`; web `LanguagePage` (reads `MySettings`) | `setLocale` single-statement update; add `setName` |
| `admin-users.service.ts toDto` / `FIELDS` / `Row` | `list`, `setDailyQuota`, `setLibraryAccess`, `transition` (graph) | `test/integration/admin-users.spec.ts`, web `UsersPage.test.tsx` | `libraryAccess` field added by spec 004 |
| `AdminUsersService.list` (search `q`) | `AdminUsersController.list` (*read*) | `admin-users.spec.ts` | `email ILIKE ${likePattern(q)}` → `(email ILIKE … OR display_name ILIKE …)` |
| `SignupPage` | route `/signup` (*read*) | `SignupPage.test.tsx`, e2e | existing email field + `MESSAGES` + `serverFieldErrors` |
| `SettingsLayout` / routes | `routes.tsx` settings children (*read*) | `LanguagePage.test.tsx` | `LanguagePage` (query `mySettingsQueryKey`, mutation scope `my-settings`) |
| `AppLayout` header | every learner route | `AppLayout.test.tsx` | `useQuery` on `limitsQueryKey` in the same component |
| `UsersPage` table / search label | admin route | `UsersPage.test.tsx` | existing Email column |

**Predicted files**:

- `apps/api/prisma/schema.prisma`, `apps/api/prisma/migrations/20261219120000_learner_name/migration.sql`
- `apps/api/src/common/name.ts` (new: the rule, shared by sign-up and settings)
- `apps/api/src/auth/auth.controller.ts`, `apps/api/src/auth/auth.service.ts`
- `apps/api/src/settings/settings.controller.ts`, `apps/api/src/settings/settings.service.ts`
- `apps/api/src/admin/admin-users.service.ts`
- `apps/api/test/integration/signup.spec.ts`, `apps/api/test/integration/my-settings.spec.ts`, `apps/api/test/integration/admin-users.spec.ts`
- `apps/api/test/**` helpers that create users through sign-up, if any need `name`
- `packages/contracts/openapi.yaml`, `packages/contracts/src/generated/public-api.ts`
- `apps/web/src/features/signup/SignupPage.tsx`, `SignupPage.test.tsx`
- `apps/web/src/features/settings/ProfilePage.tsx` (new), `ProfilePage.test.tsx` (new), `SettingsLayout.tsx`, `apps/web/src/app/routes.tsx`
- `apps/web/src/app/layout/AppLayout.tsx`, `AppLayout.module.css`, `AppLayout.test.tsx`
- `apps/web/src/admin/UsersPage.tsx`, `UsersPage.test.tsx`
- `apps/web/src/features/name.ts` (new: the same rule for the form) — or inside `SignupPage.tsx` if only one place needs it
- `apps/web/tests/e2e/signup-admin.spec.ts`
- `specs/003-sign-up-user-admin/spec.md`, `specs/003-sign-up-user-admin/contracts/ui-text.md` (writeback)

**Risk**: MEDIUM — a database migration (additive, nullable column, no backfill) and a breaking
change to the `POST /auth/signup` body. The only client of that endpoint is the web app in this
repo, which ships in the same release, so no outside client breaks. No change to auth, sessions,
or worker payloads.

## Decisions

- **Column `display_name varchar(30) NULL`, not `name`.** The requester said "not really full
  name"; `display_name` says what it is. Nullable because existing and `seed:user` accounts have
  none; the "required" rule lives at sign-up and in Settings, not as a DB constraint. A DB `CHECK`
  on the pattern was rejected: the api validates, and a CHECK would make a later rule change a
  migration.
- **Name goes through `GET/PATCH /me/settings`**, not a new `/me/profile` endpoint. The web
  already loads `/me/settings` and caches it under `mySettingsQueryKey`, so the header and the
  new tab reuse one query. `PATCH` changes from "requires `locale`" to "at least one of `locale`,
  `name`" (`minProperties: 1`); existing `{ locale }` calls keep working.
- **Pattern** `^[A-Za-z0-9]+( [A-Za-z0-9]+)*$`, `maxLength: 30`, after trim. Two spaces in a row
  are refused rather than silently collapsed, so what is stored is exactly what was typed (minus
  outer spaces).
- **`seed:user` does not ask for a name.** It is an operator command (FR-050); the learner sets
  the name in Settings. Out of scope here.
