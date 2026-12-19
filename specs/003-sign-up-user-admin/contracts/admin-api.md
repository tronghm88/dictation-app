# Contract: Admin API (admin web ↔ api)

New section `/api/admin/*` in `packages/contracts/openapi.yaml`, tag `admin`.

## Authentication

- `POST /api/admin/login` sets the cookie `admin_session` (httpOnly, Secure when
  `COOKIE_SECURE`, `SameSite=Strict`, `Path=/api/admin`, no `Expires`: a browser-session
  cookie). Every other `/api/admin/*` route needs a live session (`AdminSessionGuard`).
- A learner `Authorization: Bearer` token is ignored on `/api/admin/*`; the `admin_session`
  cookie is never sent to, and never read on, learner routes.
- `POST`/`PUT`/`DELETE` on `/api/admin/*` need `Origin` equal to `WEB_PUBLIC_URL`, otherwise
  `403 bad_origin`.
- No session, an unknown, revoked or expired session → `401 admin_session_required`
  (the web app goes to `/admin/login`).

## `POST /api/admin/login`

Request `{ "email": "...", "password": "..." }` (same limits as learner login).
- `200` — `{ "email": "admin@example.com", "idleTimeoutMin": 30, "maxSessionH": 8 }` + cookie.
- `401 invalid_credentials` — wrong email, wrong password, or a learner account (FR-022).
- `429 too_many_login_attempts` — `Retry-After` (FR-023, key `admin|email|ip`).

Audit: `admin_sign_in` or `admin_sign_in_failed`.

## `POST /api/admin/logout`

`204`; revokes the session and clears the cookie. Repeating it is a no-op.

## `GET /api/admin/session`

`200` — same body as login (used by the web app on start). `401` when not signed in.

## `GET /api/admin/users`

Query: `q` (optional, 1–320 chars, substring of email, case-insensitive), `status`
(optional: `pending | active | disabled`), `page` (optional, ≥ 1, default 1).

`200`:
```json
{
  "items": [
    {
      "id": "uuid",
      "name": "Anna",
      "email": "anna@example.com",
      "status": "pending",
      "createdAt": "2026-12-12T08:00:00Z",
      "lastSignInAt": null
    }
  ],
  "page": 1,
  "pageSize": 50,
  "total": 120,
  "pendingCount": 4
}
```
`name` is `null` when the learner has none; `q` matches part of the email or of the name
(FR-030, FR-031 changed 2026-12-19, #20261219-113633). Spec 004 added `libraryAccess` and
`dailyLessonQuota`; `packages/contracts/openapi.yaml` is the source of truth.
Order: `created_at DESC, id DESC`. `total` counts the filtered rows; `pendingCount` counts all
pending accounts. **No other field**: no settings, no counts of lessons, no learning data
(FR-032). A contract test fails if a new field is added without a spec change.

## Actions

All actions: `POST /api/admin/users/{id}/<action>`. `{id}` not a UUID or not found →
`404 not_found`. Wrong current status → `409 status_changed` with
`{ "currentStatus": "active" }` (or `null` when the row is gone). Each call writes one
`audit_events` row with the outcome.

| Action | From → to | Body | Success | Side effects |
|---|---|---|---|---|
| `approve` | `pending → active` | — | `200` user item | — |
| `reject` | `pending →` deleted | — | `204` | Row deleted; email free for a new sign-up |
| `disable` | `active → disabled` | — | `200` user item | All refresh tokens revoked |
| `enable` | `disabled → active` | — | `200` user item | — |
| `password` | `active`, `disabled` or `pending` (unchanged) | `{ "password": "..." }` (8–256) | `204` | Password hash replaced; all refresh tokens revoked. `422 validation_error` for a bad password |

The confirmation step (FR-033a, FR-034) is in the web UI; the api does not need a second call.
