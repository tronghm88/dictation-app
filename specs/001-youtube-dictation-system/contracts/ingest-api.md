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
  - transcribe: `{"jobId", "type": "transcribe", "attempt", "payload": {"youtubeId", "config": {segmentation…}}}`

### `POST /api/ingest/jobs/{jobId}/result`
- transcribe: `TranscribeResult` — `{pipelineVersion, title, durationS, words[], segments[], vocabItems[]}`
  - `segments[].translationVi` may be null (FR-013a).
  - `vocabItems[].segmentIdx` + `wordFrom`/`wordTo` must lie inside the segment and the
    item text must match those words after normalisation; the api re-checks this and drops
    items that fail (F-22, Principle II — the api does not trust the worker's own check).
  - Upsert by `(user_id, youtube_id)`; segments and vocabulary of the video are replaced in
    one transaction; `edited_text` of a segment with the same `idx` and same text is kept.
- Responses: `204` stored; `409` job not held by this device or not `processing`;
  `422` schema or validation error (job goes to `queued`/`failed` by attempt count).

### `POST /api/ingest/jobs/{jobId}/fail`
`{"error": "string ≤ 2000 chars", "retryable": true|false}` → `204`. `retryable=false`
(for example "video cannot be embedded / is private") marks the job `failed` at once.

## Rules the worker must follow

- Delete the audio file in a `finally` block after every job (FR-017).
- Never send audio or transcripts to an external AI service; all worker AI runs locally (constitution 2.0.0, Principle I).
- At most `dailyVideoLimit` transcribe jobs per local day; never two jobs in parallel (FR-016).
