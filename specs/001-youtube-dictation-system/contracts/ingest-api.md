# Contract: Ingest API (worker ↔ api)

Used only by `apps/worker`. Auth: `Authorization: Bearer <device token>` (scope `ingest`).
Every request also sends `X-Ingest-Contract: 1`. The api accepts the current and the previous
major version (research R2). All bodies are validated against the JSON Schemas in
`ingest.schema.json`; unknown fields are rejected. Body limit 5 MB; rate limit per device.
Errors use RFC 9457 problem details. Data from the worker is untrusted (NFR-02).

## Device flow (registration)

| Step | Call | Notes |
|---|---|---|
| 1 | `POST /api/auth/device/start` `{deviceName}` | → `{deviceCode, userCode, verificationUrl, expiresIn, interval}`; no auth |
| 2 | learner opens web app, enters `userCode` | `POST /api/auth/device/confirm` (public API, learner JWT) |
| 3 | `POST /api/auth/device/token` `{deviceCode}` | `428 authorization_pending` until confirmed; then `200 {deviceToken}` exactly once; `410` when expired |

The worker stores `deviceToken` in the macOS Keychain (not in a file in the repo).

## Job calls

### `POST /api/ingest/jobs/next`
Request: `{"types": ["transcribe"]}` (the only worker job type since constitution 2.0.0; AI reports run in the api)

- `204` — no job.
- `200` — `JobEnvelope`:
  - transcribe: `{"jobId", "type": "transcribe", "attempt", "payload": {"youtubeId", "config": {"segmentation": {"pauseS", "maxWords", "maxSeconds"}, "asr": {"lowConfidenceScore"}}}}`
    — values from the api's server defaults (data-model.md §7); they override the worker's own config for that job.
- Repeated call (safe retry): if this device already holds a `processing` job, the api returns
  that same job again. The attempt count is not increased and the lock time is not refreshed,
  so the stuck-job reaper still applies.
- `429 ingest_rate_limited` with `Retry-After` when the device rate limit is exceeded
  (`INGEST_RATE_LIMIT_MAX` / `INGEST_RATE_LIMIT_WINDOW_S`, default 60 per 60 s; all `/jobs/*` calls).

### `POST /api/ingest/jobs/{jobId}/result`
- transcribe: `TranscribeResult` — `{pipelineVersion, title, durationS, words[], segments[], vocabItems[]}`
  - `segments[].translationVi` may be null (FR-013a).
  - `wordFrom`/`wordTo` (segments and vocabulary items) are word indexes **inclusive** on both
    ends: a one-word item has `wordFrom = wordTo`. Extra checks: segment `idx` unique,
    `0 ≤ start < end ≤ durationS`, `wordFrom ≤ wordTo < words.length`.
  - Segment `wordFrom`/`wordTo` index `words[]`. Vocabulary `wordFrom`/`wordTo` are positions
    of the whitespace-separated words of the segment's `text` (0-based, so word `k` of the
    segment is `words[segment.wordFrom + k]`), as `vocab_items.word_range` in data-model.md §2.
  - `vocabItems[].segmentIdx` + `wordFrom`/`wordTo` must lie inside the segment and the
    item text must match those words after normalisation (`normalizeTokens`): the item's
    tokens appear in order in the range's tokens, and the range starts with the item's first
    token and ends with its last one (so "picked up" matches "picked it up"). The api
    re-checks this and drops items that fail (F-22, Principle II — the api does not trust the
    worker's own check).
  - Upsert by `(user_id, youtube_id)` in one transaction. Segments are updated in place by
    `idx` (ids stay stable); segments no longer in the result are deleted; vocabulary is
    replaced; `edited_text` of a segment with the same `idx` and same text is kept.
- Responses:
  - `204` stored. A repeated call for a job this device already finished (`done`) also
    returns `204` and writes nothing (safe retry).
  - `404 job_not_found` — unknown job id, or a job of another user (per-user isolation,
    Principle III: another user's job is never revealed).
  - `409 job_not_held` — job held by another device of the same user.
  - `409 job_not_processing` — job is not `processing` (for example re-queued by the reaper).
  - `422` schema or validation error (job goes to `queued`/`failed` by attempt count; the
    error is stored without the submitted values).
  - `429 ingest_rate_limited`.

### `POST /api/ingest/jobs/{jobId}/fail`
`{"error": "string ≤ 2000 chars", "retryable": true|false}` → `204`. `retryable=false`
(for example "video cannot be embedded / is private") marks the job `failed` at once.
A repeated call for a job this device already gave back (`queued` or `failed`) returns `204`
and changes nothing; attempts are counted only when a job is claimed. Same `404`/`409`/`429`
rules as `result`.

## Rules the worker must follow

- Delete the audio file in a `finally` block after every job (FR-017).
- Never send audio or transcripts to an external AI service; all worker AI runs locally (constitution 2.0.0, Principle I).
- At most `dailyVideoLimit` transcribe jobs per local day; never two jobs in parallel (FR-016).
