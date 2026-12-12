# Contract: Setup commands (operator)

All three run on a machine with `DATABASE_URL` (locally, or `docker compose exec api …` on the
VPS). Passwords are typed at a hidden prompt, twice; they are never read from arguments and
never printed or logged. Exit code `0` on success, `1` on a usage or validation error, `2` when
the database cannot be reached.

## `npm run seed:user -w apps/api -- --email <email>`

Replaces `seed:owner` (removed; no alias, FR-050).

- New email → creates a learner account with status `active`, email trimmed and lower-cased,
  no data-note acceptance. Prints `created <id>`.
- Existing email → sets the new password, revokes all refresh tokens, **keeps the status**.
  Prints `updated <id>`.

## `npm run seed:admin -w apps/api -- --email <email>`

- New email → creates an admin account. Prints `created <id>`.
- Existing admin email → sets the new password and revokes all admin sessions. Prints
  `updated <id>`.

## `npm run device:share -w apps/api -- --id <device-uuid> [--off]`

- Marks (or with `--off` unmarks) a registered, not revoked device as shared. Prints
  `shared <id> (owner <masked email>)` or `not shared <id>`.
- Unknown or revoked device → exit `1` with `device not found or revoked`.
- Has effect only when `SHARED_WORKER_ENABLED=true` on the api.
- `npm run device:share -w apps/api -- --list` prints every not-revoked device: id, name,
  owner (masked email), shared yes/no, last seen. Use it to find the id.
