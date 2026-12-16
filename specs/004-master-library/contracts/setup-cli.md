# Contract: Server and worker commands

Delta on `specs/003-sign-up-user-admin/contracts/setup-cli.md` and
`specs/002-audio-file-dictation/contracts/import-audio-cli.md`.

## `npm run device:library -w apps/api -- --id <deviceId> [--off]` (new)

Needs `DATABASE_URL`. Sets or clears `devices.serves_library` (research R11). Prints
`library on <deviceId>` / `library off <deviceId>`. `--list` prints `id, name, account (masked),
shared, library, lastSeenAt`. Unknown or revoked device → exit 1 with a message. Writes an audit
row (actor `cli`).

## `npm run level:eval -w apps/api` (new)

Needs `DATABASE_URL`. Read-only. Prints for library lessons with an admin-confirmed level:
`checked N, exact X%, within one level Y%` (SC-011), and for lessons with ≥ 2 estimates of the
same prompt and model: `repeat agreement Z% (M lessons)` (SC-012), and for the check set
(lessons with a confirmed level): `valid estimate V% (K of N lessons, goal ≥ 95%)` (SC-013;
a stored estimate is a valid one). Counts only; no titles or text. Exit 0.

## `seed:user` (changed)

Refuses the library account's email (`library@system.invalid`) with exit 1.

## `worker import-audio <folder>` (spec 002, changed)

Adds lessons to the **library** (needs a `serves_library` device, else it stops before the
first file with the message in `ingest-api-delta.md`). Length limit from the api
(`LIBRARY_MAX_DURATION_MIN`, sent in the lookup answer). Prints the estimated level per file
when made, at the end of the progress line:
`[4/25] <name> … imported (3m12s, 142 sentences, level B1, estimate)`. Without an estimate the
line has no level part: `[4/25] <name> … imported (3m12s, 142 sentences)`.

`--category "<name>"` (added 2026-12-16, #20261216-212457) sets the library category of the
lessons this run adds; see `import-audio-cli.md`.

## `worker run-once` (changed)

- Ends the run when the api answers `204` with `X-Daily-Cap-Reached`.
- `dailyVideoLimit` in `config.json`: default 50; the lower of it and the api cap applies.
- Reports stages (`POST …/stage`) and runs the level step when the payload asks for it.
