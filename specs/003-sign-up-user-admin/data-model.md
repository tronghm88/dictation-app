# Data Model: Sign-Up and Admin User Management

Delta on `specs/001-youtube-dictation-system/data-model.md` and
`specs/002-audio-file-dictation/data-model.md`. Only changed or new items are listed. All
learner-data tables (`videos`, `jobs`, `segments`, notebook, practice, …) are unchanged and keep
`user_id` (constitution 4.0.0, Principle III).

One Prisma migration: `<ts>_signup_admin`. It adds enums, columns and tables, sets existing
users to `active`, and rewrites no learner data. It is reversible while no pending, disabled or
admin rows exist.

## 1. `users` (changed)

| Column | Type | Change | Rule |
|---|---|---|---|
| `status` | enum `user_status` (`pending`, `active`, `disabled`) | **new**, NOT NULL, default `pending` | Existing rows are set to `active` in the migration. `seed:user` creates `active` rows |
| `last_sign_in_at` | timestamptz | **new**, NULL | Set on every successful learner `POST /auth/login` (not on refresh). "Never" when NULL |
| `data_note_version` | text | **new**, NULL | Version of the data-handling note accepted at sign-up (R10). NULL for `seed:user` accounts |
| `data_note_accepted_at` | timestamptz | **new**, NULL | Time of acceptance. NOT NULL when `data_note_version` is NOT NULL |
| `email` | citext | unchanged type | New rows store it trimmed and lower-case (FR-003). The unique index makes duplicates impossible for any letter case |

Index: **new** `(status, created_at DESC)` for the admin list filter.

State transitions (FR-001, FR-033, FR-033a, FR-034, FR-035):

```text
            approve                disable
 pending ───────────► active ◄──────────────► disabled
    │                         enable
    │ reject
    ▼
 (row deleted; audit event keeps id + masked email)
```

- Only `pending → active` (approve), `pending → deleted` (reject), `active → disabled`,
  `disabled → active` exist. Any other request → `409 status_changed`.
- `disable` and admin `password` also set `revoked_at` on all `refresh_tokens` of the user.
- Rules by status:

  | Status | Learner sign-in | Refresh | Learner API with a valid access token | Own worker (`/ingest/*`) | Device confirm | Jobs claimed |
  |---|---|---|---|---|---|---|
  | pending | `403 account_pending` | — (never had a token) | — | — | — | never (cannot add videos) |
  | active | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
  | disabled | `403 account_disabled` | `401` | until the token expires (≤ 15 min) | `401` | `403 account_disabled` | skipped |

## 2. `devices` (changed)

| Column | Type | Change | Rule |
|---|---|---|---|
| `is_shared` | boolean | **new**, NOT NULL, default `false` | Set only by `device:share` (FR-040). Has effect only when `SHARED_WORKER_ENABLED=true` |

A shared device still belongs to one account (`user_id`), the owner in practice. Revoking it
works as today.

## 3. `jobs` (unchanged columns, changed use)

- `device_id` now identifies the holder of a job for any account: a shared device holds jobs
  whose `user_id` differs from its own `user_id`.
- New index `(status, created_at) WHERE status = 'queued'` for the shared claim across all
  accounts (the existing `(user_id, status, type, created_at)` stays for normal devices).

## 4. `admins` (new)

| Column | Type | Rule |
|---|---|---|
| `id` | uuid (v7) | PK |
| `email` | citext | UNIQUE; trimmed, lower-case |
| `password_hash` | text | Argon2id (same `hashPassword`) |
| `created_at` | timestamptz | default `now()` |

No relation to `users`. An email may exist in both tables; they are separate accounts.
Created and reset only by `seed:admin`.

## 5. `admin_sessions` (new)

| Column | Type | Rule |
|---|---|---|
| `id` | uuid (v7) | PK |
| `admin_id` | uuid | FK → `admins.id`, `ON DELETE CASCADE` |
| `token_hash` | char(64) | UNIQUE; SHA-256 hex of the 256-bit cookie token |
| `created_at` | timestamptz | Session start; expired when `now() - created_at > admin.maxSessionH` (8 h) |
| `last_seen_at` | timestamptz | Updated on each request (at most once per minute); expired when `now() - last_seen_at > admin.idleTimeoutMin` (30 min) |
| `revoked_at` | timestamptz NULL | Set on sign-out and on `seed:admin` password reset |

Expired and revoked rows may be deleted by the existing reaper schedule after 1 day (they hold
no audit value; sign-ins are in `audit_events`).

## 6. `audit_events` (new, append-only)

| Column | Type | Rule |
|---|---|---|
| `id` | uuid (v7) | PK |
| `at` | timestamptz | default `now()` |
| `kind` | enum `audit_kind` | `signup`, `admin_sign_in`, `admin_sign_in_failed`, `approve`, `reject`, `disable`, `enable`, `set_password` |
| `outcome` | text | For `signup`: `created`, `duplicate`, `rate_limited`, `invalid`, `closed`. For admin actions: `ok`, `status_changed`, `not_found` |
| `admin_id` | uuid NULL | The acting admin (no FK, so events outlive the admin row) |
| `target_user_id` | uuid NULL | The learner (no FK, so events outlive a rejected account) |
| `target_email_masked` | text NULL | `a***@example.com` form; admin actions only. NULL for `signup` events (FR-012: no email) |
| `ip` | inet NULL | Client address (`req.ip` after `trustProxy`) |

Rules: no password, token or full email in any column. The app only inserts rows (no update,
no delete). Kept at least 1 year (FR-037); there is no clean-up job in this feature.
`admin_sign_in_failed` for an unknown email stores no email at all.

Note on `duplicate` vs `created`: the row tells the operator what happened, but the learner
gets the same answer for both (FR-010).

## 7. Configuration (new values, Principle VII)

| Key | Env var | Default | Used by |
|---|---|---|---|
| `signup.enabled` | `SIGNUP_ENABLED` | `false` | R1 |
| `signup.rateLimit` | `SIGNUP_RATE_LIMIT_MAX`, `SIGNUP_RATE_LIMIT_WINDOW_S` | 5 / 900 | FR-011 |
| `signup.dataNoteVersion` | `SIGNUP_DATA_NOTE_VERSION` | `2026-12-1` | FR-013 |
| `sharedWorker.enabled` | `SHARED_WORKER_ENABLED` | `false` | R1, R8 |
| `admin.idleTimeoutMin` | `ADMIN_IDLE_TIMEOUT_MIN` | 30 | FR-024 |
| `admin.maxSessionH` | `ADMIN_MAX_SESSION_H` | 8 | FR-024 |
| `defaults.videos.maxWaitingPerUser` | — (server default) | 3 | FR-043 |
| `defaults.admin.pageSize` | — (server default) | 50 | FR-030 |

Worker side (existing, not changed in code): `dailyVideoLimit` (default 1) — see research R8.
