# Contract: Public API changes (web ↔ api)

Delta on `packages/contracts/openapi.yaml` (spec 001). Learner JWT on every call; every query
is scoped by `user_id`. A lesson of another user answers `404 not_found` (never `403`), so its
existence is not revealed (SC-006).

## Schema `Video` (changed)

```yaml
Video:
  type: object
  properties:
    id: { type: string, format: uuid }
    source: { type: string, enum: [youtube, audio] }        # new
    youtubeId: { type: [string, 'null'] }                    # was: string
    title: { type: [string, 'null'] }
    durationS: { type: [number, 'null'] }
    status: { type: string, enum: [queued, processing, ready, failed] }
    lastError: { type: [string, 'null'] }
    createdAt: { type: string, format: date-time }
```
`youtubeId` is null if and only if `source = audio`. `Lesson.video` uses the same schema, so the
lesson page knows the source. No audio URL is embedded in `Video` or `Lesson`: lists and lesson
data stay cacheable, and links are issued only on demand.

## `GET /api/videos/{id}/audio` (new)

`200`:
```json
{ "url": "https://…", "expiresAt": "<date-time>" }
```
A presigned GET URL for the lesson's playback file, valid for `audio.urlTtlS` seconds. The
response has `Cache-Control: no-store`.

- `404 not_found` — no such lesson for this user.
- `409 not_audio` — the lesson is a YouTube lesson.
- `502 audio_store_unavailable`, `503 audio_store_not_configured`.

## `DELETE /api/videos/{id}` (new)

- `204` — audio lesson deleted: the stored audio first, then the row and everything that
  cascades from it (FR-027).
- `404 not_found`.
- `409 not_deletable` — YouTube lessons cannot be deleted in this feature.
- `502 audio_store_unavailable` — the audio could not be deleted; nothing was changed.

## Unchanged

`POST /videos` (YouTube only; it still rejects anything that is not a YouTube link), lesson,
attempts, progress, notebook, stats, reports, streak.
