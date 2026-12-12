# Research: Sign-Up and Admin User Management

Phase 0 of [plan.md](./plan.md). Each item: Decision, Rationale, Alternatives considered,
Existing code. Base decisions of spec 001 (research R5 auth, R6 job queue) stay unless stated.

## R1. Release lock for phase B — Chosen

- **Decision**: two switches in the api environment, both **off** by default:
  - `SIGNUP_ENABLED` (default `false`): when off, `POST /api/auth/signup` answers
    `404 signup_closed`, and the web sign-up page shows "Sign-up is closed".
  - `SHARED_WORKER_ENABLED` (default `false`): when off, a device marked shared behaves like a
    normal device (claims only its own account's jobs).
  A public `GET /api/meta` returns `{ signupEnabled, sharedWorkerEnabled }`, so the web app
  shows or hides the sign-up link and the shared-worker note. The admin dashboard, the learner
  status checks, `seed:user` and `seed:admin` are always on: they are safe in phase A.
- **Rationale**: constitution 4.0.0 workflow gate ("multi-user features MUST ship switched off
  by configuration") and the owner's decision "Build, release locked". Turning them on is a
  configuration change, not a deploy.
- **Alternatives considered**: a long-lived feature branch (merge pain, no testing on main);
  a database flag set from the admin page (an admin could open phase B without the operator).
- **Existing code**: `apps/api/src/common/config/config.ts` (`AppConfig`, env parsing with
  `int(...)`, `bool(...)`-style helpers); `apps/api/test/unit/config.spec.ts`.

## R2. Learner account status and where it is checked — Chosen

- **Decision**: `users.status` enum `pending | active | disabled` (existing rows → `active`).
  Checks:

  | Place | Check | Result when not active |
  |---|---|---|
  | `POST /auth/login` | after the password is verified | `403 account_pending` / `403 account_disabled` (wrong password still gives `401 invalid_credentials`) |
  | `POST /auth/refresh` | user of the refresh token | `401 invalid_refresh_token` (and the web shows the sign-in page) |
  | Learner access token (JWT, 15 min) | **not** checked per request | the token runs out within `accessTokenTtlS` = 900 s |
  | `IngestDeviceGuard` | owner account of the device | `401 invalid_device_token` |
  | `POST /auth/device/confirm` | learner | `403 account_disabled` |
  | `JobsService.claim` | owner account of each job | jobs of non-active accounts are skipped |

  Disable and admin set-password also revoke all refresh tokens of the learner
  (`revoked_at = now()`), so no device can refresh.
- **Rationale**: FR-034 allows "within 15 minutes at most", which is exactly the access-token
  lifetime (spec 001 R5). Not checking the database on every learner request keeps the
  existing guard fast and unchanged (SC-012).
- **Alternatives considered**: a database lookup in `JwtAuthGuard` on every request (instant
  effect, but one more query on every call, including the hot practice path); a token
  deny-list (more state for no need).
- **Existing code**: `AuthService.login/refresh/issue` (`apps/api/src/auth/auth.service.ts`),
  `JwtAuthGuard` (no change), `IngestDeviceGuard` (`apps/api/src/devices/ingest-device.guard.ts`,
  already reads the device row: add the user's status to the same query),
  `DeviceFlowService.confirm`.

## R3. Sign-up endpoint without account enumeration — Chosen

- **Decision**: `POST /api/auth/signup` `{ email, password, acceptDataNote: true }`.
  1. Validate (JSON Schema, same limits as `LOGIN_SCHEMA`; `acceptDataNote` must be `true`);
     field errors → `422` with `errors[]` per field.
  2. Rate limit per IP (R5). Every attempt counts, successful or not.
  3. Always hash the password (Argon2id, the existing `hashPassword`), then
     `INSERT … ON CONFLICT (email) DO NOTHING` with `status = 'pending'`.
  4. Always answer `202 { status: "pending" }`, whether the row was created or the email
     already existed. The existing account is never changed.
  The "password again" field is checked in the web form only; the api gets one password.
- **Rationale**: FR-005, FR-010, SC-006. The same work (one Argon2 hash + one insert attempt)
  runs on both paths, so timing does not reveal the email. `ON CONFLICT` on the existing
  `citext` unique index makes 20 parallel requests create exactly one row.
- **Alternatives considered**: `409 email_taken` (reveals accounts; spec rejects it); check
  then insert (race between parallel requests).
- **Existing code**: `users.email` is `@unique @db.Citext`; `hashPassword` in
  `apps/api/src/auth/password.ts`; `validateBody` in `apps/api/src/common/http/validate.ts`.
  Note: `seedOwner` and `login` trim but do not lower-case the email; `citext` makes lookups
  case-insensitive already, and FR-003 adds lower-casing on write for new rows.

## R4. Admin accounts and admin sessions — Chosen

- **Decision**:
  - New table `admins` (email citext unique, Argon2id hash). No link to `users`.
  - **Server-side sessions**, not JWT: table `admin_sessions` (SHA-256 of a 256-bit random
    token, `created_at`, `last_seen_at`, `revoked_at`). The token is in the cookie
    `admin_session`: httpOnly, Secure (as `cookieSecure`), `SameSite=Strict`,
    `Path=/api/admin`. Every admin request looks the session up; idle > 30 min or age > 8 h
    → `401 admin_session_expired` (`admin.idleTimeoutMin`, `admin.maxSessionH`).
  - `AdminSessionGuard` protects `/api/admin/*` except `POST /api/admin/login`. It never
    accepts a learner Bearer token, and `JwtAuthGuard` never accepts the admin cookie (the
    cookie path is `/api/admin`, and learner routes read only `Authorization`).
  - State-changing admin requests also need the `Origin` header to equal `WEB_PUBLIC_URL`
    (CSRF defence in depth on top of `SameSite=Strict`).
  - Admin login uses the same `LoginRateLimiter` with key prefix `admin|` (FR-023) and the
    same `burnPasswordCheck` for unknown emails. A learner email gets the same
    `401 invalid_credentials` as a wrong password (FR-022).
- **Rationale**: FR-020..FR-024. Idle timeout and instant sign-out need server state; admin
  traffic is tiny, so one lookup per request costs nothing. Separate tables make "a learner
  can never use admin functions" true by construction.
- **Alternatives considered**: `role` column on `users` (one bug in a guard gives a learner
  admin rights; the spec asks for separate accounts); admin JWT (no idle timeout without
  extra state).
- **Existing code**: `randomToken`, `sha256Hex` (`apps/api/src/common/crypto.ts`);
  `LoginRateLimiter`; cookie options in `AuthController.cookieOptions`.

## R5. Rate limits — Chosen

- **Decision**: extract the fixed-window map from `LoginRateLimiter` into a small
  `FixedWindowLimiter` class; `LoginRateLimiter` keeps its API on top of it. New
  `SignupRateLimiter`: key = client IP, 5 attempts / 15 min (`SIGNUP_RATE_LIMIT_MAX`,
  `SIGNUP_RATE_LIMIT_WINDOW_S`). Over the limit → `429 too_many_signup_attempts` with
  `Retry-After`.
- **Rationale**: FR-011, SC-007; same single-instance assumption as today (spec Assumptions).
- **Alternatives considered**: a Postgres-backed limiter (survives restarts; not needed at
  this scale); a reverse-proxy limit (outside the app's tests).
- **Existing code**: `apps/api/src/auth/login-rate-limiter.ts`; `trustProxy` config so
  `req.ip` is the real client address (`test/integration/trust-proxy.spec.ts`).

## R6. Admin user management API — Chosen

- **Decision**: `/api/admin/users` list with `q` (substring of email, `ILIKE` with `%`/`_`
  escaped), `status`, `page` (50 per page), newest first; response has `total` and
  `pendingCount`. Actions are `POST /api/admin/users/{id}/{approve|reject|disable|enable|password}`.
  Each action is one conditional statement, for example
  `UPDATE users SET status='active' WHERE id=$1 AND status='pending'`. If no row changed, the
  answer is `409 status_changed` with the current status, so two admins acting at once get a
  clear result (spec edge case). Reject is `DELETE … WHERE status='pending'` (a pending
  account has no learning rows; `ON DELETE CASCADE` covers refresh tokens).
- **Rationale**: FR-030..FR-036. Conditional updates avoid races without locks.
- **Alternatives considered**: optimistic `version` column (more code for the same result).
- **Existing code**: `userScoped` is for learner-scoped queries; admin queries are on `users`
  itself and live only in the new `admin` module.

## R7. Audit events — Chosen

- **Decision**: one table `audit_events` for admin actions (FR-037) and sign-up outcomes
  (FR-012): `at`, `kind`, `admin_id` (nullable), `target_user_id` (no foreign key, so a
  rejected account's events stay), `target_email_masked`, `ip`, `outcome`. Masking:
  first letter + `***` + `@domain` (`anna@example.com` → `a***@example.com`). Rows are never
  updated or deleted by the app (retention ≥ 1 year: no clean-up job in this feature).
- **Rationale**: one simple append-only table covers both requirements; no password or full
  email is stored for sign-up events (FR-012). Admin events keep the target id, so the record
  works after a reject.
- **Alternatives considered**: log files only (rotate daily, hard to keep 1 year and to
  query); two tables (same columns twice).
- **Existing code**: none; new `AuditService` in `apps/api/src/admin/`.

## R8. Shared worker — Chosen

- **Decision**:
  - `devices.is_shared boolean NOT NULL DEFAULT false`, set by the operator with
    `npm run device:share -w apps/api -- --id <device-id> [--off]` (FR-040).
  - `ClaimingDevice` gets `isShared` (from `IngestDeviceGuard`). `JobsService.claim`:
    - normal device (or `SHARED_WORKER_ENABLED=false`): as today, plus the owner account must be
      active;
    - shared device: oldest `queued` job of **any** active account,
      `ORDER BY created_at FOR UPDATE SKIP LOCKED` (FR-043 "in the order they were added").
  - The "already held" lookup and `IngestService.lockJob` find the job by `id` and
    `device_id = device.id` (a shared device holds jobs of other accounts), instead of
    `user_id = device.userId`. All writes keep using `job.userId`, so results go only to the
    job's account (FR-041).
  - The job envelope already has no account data: `{ jobId, type, attempt, payload:
    { youtubeId, config } }` (FR-042). A contract test locks this.
  - Audio import (spec 002) is unchanged: it stores lessons for `device.userId`.
- **Rationale**: smallest change to the existing queue (spec 001 R6); no new service.
- **Alternatives considered**: list of shared device ids in an env var (no migration, but
  device ids in config and a restart for each change); a second queue per account (needless).
- **Existing code**: `JobsService.claim` (`apps/api/src/jobs/jobs.service.ts`),
  `IngestService.next/lockJob` (`apps/api/src/ingest/ingest.service.ts`), `IngestDeviceGuard`.
- **Finding — worker daily limit**: the worker takes at most `dailyVideoLimit` transcribe jobs
  per local day (`apps/worker/src/worker/config.py`, default **1**, spec 001 FR-016). A
  shared worker therefore prepares 1 video per day for **all** learners together. The
  operator must raise it in the worker config when the shared worker is switched on (quickstart
  §4). The value is a YouTube download-rate protection, so raising it is the owner's call.

## R9. Waiting-video limit per learner — Chosen

- **Decision**: `SERVER_DEFAULTS.videos.maxWaitingPerUser = 3`. `VideosService.add` counts the
  user's videos with status `queued` or `processing` inside the add transaction, after
  `pg_advisory_xact_lock(hashtext(user_id))`; at the limit → `409 too_many_waiting`. Adding a
  video the learner already has still returns the existing one (F-02, no change).
- **Rationale**: FR-043; the advisory lock stops two parallel adds from passing the count.
  It applies to every learner, the owner included (spec: "each learner").
- **Alternatives considered**: a check without lock (race lets 4 in); limit in the worker
  (the worker cannot tell the learner).
- **Existing code**: `VideosService.add` (`apps/api/src/videos/videos.service.ts`).

## R10. Data-handling note and consent — Chosen

- **Decision**: `users.data_note_version text NULL` and `users.data_note_accepted_at
  timestamptz NULL`. The api has the current version in config (`signup.dataNoteVersion`,
  default `"2026-12-1"`). Sign-up requires `acceptDataNote: true` and stores the version and
  time. The note text lives in the web app next to the sign-up form and in
  [contracts/ui-text.md](./contracts/ui-text.md); the owner reviews it before release.
  `seed:user` leaves both columns empty (FR-013).
- **Rationale**: FR-013; the version shows which text a learner accepted if the text changes.
- **Alternatives considered**: a boolean only (no proof of which text).

## R11. Web app: sign-up page and admin area — Chosen

- **Decision**:
  - Learner: new route `/signup` (public), link on `/login` when `signupEnabled`. New problem
    codes on sign-in: `account_pending`, `account_disabled` → their own messages.
  - Admin: routes `/admin/login` and `/admin/users`, in a **lazy-loaded** route chunk with its
    own `AdminLayout`, `AdminAuthProvider` and `adminClient` (fetch with
    `credentials: 'include'`, no Bearer token). Learner pages have no link to `/admin`.
  - `WorkersPage` shows the shared-worker note when the learner has no active worker and
    `sharedWorkerEnabled` is true (FR-044).
  - UI language: the web app today has Vietnamese text written in the components (no i18n
    library). New pages follow this. The English messages in the spec are the meaning; the
    Vietnamese text is in [contracts/ui-text.md](./contracts/ui-text.md).
- **Rationale**: lazy loading keeps admin code out of the learner bundle (NFR-07 lesson-open
  budget) and out of learners' devices.
- **Alternatives considered**: a second web app `apps/admin` (a new deployable, against
  Principle V); a server-rendered admin page in the api (a second UI stack).
- **Existing code**: `apps/web/src/app/routes.tsx`, `RequireAuth`, `AuthContext`,
  `features/settings/LoginPage.tsx`, `WorkersPage.tsx`, `api/client.ts`.

## R12. Setup commands — Chosen

- **Decision**:
  - Rename `seed:owner` → `seed:user` (`src/auth/seed-owner.ts` → `src/auth/seed-user.ts`,
    `seedOwner` → `seedUser`). Same behaviour; new rows are `active` and the email is stored
    lower-case. On an existing email it sets the password and revokes refresh tokens; it does
    **not** change the status (an operator who wants to activate a pending account uses the
    admin page, so the action is audited).
  - New `seed:admin` (`src/admin/seed-admin.ts`): same prompts; creates or resets an admin.
    Resetting also revokes the admin's sessions.
  - New `device:share` (`src/devices/device-share.ts`): `--id <uuid> [--off]`.
  - Update every place that names `seed:owner`: `apps/api/package.json`, `apps/api/README.md`,
    `MOVE-TO-NEW-MACHINE.md`, `specs/001…/quickstart.md`, `prisma/seed-fixture-lesson.ts`,
    `test/integration/auth.spec.ts`, the comment in `auth.controller.ts`.
- **Rationale**: FR-021, FR-040, FR-050.
- **Existing code**: `apps/api/src/auth/seed-owner.ts` (prompt, `parseEmailArg`).

## R13. Testing strategy — Chosen (Principle IV)

- **Unit (Jest)**: email masking; `FixedWindowLimiter`; sign-up schema; admin session expiry
  rules (idle / absolute) with an injected clock.
- **Integration (Jest + Testcontainers, existing setup)**: sign-up (pending, duplicate same
  answer, 20 parallel → 1 row, consent missing, closed when `SIGNUP_ENABLED=false`, 6th attempt
  429); login for pending/disabled; refresh after disable; admin login separation (learner on
  admin, admin on learner, cookie on learner route, Bearer on admin route); every admin action
  and its `409 status_changed`; audit rows and no password text; shared claim (FIFO across
  accounts, skips non-active, results to the job's account, two accounts with the same video
  get two lessons); normal device unchanged; waiting limit with parallel adds; `seed:user`,
  `seed:admin`, `device:share`.
- **Contract**: OpenAPI validator on the new routes; job envelope has no account fields.
- **Web (Vitest)**: sign-up form validation and messages; login messages for the new codes;
  admin login and users page with a fake client; `WorkersPage` note.
- **E2E (Playwright)**: sign up → admin approves → learner signs in (SC-001, SC-003 timing
  checked by hand); admin disables a signed-in learner.
- **Spec 001/002 regression**: the whole existing suite must stay green (SC-012).
