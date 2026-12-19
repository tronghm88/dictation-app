# Contract: Learner and public API changes (web ↔ api)

Delta on `packages/contracts/openapi.yaml`. Errors use the existing RFC 9457 problem format
(`application/problem+json`, `code` member). Field errors use the existing
`validation_error` problem of `validateBody` (`apps/api/src/common/http/validate.ts`):
`errors: [{ "path": "/email", "message": "...", "keyword": "format" }]`. The `keyword` member
(the JSON Schema keyword that failed) is **new and additive**; the web app maps
`path` + `keyword` to its message (`contracts/ui-text.md`).

## `GET /api/meta` (new, public)

`200`, `Cache-Control: no-store`:
```json
{ "signupEnabled": false, "sharedWorkerEnabled": false }
```
Used by the web app to show the sign-up link, the sign-up form, and the shared-worker note.
Contains no other data.

## `POST /api/auth/signup` (new, public)

Request:
```yaml
SignupRequest:
  type: object
  required: [name, email, password, acceptDataNote]
  additionalProperties: false
  properties:
    name: { $ref: LearnerName }   # added 2026-12-19, #20261219-113633 (FR-002a)
    email: { type: string, format: email, maxLength: 320 }
    password: { type: string, minLength: 8, maxLength: 256 }
    acceptDataNote: { const: true }
```
The web form also has "password again"; it is checked in the browser and is not sent.
`LearnerName` (FR-002a): `minLength 1`, `maxLength 30`, `pattern ^[A-Za-z0-9]+( [A-Za-z0-9]+)*$`,
checked after the api trims the value. `GET/PATCH /me/settings` also carry `name` (FR-014);
see `packages/contracts/openapi.yaml`, the source of truth.

Responses:
- `202` — `{ "status": "pending" }`. The **same** body and about the same time for a new
  account and for an email that already has an account (FR-010). No cookie and no token are
  set: the person is not signed in (FR-007).
- `422 validation_error` — `errors[]` with `path` in `/name | /email | /password | /acceptDataNote`
  (or `/` with keyword `required` for a missing member) and `keyword` in
  `format | maxLength | minLength | pattern | required | const`.
- `429 too_many_signup_attempts` — `Retry-After` header (seconds) (FR-011).
- `404 signup_closed` — `SIGNUP_ENABLED=false`.

Server rules: email trimmed and lower-cased; `INSERT … ON CONFLICT (email) DO NOTHING`
with `status = 'pending'`, `data_note_version`, `data_note_accepted_at`; one `audit_events` row
(`kind = signup`) per attempt, without email.

## `POST /api/auth/login` (changed)

New answers, given **only after** the password is verified:
- `403 account_pending` — "Your account is waiting for approval."
- `403 account_disabled` — "This account is disabled. Contact the administrator."

A wrong password or an unknown email still gives `401 invalid_credentials`. An admin email
that is not also a learner email gives `401 invalid_credentials` (FR-020). On success,
`users.last_sign_in_at` is set.

## `POST /api/auth/refresh` (changed)

`401 invalid_refresh_token` when the user is not `active`. (Disable and admin set-password
already revoke all refresh tokens; this check also covers any token created in a race.)

## `POST /api/auth/device/confirm` (changed)

`403 account_disabled` when the learner is not `active`.

## `POST /api/videos` (changed)

New answer: `409 too_many_waiting` — `{ "limit": 3 }`, when the learner already has
`maxWaitingPerUser` videos with status `queued` or `processing` (FR-043). Adding a video the
learner already has still answers `200` with the existing video, whatever the count.

## `GET /api/devices` (unchanged)

The web app combines it with `GET /api/meta` for the shared-worker note (FR-044): the note
shows when `sharedWorkerEnabled` is true and the list has no device with `revokedAt = null`.
