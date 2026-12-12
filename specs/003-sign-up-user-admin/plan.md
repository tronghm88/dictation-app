# Implementation Plan: Sign-Up and Admin User Management

**Branch**: `003-sign-up-user-admin` | **Date**: 2026-12-12 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/003-sign-up-user-admin/spec.md`

## Summary

Three parts, all inside the existing api, web app and database (no new deployable):

1. **Learner sign-up with approval**: `POST /api/auth/signup` creates a `pending` user (same
   answer for new and existing emails, Argon2 hash on both paths, `ON CONFLICT DO NOTHING`).
   `users.status` (`pending | active | disabled`) is checked at login, refresh, device
   confirm, on every ingest call and when jobs are claimed.
2. **Admin area**: separate `admins` table and server-side `admin_sessions` (httpOnly cookie on
   `/api/admin`, 30 min idle, 8 h max). `/api/admin/users` lists, filters, approves, rejects,
   disables, enables and sets passwords, with conditional updates (`409 status_changed`) and an
   append-only `audit_events` table. The web app gets a lazy-loaded `/admin/*` area.
3. **Shared worker**: `devices.is_shared`, set by `device:share`. A shared device claims the
   oldest queued job of any active account; results are still written to the job's account.
   The worker code does not change.

Phase-B parts (sign-up and the shared worker) ship **off** (`SIGNUP_ENABLED`,
`SHARED_WORKER_ENABLED`) until legal advice is obtained (constitution 4.0.0). `seed:owner` is
renamed `seed:user`; `seed:admin` is new. Details: [research.md](./research.md).

## Technical Context

**Language/Version**: unchanged — TypeScript (Node.js LTS) for api, web and packages; Python 3.11
for the worker (no worker code change).
**Primary Dependencies**: unchanged. api: NestJS, Prisma, `argon2`, `jsonwebtoken`,
`cookie-parser` (already used for the refresh cookie). web: React, React Router,
TanStack Query. **No new package.**
**Storage**: Postgres 16. `users` +4 columns, `devices` +1 column, new tables `admins`,
`admin_sessions`, `audit_events` (one migration, [data-model.md](./data-model.md)).
**Testing**: Jest unit + contract + integration with Testcontainers (api); Vitest (web);
Playwright (e2e). Existing suites must stay green (SC-012).
**Target Platform**: unchanged (VPS with Docker Compose for api/web; Mac mini M4 worker;
desktop and mobile browsers).
**Project Type**: web application + background worker, monorepo (unchanged).
**Performance Goals**: sign-up answer < 1 s (one Argon2 hash); admin list and search < 1 s with
1,000 learners (supports spec SC-003 "approve in < 30 s"); learner request path unchanged (no
per-request status lookup).
**Constraints**: no account enumeration through sign-up (FR-010); no password, token or full
email in logs or audit rows; admin sees account data only (FR-032); job envelope has no
account data (FR-042); disabled access ends within the 15-minute access-token lifetime.
**Scale/Scope**: closed beta, about 10–1,000 learner accounts; 1–2 admins; 1 shared worker with
1 machine's capacity (daily limit set by the operator, research R8).

No `NEEDS CLARIFICATION` remains.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

Constitution **v4.0.0** (amended in this planning session with the owner's approval: Principle
III redefined, Auth and Scope constraints, phase-B release rule). Result: **PASS** (pre-research)
and **PASS** (post-design).

| Principle | Gate | Pre | Post-design evidence |
|---|---|---|---|
| I. Privacy and Controlled AI Use | Learning data visible only to its account; no new AI use; secrets from env | ✅ | Admin API returns 5 account fields only (`admin-api.md`, contract test); audit rows hold masked emails, no passwords (R7); data-handling note and consent before any video of a new learner is processed (R10); AI report input rules unchanged (FR-046) |
| II. Code Computes, AI Interprets | No new AI use | ✅ | None added |
| III. Per-User Isolation (4.0.0) | Learner tables keep `user_id`; system tables hold no learning content; learner and admin credentials separate; shared worker writes only to the job's account and gets no account data | ✅ | No learner table changed; `admins`, `admin_sessions`, `audit_events` are system tables (data-model §4–6); separate tables + cookie path + guards (R4); claim/lockJob by `device_id`, writes by `job.userId` (R8, `ingest-api-delta.md`); envelope key-set contract test |
| IV. Test-First | New logic tested first | ✅ | R13: tests first for status rules, sign-up enumeration and race, admin separation, shared claim FIFO and isolation, waiting limit race |
| V. Simplicity First | No new service, broker or cache | ✅ | Same api, same web app (lazy route chunk), same queue; in-memory rate limiter as today; no new package |
| VI. Resilient, Idempotent Pipeline | Pull model, idempotent results, no inbound port | ✅ | Worker unchanged; `next` still returns the held job; result upsert by `(user_id, source identity)` with the job's `user_id` |
| VII. Configuration over Hard-Coding | Limits in config | ✅ | `SIGNUP_*`, `SHARED_WORKER_ENABLED`, `ADMIN_*`, `videos.maxWaitingPerUser`, `admin.pageSize` (data-model §7) |
| Workflow: phase B only after legal advice | Multi-user code ships switched off | ✅ | `SIGNUP_ENABLED=false`, `SHARED_WORKER_ENABLED=false` by default (R1); quickstart §4 is the opening checklist |
| Workflow: human approval | Principle III change; production migration | ✅ | Owner approved the amendment on 2026-12-12 (review the diff before commit); migration approval in quickstart §1 |

Changes from the spec found during planning (not constitution violations):

| Change | Reason |
|---|---|
| The shared worker prepares at most `dailyVideoLimit` videos per day for **all** learners (default 1) | Existing worker rule (spec 001 FR-016). The operator raises it when opening phase B (quickstart §4). SC-010 holds only when no other video is waiting **and** the daily limit is not reached |
| FR-043 (max 3 waiting videos) also applies to the owner | Spec says "each learner"; the owner rarely has more than 1 waiting because of the daily limit |
| UI text is Vietnamese, as in the rest of the web app | The app has no i18n; spec English messages are the meaning (`contracts/ui-text.md`) |
| `seed:user` on an existing pending account does not activate it | Activation should go through the audited admin action (R12) |
| A disabled learner keeps a valid access token for up to 15 min | Matches FR-034 "within 15 minutes"; avoids a DB lookup on every learner request (R2) |

## Project Structure

### Documentation (this feature)

```text
specs/003-sign-up-user-admin/
├── spec.md
├── plan.md                     # this file
├── research.md                 # Phase 0 (R1–R13)
├── data-model.md               # Phase 1 (delta)
├── quickstart.md               # Phase 1
├── contracts/
│   ├── public-api-delta.md     # meta, signup, login/refresh/confirm codes, videos 409
│   ├── admin-api.md            # /api/admin/*
│   ├── ingest-api-delta.md     # shared claim, status check; bodies unchanged
│   ├── setup-cli.md            # seed:user, seed:admin, device:share
│   └── ui-text.md              # routes and Vietnamese UI text, data-handling note draft
├── checklists/requirements.md
└── tasks.md                    # Phase 2 (/speckit-tasks)
```

### Source Code (files touched or added)

```text
packages/contracts/
├── openapi.yaml                       # /meta, /auth/signup, new problem codes, /admin/*
└── src/generated/                     # regenerated

apps/api/
├── package.json                       # seed:owner → seed:user; + seed:admin, device:share
├── README.md                          # command names
├── prisma/schema.prisma               # UserStatus, AuditKind; users/devices columns; Admin, AdminSession, AuditEvent
├── prisma/migrations/<ts>_signup_admin/
├── prisma/seed-fixture-lesson.ts      # message names seed:user
└── src/
    ├── common/config/config.ts        # signup.*, sharedWorker.enabled, admin.*, defaults.videos/admin
    ├── common/rate-limit/fixed-window-limiter.ts   # NEW (extracted)
    ├── meta/meta.controller.ts        # NEW: GET /meta
    ├── auth/
    │   ├── auth.controller.ts         # POST /auth/signup; comment updated
    │   ├── auth.service.ts            # signup(); status checks in login/refresh; last_sign_in_at
    │   ├── signup-rate-limiter.ts     # NEW
    │   ├── login-rate-limiter.ts      # uses FixedWindowLimiter
    │   ├── seed-user.ts               # RENAMED from seed-owner.ts (seedUser)
    │   └── email.ts                   # NEW: normalizeEmail, maskEmail
    ├── admin/                         # NEW module
    │   ├── admin.module.ts
    │   ├── admin-auth.controller.ts   # login, logout, session
    │   ├── admin-auth.service.ts      # sessions, idle/absolute expiry
    │   ├── admin-session.guard.ts     # cookie + Origin check
    │   ├── admin-users.controller.ts  # list + actions
    │   ├── admin-users.service.ts     # conditional updates, token revoke
    │   ├── audit.service.ts           # append-only audit_events
    │   └── seed-admin.ts              # NEW CLI
    ├── devices/
    │   ├── ingest-device.guard.ts     # owner status + isShared on req.device
    │   ├── device-flow.service.ts     # confirm: active only
    │   └── device-share.ts            # NEW CLI (--list, --id, --off)
    ├── jobs/jobs.service.ts           # ClaimingDevice.isShared; shared/active claim
    ├── ingest/ingest.service.ts       # lockJob by device_id
    └── videos/videos.service.ts       # waiting limit with advisory lock

apps/api/test/
├── unit/                              # email mask, limiter, admin expiry, config
├── contract/                          # signup, admin, envelope key set
└── integration/                       # signup.spec, admin-auth.spec, admin-users.spec,
                                       # shared-worker.spec, account-status.spec; auth.spec (seed:user)

apps/web/src/
├── app/routes.tsx                     # /signup; lazy /admin/* chunk
├── app/meta.ts                        # NEW: useMeta() (GET /api/meta)
├── features/settings/LoginPage.tsx    # signup link; pending/disabled messages
├── features/settings/WorkersPage.tsx  # shared-worker note
├── features/signup/SignupPage.tsx     # NEW
├── features/videos/…                  # 409 too_many_waiting message
└── admin/                             # NEW, lazy-loaded
    ├── adminClient.ts                 # fetch with credentials: 'include'
    ├── AdminAuthContext.tsx
    ├── AdminLayout.tsx
    ├── AdminLoginPage.tsx
    └── UsersPage.tsx                  # list, filter, search, paging, actions, confirms

apps/web/tests/e2e/
└── signup-admin.spec.ts               # NEW

docs touched: MOVE-TO-NEW-MACHINE.md, specs/001…/quickstart.md (seed:user), CLAUDE.md (plan pointer)
```

**Structure Decision**: no new deployable or package. Admin back end is one new NestJS module
(`src/admin/`); admin front end is one lazy-loaded folder (`src/admin/`) in the same web app.
Each change sits beside the code it extends.

## Delivery Order (input for /speckit-tasks)

1. **Foundation**: migration + Prisma models; config values and switches (default off);
   `FixedWindowLimiter` extraction (existing login tests green); `email.ts`; OpenAPI delta and
   regenerated types; `GET /meta`.
2. **US1 + US2 (P1) Sign-up**: tests first (pending, duplicate same answer and timing path,
   20 parallel → 1 row, consent, 422 codes, 429, closed); `AuthService.signup`; login and
   refresh status checks; web `SignupPage` and login messages.
3. **US3 (P1) Admin sign-in**: tests first (separation in both directions, idle and absolute
   expiry, Origin check, rate limit); `admins`/`admin_sessions`, guard, controllers;
   `seed:admin`; web admin chunk, login page, session handling.
4. **US4 (P1) User list + approve/reject**: tests first (list fields only, search escaping,
   paging, `pendingCount`, approve/reject races → 409, audit rows); web `UsersPage`.
5. **US5 (P1) Shared worker**: tests first (FIFO across accounts, skips pending/disabled,
   results only to the job's account, same video in two accounts → two lessons, normal device
   unchanged, switch off → old behaviour, envelope key set); `is_shared`, guard, claim, lockJob;
   `device:share`; waiting limit (FR-043) with parallel-add test; `WorkersPage` note.
6. **US6 + US7 (P2) Disable/enable, set password**: tests first (refresh revoked, login 403,
   ingest 401, jobs skipped, data kept, device confirm 403); admin actions and web dialogs.
7. **US8 (P3) Links**: `/login` ↔ `/signup`; signed-in redirect; no `/admin` link test.
8. **Rename and docs**: `seed:owner` → `seed:user` everywhere (FR-050); README, quickstarts,
   `MOVE-TO-NEW-MACHINE.md`; `.env.example` gets the new variables (with `false` switches).
9. **E2E + regression**: Playwright sign-up → approve → sign-in → disable; full spec 001/002
   suites (SC-012).

## Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Phase B opened before legal advice | Copyright / YouTube terms exposure (PRD §10) | Switches default off; opening is a documented operator step (quickstart §4); constitution gate |
| Shared worker capacity: 1 machine, daily limit 1 by default | Learners wait days for lessons | Operator raises `dailyVideoLimit`; FR-043 caps each learner at 3 waiting; admin can see who signed up before approving |
| Many fake sign-ups | Long pending list | Per-IP limit (FR-011); approval needed; reject action; pending accounts use no worker time |
| A bug in the shared claim writes a result to the wrong account | Data leak between learners | All writes use `job.userId` from the locked row; integration test with two accounts and the same video; envelope has no user id to confuse |
| Admin cookie stolen (XSS) | Admin actions by an attacker | httpOnly cookie, `SameSite=Strict`, `Path=/api/admin`, Origin check, 30 min idle / 8 h max, audit trail; 2FA recommended before public release (spec Assumptions) |
| Disabled learner keeps access up to 15 min | Short abuse window | Accepted by FR-034; refresh tokens revoked at once |
| In-memory rate limits reset on api restart | Limit bypass right after a restart | Accepted at this scale (spec Assumptions); single api instance |
| The owner's machine processes other people's chosen videos | Privacy of learners | Consent note and checkbox (FR-013); job has no account data; owner reviews the note text |

## Complexity Tracking

No constitution violations (constitution 4.0.0). Choices a reviewer might question:

| Choice | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| Separate `admins` table + server-side sessions | FR-020 separation; FR-024 idle timeout and instant sign-out | A `role` column on `users` mixes credentials (one guard bug = learner becomes admin); admin JWT cannot do idle timeout without extra state |
| `audit_events` table | FR-012, FR-037 (1-year record, survives rejected accounts) | Log files rotate daily and are hard to keep and query for 1 year |
| Two release switches | Constitution 4.0.0 workflow gate | A long-lived branch would not be tested on main and would drift |
| Lazy-loaded admin chunk in the same web app | Keeps admin code out of the learner bundle (NFR-07) | A second web app is a new deployable (Principle V) |
