---
description: "Task list for Sign-Up and Admin User Management"
---

# Tasks: Sign-Up and Admin User Management

**Input**: Design documents from `specs/003-sign-up-user-admin/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md

**Tests**: Included. Constitution Principle IV requires tests written first that fail first, and
plan R13 lists the test-first areas: status rules, sign-up enumeration and race, admin
separation, shared claim FIFO and isolation, waiting-limit race.

**Organization**: tasks are grouped by user story (spec.md US1–US8), so each story can be built
and tested on its own after Phase 2.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency on unfinished tasks)
- **[Story]**: the user story the task belongs to (US1–US8)

## Path Conventions

Monorepo: `apps/api/`, `apps/web/`, `packages/contracts/`. api tests:
`apps/api/test/{unit,integration,contract}/`; web tests sit next to the source
(`*.test.ts[x]`); e2e in `apps/web/tests/e2e/`. The worker (`apps/worker/`) does **not** change.

Existing symbols that change (callers listed so they are not left broken):
- `ClaimingDevice` (`apps/api/src/jobs/jobs.service.ts`) ← `ingest/ingest.controller.ts`
  (`deviceOf`), `ingest/ingest.service.ts`
- `req.device` set by `IngestDeviceGuard` ← `ingest/ingest.controller.ts`,
  `ingest/ingest-rate-limit.guard.ts`
- `LoginRateLimiter` ← `auth/auth.service.ts`, `auth/auth.module.ts`,
  `test/integration/auth.spec.ts`, `test/integration/trust-proxy.spec.ts`
- `seedOwner` (`auth/seed-owner.ts`) ← `test/integration/auth.spec.ts`; script in
  `apps/api/package.json`; message in `prisma/seed-fixture-lesson.ts`
- `VideosService.add` ← `videos/videos.controller.ts`
- `validateBody` errors gain `keyword` (additive) ← all controllers; existing tests that compare
  `errors` exactly must be updated

---

## Phase 1: Setup

**Purpose**: contract and configuration that every story uses.

- [X] T001 Add the OpenAPI delta to `packages/contracts/openapi.yaml`: `GET /meta`, `POST /auth/signup` (`SignupRequest`, `202 { status: pending }`, 404/422/429), new problem codes on `/auth/login` (`account_pending`, `account_disabled`), `/auth/device/confirm` (`account_disabled`), `POST /videos` (`409 too_many_waiting`), and all `/admin/*` paths and schemas (`AdminLoginRequest`, `AdminSession`, `AdminUser`, `AdminUserPage`, `AdminSetPasswordRequest`, `409 status_changed`) exactly as in `specs/003-sign-up-user-admin/contracts/public-api-delta.md` and `contracts/admin-api.md`; then run `npm run generate -w packages/contracts` to regenerate `packages/contracts/src/generated/`
- [X] T002 [P] Write failing unit tests for the new config values and their defaults (`signup.enabled=false`, `signup.rateLimit` 5/900, `signup.dataNoteVersion`, `sharedWorker.enabled=false`, `admin.idleTimeoutMin=30`, `admin.maxSessionH=8`, `defaults.videos.maxWaitingPerUser=3`, `defaults.admin.pageSize=50`) in `apps/api/test/unit/config.spec.ts`
- [X] T003 Add those values to `AppConfig`, `SERVER_DEFAULTS` and env parsing (`SIGNUP_ENABLED`, `SIGNUP_RATE_LIMIT_MAX`, `SIGNUP_RATE_LIMIT_WINDOW_S`, `SIGNUP_DATA_NOTE_VERSION`, `SHARED_WORKER_ENABLED`, `ADMIN_IDLE_TIMEOUT_MIN`, `ADMIN_MAX_SESSION_H`) in `apps/api/src/common/config/config.ts` (data-model §7); T002 passes

---

## Phase 2: Foundational (blocking prerequisites)

**Purpose**: schema, shared helpers and modules that several stories need.

**⚠️ CRITICAL**: no user story work can begin until this phase is complete.

- [X] T004 Change `apps/api/prisma/schema.prisma`: enum `UserStatus` (`pending|active|disabled`, map `user_status`), `User.status` (default `pending`), `User.lastSignInAt`, `User.dataNoteVersion`, `User.dataNoteAcceptedAt`, index `(status, createdAt desc)`; `Device.isShared` (default false); new models `Admin`, `AdminSession`, `AuditEvent` and enum `AuditKind` (`signup`, `admin_sign_in`, `admin_sign_in_failed`, `approve`, `reject`, `disable`, `enable`, `set_password`) per `specs/003-sign-up-user-admin/data-model.md` §1–6 (no FK from `audit_events` to `users`/`admins`)
- [X] T005 Create the migration `apps/api/prisma/migrations/<timestamp>_signup_admin/migration.sql` with `npm run prisma:migrate -w apps/api -- --name signup_admin --create-only`; edit it so existing users get `status = 'active'` (add the column with default `active`, then change the default to `pending`), and add the partial index `CREATE INDEX jobs_queued_created_at_idx ON jobs (created_at) WHERE status = 'queued'`; apply it locally
- [X] T006 [P] Write failing unit tests for `normalizeEmail` (trim + lower-case) and `maskEmail` (`anna@example.com` → `a***@example.com`, 1-letter local part, no `@`) in `apps/api/test/unit/email.spec.ts`
- [X] T007 [P] Implement `normalizeEmail` and `maskEmail` in `apps/api/src/auth/email.ts`; T006 passes
- [X] T008 [P] Write failing unit tests for a generic `FixedWindowLimiter` (count, window reset, `retryAfterS`, `MAX_KEYS` eviction) in `apps/api/test/unit/fixed-window-limiter.spec.ts`
- [X] T009 Extract the fixed-window map from `apps/api/src/auth/login-rate-limiter.ts` into `apps/api/src/common/rate-limit/fixed-window-limiter.ts`; keep the public API of `LoginRateLimiter` unchanged; T008 passes and the existing `test/integration/auth.spec.ts` and `test/integration/trust-proxy.spec.ts` stay green
- [X] T010 Add the additive `keyword` member (the failing JSON Schema keyword) to each item of `errors` in `apps/api/src/common/http/validate.ts`; update any existing test that compares `errors` exactly (search `apps/api/test` for `errors:`)
- [X] T011 Create `AuditModule` with `AuditService` in `apps/api/src/audit/audit.module.ts` and `apps/api/src/audit/audit.service.ts` (own module so `AuthModule` and `AdminModule` do not import each other — analysis U2), and the admin module skeleton `apps/api/src/admin/admin.module.ts` (append-only `record({ kind, outcome, adminId?, targetUserId?, targetEmail?, ip? })`, masks `targetEmail` with `maskEmail`, never stores a password); export `AuditService`; register `AdminModule` in `apps/api/src/app.module.ts`
- [X] T012 [P] Write a failing test for `GET /api/meta` (matches the OpenAPI contract, body has exactly `signupEnabled`, `sharedWorkerEnabled`; `Cache-Control: no-store`) in `apps/api/test/integration/meta.spec.ts` (needs the app, so it is an integration test)
- [X] T013 [P] Implement `GET /api/meta` in `apps/api/src/meta/meta.controller.ts` + `meta.module.ts`, registered in `apps/api/src/app.module.ts`; T012 passes
- [X] T014 Add integration-test helpers to `apps/api/test/integration/setup.ts`: `createUser({ email, status })`, `createAdmin({ email, password })`, `adminLogin(app, email, password)` returning the cookie, and a way to start the app with config overrides (`SIGNUP_ENABLED`, `SHARED_WORKER_ENABLED`)
- [X] T015 [P] Add `useMeta()` (TanStack Query on `GET /api/meta`, cached for the session) in `apps/web/src/app/meta.ts`

**Checkpoint**: migration applied, existing api and web suites green, `GET /api/meta` answers.

---

## Phase 3: User Story 1 - Ask for a learner account (Priority: P1) 🎯 MVP

**Goal**: a person signs up and gets a `pending` account that cannot sign in yet.

**Independent Test**: with `SIGNUP_ENABLED=true`, sign up with a new email; the page shows the
"waiting for approval" message; sign-in with the right password answers `403 account_pending`;
the row is `pending` with the data-note version stored.

### Tests for User Story 1 ⚠️ write first, they must fail

- [X] T016 [P] [US1] Integration tests in `apps/api/test/integration/signup.spec.ts`: `202 { status: "pending" }` and no `Set-Cookie`; row is `pending`, email stored as `new@example.com` from `New@Example.com `; `data_note_version` and `data_note_accepted_at` set; one `audit_events` row `signup/created` with no email; `404 signup_closed` and no row when `SIGNUP_ENABLED=false`
- [X] T017 [P] [US1] Integration tests in `apps/api/test/integration/account-status.spec.ts`: pending + right password → `403 account_pending`; pending + wrong password → `401 invalid_credentials`; active login sets `last_sign_in_at`; refresh for a non-active user → `401 invalid_refresh_token`
- [X] T018 [P] [US1] Contract test for `POST /api/auth/signup` and the new login codes against the OpenAPI document in `apps/api/test/contract/auth.contract.spec.ts`
- [X] T019 [P] [US1] Vitest tests in `apps/web/src/features/signup/SignupPage.test.tsx`: submit valid form → success message from `contracts/ui-text.md`, user stays signed out; closed message when `signupEnabled` is false; the data-handling note and checkbox are shown
- [X] T020 [P] [US1] Vitest tests in `apps/web/src/features/settings/LoginPage.test.tsx`: `403 account_pending` and `403 account_disabled` show their own messages

### Implementation for User Story 1

- [X] T021 [US1] Implement `AuthService.signup(email, password, ip)` in `apps/api/src/auth/auth.service.ts`: `normalizeEmail`, always `hashPassword`, `INSERT … ON CONFLICT (email) DO NOTHING` with `status='pending'`, `data_note_version` from config, `data_note_accepted_at=now()`; record `signup/created` or `signup/duplicate` through `AuditService` (no email); never change an existing row (research R3)
- [X] T022 [US1] Add `POST /auth/signup`; trim the email **before** `validateBody` so `New@Example.com ` is accepted (analysis I1); then `SIGNUP_SCHEMA` (`email`, `password`, `acceptDataNote: { const: true }`, `additionalProperties: false`, status 422) to `apps/api/src/auth/auth.controller.ts`; answer `404 signup_closed` when `signup.enabled` is false (audit `closed`); always `202 { status: "pending" }`; import `AuditModule` in `apps/api/src/auth/auth.module.ts` for `AuditService`; replace the "No sign-up route on purpose" comment
- [X] T023 [US1] In `AuthService.login` (`apps/api/src/auth/auth.service.ts`): after the password check, `403 account_pending` / `403 account_disabled` for non-active users (record the failure in the limiter like a wrong password), set `last_sign_in_at` on success; in `AuthService.refresh`, `401 invalid_refresh_token` when the user is not `active`; T016–T018 pass
- [X] T024 [US1] Create `apps/web/src/features/signup/SignupPage.tsx` (+ `signup.module.css`): email, password, password again, data-handling note with required checkbox (text and version from `contracts/ui-text.md`), submit to `POST /auth/signup`, success state with the waiting message, closed state from `useMeta()`; add the public route `/signup` in `apps/web/src/app/routes.tsx`; T019 passes
- [X] T025 [US1] Map `account_pending` and `account_disabled` to their messages in `apps/web/src/features/settings/LoginPage.tsx`; T020 passes

**Checkpoint**: US1 works with `SIGNUP_ENABLED=true`; with the default `false`, nothing changes for the owner.

---

## Phase 4: User Story 2 - Clear feedback when sign-up input is wrong (Priority: P1)

**Goal**: each wrong input gets a clear message and creates nothing; duplicates and floods
reveal nothing.

**Independent Test**: submit each wrong input and check the message and that no row is
created; sign up with an existing email and check the answer equals a new sign-up; send a 6th
attempt and get 429.

### Tests for User Story 2 ⚠️ write first, they must fail

- [X] T026 [P] [US2] Integration tests in `apps/api/test/integration/signup.spec.ts`: existing email (active, pending, disabled) → same `202` body as a new sign-up, password hash and status unchanged, audit `duplicate`; 20 parallel sign-ups with the same email (mixed case) → exactly 1 row; `422 validation_error` with `path`/`keyword` for bad email, short password, password > 256, email > 320, `acceptDataNote` missing or `false`, extra member; 6th attempt from one IP in 15 min → `429 too_many_signup_attempts` with `Retry-After`, audit `rate_limited`
- [X] T027 [P] [US2] Vitest tests in `apps/web/src/features/signup/SignupPage.test.tsx`: field messages for each `path`+`keyword`; "passwords do not match" without a request; unticked checkbox message; email kept and both passwords cleared after an error; 429 shows the minutes to wait

### Implementation for User Story 2

- [X] T028 [US2] Create `apps/api/src/auth/signup-rate-limiter.ts` on `FixedWindowLimiter` (key = client IP, every attempt counts, values from `signup.rateLimit`), provide it in `apps/api/src/auth/auth.module.ts`, and check it first in `POST /auth/signup` (`429` + `Retry-After`, audit `rate_limited`); record `invalid` in the audit for 422; T026 passes
- [X] T029 [US2] Add client-side checks and server-error mapping (`path`+`keyword` → messages in `contracts/ui-text.md`, 429 minutes, keep email, clear passwords) in `apps/web/src/features/signup/SignupPage.tsx`; T027 passes

**Checkpoint**: US1 + US2 together cover the whole sign-up page.

---

## Phase 5: User Story 3 - Administrator signs in on a separate page (Priority: P1)

**Goal**: admins sign in at `/admin/login` with server-side sessions; learner and admin
credentials never cross.

**Independent Test**: with one admin and one learner, try each on both sign-in pages; call an
admin route with a learner token and a learner route with the admin cookie; wait out the idle
timeout (fake clock).

### Tests for User Story 3 ⚠️ write first, they must fail

- [X] T030 [P] [US3] Unit tests for session expiry rules (idle > `admin.idleTimeoutMin`, age > `admin.maxSessionH`, revoked, `last_seen_at` refreshed at most once per minute) with an injected clock in `apps/api/test/unit/admin-session.spec.ts`
- [X] T031 [P] [US3] Integration tests in `apps/api/test/integration/admin-auth.spec.ts`: login `200` + cookie `admin_session` (HttpOnly, SameSite=Strict, Path=/api/admin); learner email+password on admin login → `401 invalid_credentials` (same body as wrong password); admin email+password on learner login → `401`; learner Bearer on `GET /api/admin/users` → `401 admin_session_required`; admin cookie on `GET /api/videos` → `401`; `POST` with wrong `Origin` → `403 bad_origin`; 6th failure → `429`; logout revokes; `GET /api/admin/session`; audit `admin_sign_in` / `admin_sign_in_failed` (unknown email stores no email)
- [X] T032 [P] [US3] Integration test for `seed:admin` (`seedAdmin` function): create, reset password revokes sessions, invalid email/password rejected, email lower-cased, in `apps/api/test/integration/admin-auth.spec.ts`
- [X] T033 [P] [US3] Vitest tests in `apps/web/src/admin/AdminLoginPage.test.tsx` and `apps/web/src/admin/AdminAuthContext.test.tsx`: sign-in success goes to `/admin/users`; wrong credentials message; `401` on any admin call sends to `/admin/login` with the session-expired message; sign-out

### Implementation for User Story 3

- [X] T034 [US3] Implement `AdminAuthService` in `apps/api/src/admin/admin-auth.service.ts`: login (reuse `LoginRateLimiter` with key prefix `admin|`, `burnPasswordCheck` for unknown emails), create session (256-bit `randomToken`, store `sha256Hex`), validate (idle/absolute/revoked, touch `last_seen_at`), logout; audit sign-in events; T030 passes
- [X] T035 [US3] Implement `AdminSessionGuard` in `apps/api/src/admin/admin-session.guard.ts`: read only the `admin_session` cookie, never `Authorization`; `401 admin_session_required`; for POST/PUT/DELETE require `Origin` = `webPublicUrl` (`403 bad_origin`); set `req.admin = { id }`
- [X] T036 [US3] Implement `apps/api/src/admin/admin-auth.controller.ts`: `POST /admin/login` (cookie options per `contracts/admin-api.md`), `POST /admin/logout`, `GET /admin/session`; wire into `apps/api/src/admin/admin.module.ts`; T031 passes
- [X] T037 [US3] Implement the `seed:admin` CLI in `apps/api/src/admin/seed-admin.ts` (hidden prompt twice, reuse `parseEmailArg`, create or reset + revoke sessions, exit codes per `contracts/setup-cli.md`) and add the `seed:admin` script to `apps/api/package.json`; T032 passes
- [X] T038 [P] [US3] Create `apps/web/src/admin/adminClient.ts` (fetch to `/api/admin/*` with `credentials: 'include'`, JSON, no Bearer, problem parsing like `apps/web/src/api/errors.ts`, `onUnauthorized` callback)
- [X] T039 [US3] Create `apps/web/src/admin/AdminAuthContext.tsx` (status from `GET /admin/session`, login, logout, session-expired state) and `apps/web/src/admin/RequireAdmin.tsx`
- [X] T040 [US3] Create `apps/web/src/admin/AdminLayout.tsx` (+ `admin.module.css`, header with sign-out) and `apps/web/src/admin/AdminLoginPage.tsx` (texts from `contracts/ui-text.md`); T033 passes
- [X] T041 [US3] Add lazy-loaded admin routes (`/admin` → `/admin/users`, `/admin/login`, `/admin/users` placeholder) with `React.lazy`/route `lazy` in `apps/web/src/app/routes.tsx`, outside `RequireAuth`; check with `npm run build -w apps/web` that admin code is in its own chunk

**Checkpoint**: admin can sign in and out; no learner path reaches admin and vice versa.

---

## Phase 6: User Story 4 - See, find, approve and reject learner accounts (Priority: P1)

**Goal**: the user management page lists learners and lets the admin approve or reject
pending requests.

**Independent Test**: owner (active) + 2 pending; admin filters "Pending", approves one and
rejects the other; the approved learner signs in to an empty list; the rejected one is gone and
its email can sign up again.

### Tests for User Story 4 ⚠️ write first, they must fail

- [X] T042 [P] [US4] Integration tests in `apps/api/test/integration/admin-users.spec.ts`: list order newest first; 120 users → 50 per page, `total`, `pendingCount`; `q=ann` matches `Anna@…` only; `q` with `%` and `_` is matched literally; `status` filter; approve `pending → active` then learner login `200` and empty `GET /api/videos`; reject deletes the row, login → `401`, new sign-up with the same email → `202` and a new pending row; approve on active → `409 status_changed` with `currentStatus`; parallel approve + reject → exactly one succeeds, the other `409`; audit rows for each action with masked email kept after reject; unknown id → `404`
- [X] T043 [P] [US4] Contract test in `apps/api/test/contract/admin.contract.spec.ts`: `AdminUser` items have exactly `id, email, status, createdAt, lastSignInAt` (FR-032); page has exactly `items, page, pageSize, total, pendingCount`
- [X] T044 [P] [US4] Integration test for SC-003 isolation in `apps/api/test/integration/admin-users.spec.ts`: two approved learners add videos; each sees only their own videos, notebook, progress; the admin list shows no learning data
- [X] T045 [P] [US4] Vitest tests in `apps/web/src/admin/UsersPage.test.tsx`: table columns, "Chưa từng" for no sign-in, pending count, status filter, search, paging, approve, reject with confirm dialog, `409` reloads the list with the message

### Implementation for User Story 4

- [X] T046 [US4] Implement `AdminUsersService.list({ q, status, page })` in `apps/api/src/admin/admin-users.service.ts` (`ILIKE` with escaped `%`/`_`, `ORDER BY created_at DESC, id DESC`, page size from config, `total`, `pendingCount`, select only the 5 fields)
- [X] T047 [US4] Implement `approve` (`UPDATE … WHERE id AND status='pending'`) and `reject` (`DELETE … WHERE id AND status='pending'`) with `409 status_changed` / `404` and audit, in `apps/api/src/admin/admin-users.service.ts`
- [X] T048 [US4] Implement `apps/api/src/admin/admin-users.controller.ts` (`GET /admin/users` with query validation, `POST /admin/users/:id/approve`, `POST /admin/users/:id/reject`) behind `AdminSessionGuard`; wire into `admin.module.ts`; T042–T044 pass
- [X] T049 [US4] Create `apps/web/src/admin/UsersPage.tsx` (+ styles): table, pending count, status filter, debounced search, paging, approve and reject (confirm text from `contracts/ui-text.md`), `409` reload; replace the placeholder route in `apps/web/src/app/routes.tsx`; T045 passes

**Checkpoint**: with US1–US4, the full approval flow works end to end.

---

## Phase 7: User Story 5 - Approved learner gets lessons from the shared worker (Priority: P1)

**Goal**: a device marked shared prepares queued videos of every active learner, FIFO, and
each result goes only to its own account.

**Independent Test**: shared worker on; owner and a new learner each add a different video and
the same video; claims come in `created_at` order across both accounts; each account gets only
its own lessons, and two lessons exist for the shared video.

### Tests for User Story 5 ⚠️ write first, they must fail

- [X] T050 [P] [US5] Integration tests in `apps/api/test/integration/shared-worker.spec.ts`: with `SHARED_WORKER_ENABLED=true` and `is_shared=true`, `jobs/next` claims the oldest queued job across accounts; skips jobs of pending and disabled accounts; `result` and `fail` for a job of another account held by the shared device work and write only to the job's account; same YouTube id in two accounts → two separate lessons; a repeated `next` returns the held job; with the switch `false` (or `is_shared=false`) the device claims only its own account's jobs (as today); a normal device of a disabled account → `401`; a result for an account disabled during the job is still stored
- [X] T051 [P] [US5] Contract test in `apps/api/test/contract/ingest-envelope.contract.spec.ts`: the `jobs/next` body has exactly `jobId, type, attempt, payload` and `payload` has exactly `youtubeId, config` (FR-042)
- [X] T052 [P] [US5] Integration tests in `apps/api/test/integration/videos.spec.ts`: 4th waiting video → `409 too_many_waiting` with `limit: 3`; adding an existing video at the limit → `200` existing; 5 parallel adds with 2 waiting → exactly 1 created; a `ready` or `failed` video does not count
- [X] T053 [P] [US5] Integration test for the `device:share` CLI functions (`--list` output masks emails, `--id` sets, `--off` clears, unknown or revoked id → error) in `apps/api/test/integration/device-share.spec.ts`
- [X] T054 [P] [US5] Vitest tests in `apps/web/src/features/settings/WorkersPage.test.tsx` (shared-worker note shown only when `sharedWorkerEnabled` and no active device) and `apps/web/src/features/videos/VideoListPage.test.tsx` (`409 too_many_waiting` message)

### Implementation for User Story 5

- [X] T055 [US5] In `apps/api/src/devices/ingest-device.guard.ts` select the device with its owner's `status`; non-active owner → `401 invalid_device_token`; set `req.device = { id, userId, isShared }`; update the `IngestRequest` type and `deviceOf` in `apps/api/src/ingest/ingest.controller.ts` and the device type used in `apps/api/src/ingest/ingest-rate-limit.guard.ts`
- [X] T056 [US5] Add `isShared` to `ClaimingDevice` and change `JobsService.claim` in `apps/api/src/jobs/jobs.service.ts`: the held-job lookup by `device_id` (not `userScoped`); shared device with `sharedWorker.enabled` → oldest queued job of any `active` user (`JOIN users`, `FOR UPDATE SKIP LOCKED`); otherwise own user's jobs only when the user is `active`
- [X] T057 [US5] Change `IngestService.lockJob` in `apps/api/src/ingest/ingest.service.ts` to find the job by `id` and `device_id = device.id` (or `user_id = device.userId` for the 404/409 distinction of a normal device); keep every write on `job.userId`; T050 and T051 pass
- [X] T058 [US5] Add the waiting limit to `VideosService.add` in `apps/api/src/videos/videos.service.ts` (`pg_advisory_xact_lock(hashtext(user_id))`, count `queued|processing`, `409 too_many_waiting { limit }` from `defaults.videos.maxWaitingPerUser`, existing video still returned first); check `apps/api/src/videos/videos.controller.ts` passes the problem through; T052 passes
- [X] T059 [US5] Implement the `device:share` CLI in `apps/api/src/devices/device-share.ts` (`--list`, `--id`, `--off`, exit codes per `contracts/setup-cli.md`) and add the script to `apps/api/package.json`; T053 passes
- [X] T060 [P] [US5] Show the shared-worker note in `apps/web/src/features/settings/WorkersPage.tsx` using `useMeta()`; map `409 too_many_waiting` in `apps/web/src/features/videos/VideoListPage.tsx`; T054 passes

**Checkpoint**: an approved learner gets lessons without a worker; isolation tests green.

---

## Phase 8: User Story 6 - Disable and enable a learner account (Priority: P2)

**Goal**: the admin can lock an active account and unlock it; all data is kept.

**Independent Test**: disable a signed-in learner; refresh fails, sign-in shows the disabled
message, their worker gets 401 and their waiting video is not claimed; enable and check data
and the video.

### Tests for User Story 6 ⚠️ write first, they must fail

- [X] T061 [P] [US6] Integration tests in `apps/api/test/integration/account-status.spec.ts`: admin disable → all refresh tokens revoked, refresh `401`, login with right password `403 account_disabled`, own device `jobs/next` `401`, `POST /auth/device/confirm` `403 account_disabled`, shared worker skips the waiting video; enable → login `200`, lessons and notebook still there, waiting video claimed; disable on pending → `409 status_changed`; audit rows
- [X] T062 [P] [US6] Vitest tests in `apps/web/src/admin/UsersPage.test.tsx`: "Khóa" only for active, "Mở khóa" only for disabled, confirm dialog text, no "Khóa" for pending

### Implementation for User Story 6

- [X] T063 [US6] Implement `disable` (`active → disabled` + revoke all refresh tokens in one transaction) and `enable` (`disabled → active`) with audit in `apps/api/src/admin/admin-users.service.ts`, and routes `POST /admin/users/:id/disable|enable` in `apps/api/src/admin/admin-users.controller.ts`
- [X] T064 [US6] Reject non-active learners in `DeviceFlowService.confirm` in `apps/api/src/devices/device-flow.service.ts` (`403 account_disabled`); T061 passes
- [X] T065 [US6] Add disable/enable actions with confirm dialogs to `apps/web/src/admin/UsersPage.tsx`; T062 passes

**Checkpoint**: abuse can be stopped within 15 minutes, and undone.

---

## Phase 9: User Story 7 - Set a new password for a learner (Priority: P2)

**Goal**: the admin sets a new password; old sessions end.

**Independent Test**: set a new password for a signed-in learner; old refresh fails, old
password fails, new password works.

### Tests for User Story 7 ⚠️ write first, they must fail

- [X] T066 [P] [US7] Integration tests in `apps/api/test/integration/admin-users.spec.ts`: `POST /admin/users/:id/password` → `204`, old password `401`, new password `200`, old refresh `401`, status unchanged (also for pending and disabled), `422 validation_error` for < 8 or > 256, audit `set_password` without the password
- [X] T067 [P] [US7] Vitest tests in `apps/web/src/admin/UsersPage.test.tsx`: set-password dialog with two fields, mismatch and too-short messages, success closes the dialog

### Implementation for User Story 7

- [X] T068 [US7] Implement `setPassword` (hash, replace, revoke refresh tokens, one transaction, audit) in `apps/api/src/admin/admin-users.service.ts` and the route in `apps/api/src/admin/admin-users.controller.ts`; T066 passes
- [X] T069 [US7] Add the set-password dialog to `apps/web/src/admin/UsersPage.tsx`; T067 passes

---

## Phase 10: User Story 8 - Move between learner sign-in and sign-up (Priority: P3)

**Goal**: links between `/login` and `/signup`; no link to the admin area.

**Independent Test**: follow both links; open `/signup` while signed in; scan learner pages
for `/admin` links.

### Tests for User Story 8 ⚠️ write first, they must fail

- [X] T070 [P] [US8] Vitest tests: `/login` shows "Tạo tài khoản" only when `signupEnabled` (`apps/web/src/features/settings/LoginPage.test.tsx`); `/signup` links to `/login` and a signed-in learner is redirected to `/videos` (`apps/web/src/features/signup/SignupPage.test.tsx`); `AppLayout` and its nav items contain no `/admin` link (`apps/web/src/app/layout/AppLayout.test.tsx`)

### Implementation for User Story 8

- [X] T071 [US8] Add the links and the signed-in redirect in `apps/web/src/features/settings/LoginPage.tsx` and `apps/web/src/features/signup/SignupPage.tsx`; T070 passes

---

## Phase 11: Polish & Cross-Cutting Concerns

- [X] T072 Update `apps/api/test/integration/auth.spec.ts` first (describe `seed:user`, new rows `active`, email lower-cased, existing email keeps its status), then rename `apps/api/src/auth/seed-owner.ts` → `apps/api/src/auth/seed-user.ts` (`seedOwner` → `seedUser`) with those rules, and change the script `seed:owner` → `seed:user` in `apps/api/package.json` (no alias, FR-050)
- [X] T073 [P] Replace every `seed:owner` mention: `apps/api/README.md`, `MOVE-TO-NEW-MACHINE.md`, `specs/001-youtube-dictation-system/quickstart.md`, `apps/api/prisma/seed-fixture-lesson.ts`, the comment in `apps/api/src/auth/auth.controller.ts`; verify with `grep -rn "seed:owner\|seedOwner" --exclude-dir=node_modules .` (only spec history may remain)
- [ ] T074 [P] Document the new env variables (both switches `false`) in `apps/api/.env.example` and in the api service of `infra/compose/docker-compose.dev.yml` (keep the owner's uncommitted change in that file), and add `seed:admin` / `device:share` to `apps/api/README.md`
- [X] T075 [P] Delete expired or revoked `admin_sessions` older than 1 day in the existing reaper schedule in `apps/api/src/jobs/jobs-reaper.ts` (or a small `admin-sessions-reaper.ts` in `apps/api/src/admin/`), with an integration test
- [X] T076 [P] Add an integration test that runs sign-up, admin login, set-password and seeds while capturing api log output, and asserts no password text appears in logs or `audit_events` (SC-011), in `apps/api/test/integration/no-secrets.spec.ts`
- [X] T077 Write the Playwright test `apps/web/tests/e2e/signup-admin.spec.ts`: sign up → pending message → admin approves → learner signs in to an empty list → admin disables → learner sign-in shows the disabled message (uses `apps/web/tests/e2e/support.ts`; e2e env has `SIGNUP_ENABLED=true`)
- [X] T078 Run the full regression: `npm run lint`, `npm run typecheck`, `npm run test:all -w apps/api`, `npm run test -w apps/web`, `npm run e2e -w apps/web`; all spec 001/002 tests stay green (SC-012)
- [ ] T079 Walk through `specs/003-sign-up-user-admin/quickstart.md` §1–§5 on a local stack and fix any step that does not match; record the result in the PR description

---

## Dependencies & Execution Order

### Phase dependencies

- **Phase 1 (Setup)** → **Phase 2 (Foundational)** → user stories.
- **US1 (Phase 3)**: after Phase 2.
- **US2 (Phase 4)**: after US1 (same endpoint and page).
- **US3 (Phase 5)**: after Phase 2; independent of US1/US2.
- **US4 (Phase 6)**: after US3 (admin session). Its tests create pending users directly, so it
  does not need US1, but the full flow needs US1.
- **US5 (Phase 7)**: after Phase 2; independent of US1–US4 (tests create active users directly).
- **US6 (Phase 8)**: after US4 (admin users service and page).
- **US7 (Phase 9)**: after US4.
- **US8 (Phase 10)**: after US1.
- **Polish (Phase 11)**: T072–T076 can start after Phase 2; T077–T079 after all stories.

### Within each story

Tests first and failing → api service → api controller → web. A task that says "Tn passes"
closes that test task.

### Parallel opportunities

- Phase 2: T006/T007, T008, T012/T013, T015 in parallel after T004–T005.
- After Phase 2, three streams can run at once: **US1→US2→US8** (sign-up), **US3→US4→US6/US7**
  (admin), **US5** (shared worker).
- In every story, all `[P]` test tasks can be written at the same time.

### Parallel example: User Story 5

```text
Task: "T050 shared-worker integration tests in apps/api/test/integration/shared-worker.spec.ts"
Task: "T051 envelope contract test in apps/api/test/contract/ingest-envelope.contract.spec.ts"
Task: "T052 waiting-limit tests in apps/api/test/integration/videos.spec.ts"
Task: "T053 device:share tests in apps/api/test/integration/device-share.spec.ts"
Task: "T054 web tests in WorkersPage.test.tsx and VideoListPage.test.tsx"
```

### Parallel example: User Story 3

```text
Task: "T030 admin session expiry unit tests"
Task: "T031 admin auth integration tests"
Task: "T032 seed:admin integration test"
Task: "T033 admin web tests"
```

---

## Implementation Strategy

### MVP (safe to merge on its own)

Phase 1 + Phase 2 + **US1 + US2 + US3 + US4**: sign-up with approval and the admin page. With
the default switches (`SIGNUP_ENABLED=false`) production behaviour does not change for the
owner, so this can be merged and deployed before legal advice.

### Incremental delivery

1. MVP above → demo locally with `SIGNUP_ENABLED=true`.
2. **US5** shared worker → new learners get lessons (still switched off in production).
3. **US6 + US7** → admin can stop abuse and reset passwords.
4. **US8** + Polish → links, rename, docs, e2e, regression.
5. Open phase B only through quickstart §4, after legal advice.

### Notes

- Do not commit secrets; the new variables have no secret values.
- The production migration needs human approval and a fresh `pg_dump` (quickstart §1).
- Commit after each task or logical group; each checkpoint keeps all existing tests green.
