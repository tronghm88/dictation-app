# Contract: Ingest API changes (worker ↔ api)

Delta on `specs/001-youtube-dictation-system/contracts/ingest-api.md` and
`specs/002-audio-file-dictation/contracts/ingest-audio-api.md`. **The worker code does not
change**: request and response bodies stay the same. Only the server behaviour below changes.

## Every `/api/ingest/*` call

`401 invalid_device_token` also when the account that owns the device is not `active`
(pending cannot happen in practice; disabled is the real case). The worker already treats
`401` as "stop and ask to register again", which is the wanted behaviour while disabled.

## `POST /api/ingest/jobs/next`

| Device | `SHARED_WORKER_ENABLED` | Jobs it can claim |
|---|---|---|
| normal (`is_shared = false`) | any | oldest `queued` job of its own account, if the account is `active` (as today + status check) |
| shared (`is_shared = true`) | `false` | same as a normal device |
| shared | `true` | oldest `queued` job of **any** `active` account, by `created_at` (FIFO across accounts) |

The response body is unchanged:
```json
{ "jobId": "uuid", "type": "transcribe", "attempt": 1,
  "payload": { "youtubeId": "dQw4w9WgXcQ", "config": { "segmentation": {}, "asr": {} } } }
```
It MUST NOT gain any account field (`userId`, email, settings, time zone). A contract test
checks the exact key set (FR-042).

## `POST /api/ingest/jobs/{id}/result` and `/fail`

The job is found by `id` and must be held by the calling device (`device_id`), whatever its
`user_id`. Not found or not visible to the device → `404 job_not_found`; held by another device
→ `409 job_not_held` (unchanged codes). All writes use the job's `user_id` (FR-041). A result for
an account that became `disabled` while the job was running is still stored (spec edge case).

## Audio import endpoints (spec 002)

Unchanged. They store lessons for the device's own account, also for a shared device.
