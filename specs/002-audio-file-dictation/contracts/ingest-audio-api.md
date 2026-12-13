# Contract: Ingest API — audio lessons (worker ↔ api)

Extends `specs/001-youtube-dictation-system/contracts/ingest-api.md`. Same rules apply: device
token (`Authorization: Bearer`, scope `ingest`), `X-Ingest-Contract: 1`, JSON Schema validation
with unknown fields rejected, 5 MB body limit, per-device rate limit, RFC 9457 problem details,
and data from the worker is untrusted. The new JSON Schemas (`AudioLookupRequest`,
`AudioLookupResponse`, `AudioUploadUrlRequest`, `AudioUploadUrlResponse`, `AudioLessonIn`) are
added to `packages/contracts/schemas/ingest.schema.json`; the worker regenerates its pydantic
models from it (`scripts/gen_models.py`). The change is additive, so the contract major stays
`1`.

All calls act on the account of the device's owner (FR-002). A lesson of another user is never
revealed.

Every call below may answer `503 audio_store_not_configured` when the api has no storage
settings, and `429 ingest_rate_limited` with `Retry-After`.

## `POST /api/ingest/audio-lessons/lookup`

Asks which files are already imported, and returns the settings for this import.

Request:
```json
{ "sha256": ["<64 hex>", "..."] }
```
1–1000 unique items.

`200`:
```json
{
  "imported": [{ "sha256": "<64 hex>", "videoId": "<uuid>", "title": "Episode 12" }],
  "config": {
    "segmentation": { "pauseS": 0.6, "maxWords": 30, "maxSeconds": 15 },
    "asr": { "lowConfidenceScore": 0.5 },
    "audio": { "maxDurationS": 5400, "maxBytes": 52428800 }
  }
}
```
`imported` lists only the fingerprints that have a lesson for this user. `segmentation` and `asr`
are the same server defaults that `jobs/next` sends; they win over the worker's own config.

## `POST /api/ingest/audio-lessons/upload-url`

Request:
```json
{ "sha256": "<64 hex>", "sizeBytes": 2345678, "contentType": "audio/mp4" }
```
- `422` when `sizeBytes > audio.maxBytes` (`audio_too_large`) or `contentType` is not `audio/mp4`.
- `409 already_imported` when this user already has a lesson with this fingerprint (body has
  `videoId`).

`200`:
```json
{ "url": "https://…", "method": "PUT", "headers": { "Content-Type": "audio/mp4" }, "expiresAt": "<date-time>" }
```
The worker uploads the file body with exactly these headers. The URL is never logged by the api
or the worker (it is a bearer credential until it expires).
Update (spec 004 and the security review follow-up): the answer also has `key`, the playback key
of this file (`audio/{uuid}.m4a`, the uuid derived from `sha256`; the same for every retry). The
lesson body sends it back as `audioKey`; see `specs/004-master-library/contracts/ingest-api-delta.md`.

## `PUT /api/ingest/audio-lessons/{sha256}`

Stores the lesson after the upload. Body `AudioLessonIn`:
```json
{
  "title": "Episode 12 - Daily Routines",
  "sourceName": "Episode 12 - Daily Routines.mp3",
  "result": { "...": "TranscribeResult, same schema as jobs/{id}/result" }
}
```

The api, in this order:
1. Validates the body. `result` gets the same checks as a YouTube result
   (`checkTranscribeResult`, vocabulary re-check; items that fail are dropped).
2. Checks `result.durationS ≤ audio.maxDurationS`; otherwise `422 audio_too_long`.
3. If a lesson with this fingerprint exists for the user → `200 {"videoId", "created": false}`
   and **writes nothing** (FR-006: the existing lesson and history are not changed).
4. `HeadObject` on `audio/{userId}/{sha256}.m4a`: missing → `422 audio_not_uploaded`; larger than
   `audio.maxBytes` → `422 audio_too_large` (and the object is deleted). The store cannot be
   reached → `502 audio_store_unavailable`.
5. In one transaction: creates the `videos` row (`source = audio`, `status = ready`, title,
   duration, `audio_*`, `pipeline_version`) and stores words, segments and vocabulary with the
   shared `storeLessonData`. A parallel duplicate PUT hits `UNIQUE (user_id, audio_sha256)`; the
   api then answers like step 3.

`201 {"videoId": "<uuid>", "created": true}`.

Safe to repeat: a retried PUT after a network error returns `200 created:false`.

## Rules the worker must follow

- Hash, read and convert the original file only; never change, move or delete it (FR-024c).
- Converted files live in a temporary work folder that is deleted in `finally`.
- Never send audio or transcripts to an external AI service (constitution 3.0.0, Principle I).
  The only places audio goes are the presigned upload URL and the local disk.
- Do not count imports against `dailyVideoLimit` (FR-012).
