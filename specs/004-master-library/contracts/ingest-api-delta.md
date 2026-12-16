# Contract: Ingest API changes (worker ↔ api)

Delta on spec 001 `ingest-api.md`, spec 002 `ingest-audio-api.md` and spec 003
`ingest-api-delta.md`. Device token only, as today. Payloads still contain no account data.

## `GET /api/ingest/jobs/next` (changed)

- New job types in `types`: `transcribe_audio`, `estimate_level` (data-model §3 payloads).
- Claim set: own account's jobs; + jobs of every active account when shared (003); + library
  account jobs when `serves_library` (research R11).
- `204` with header `X-Daily-Cap-Reached: 1` when today's `WORKER_DAILY_JOB_CAP` is used up
  (research R7). The worker ends its run on this header.
- Every `transcribe*` payload has `limits.maxDurationS` and `levelEstimate { enabled, runs,
  maxWords }`.

## `POST /api/ingest/jobs/{id}/stage` (new)

Body `{ "stage": "downloading" }` (enum in data-model §3) → `204`. `409 job_not_held` when the
device does not hold the job. Rate-limited like other ingest calls. The worker ignores errors.

## `POST /api/ingest/jobs/{id}/fail` (changed)

Body gains optional `code`: `too_long`, `not_audio`, `no_speech`, `not_english`,
`download_failed`, `other`. `too_long`, `not_audio`, `no_speech`, `not_english` are final (no
retry) and release the quota use (research R6).

## `POST /api/ingest/jobs/{id}/audio-upload-url` (new, `transcribe_audio` only)

→ `200 { url, key, expiresIn }`: presigned PUT for the playback M4A (`audio/{jobId}.m4a`). The key
depends only on the job, so a repeated call gives the same key and a device can store at most
one object per job (security review M2).

## `POST /api/ingest/jobs/{id}/result` (changed)

- `transcribe` / `transcribe_audio`: the existing `TranscribeResult` plus optional
  `levelEstimate { level, confidence, reasons, hardWords, metrics, promptVersion, model }`;
  `transcribe_audio` also `{ audioKey, durationS }`. The api re-validates the estimate (drops
  it if invalid; the lesson is still stored), `HeadObject`-checks the playback file, deletes the
  original upload. `audioKey` must be exactly `audio/{jobId}.m4a` of this job (the key from
  `audio-upload-url`); any other key → `422 validation_error` (`/audioKey`) before any store call,
  and the attempt counts as failed (security review follow-up).
- `estimate_level`: body `{ levelEstimate }` only.

## Spec 002 folder import endpoints (changed)

`/api/ingest/audio-lessons/*` write to the library account and need a `serves_library` device:
others get `403 not_library_device`. The worker `import-audio` command prints this message:
"This worker is not allowed to add to the library. Ask the operator to run device:library."
The lesson body may include `levelEstimate` (same rules).

The lesson body may include `category` (added 2026-12-16, #20261216-212457): a library category
name, 1–60 characters, trimmed, letter case ignored. The api finds or creates it in the lesson's
transaction (audit `category_add`, detail `actor: worker` and the device id). Not used when the
answer is `200 created:false`. An empty name → `422 validation_error`. An api without this field
refuses it with `422`, so update the api before using `--category`.

Folder import playback key (security review follow-up; wire format unchanged): `upload-url`
answers `key` = `audio/{uuid}.m4a` where the uuid is derived from the request's `sha256` (a
hash of it, version 8), so every retry of the same file gets the same key and overwrites the
same object; the SHA-256 is not readable from the key. `PUT /audio-lessons/{sha256}` accepts
`audioKey` only when it is this key for the path's `sha256`; any other key →
`422 validation_error` (`/audioKey`) before any store call. When a parallel PUT of the same file
stored its lesson first, the api answers `200 created:false` like a repeated PUT.
