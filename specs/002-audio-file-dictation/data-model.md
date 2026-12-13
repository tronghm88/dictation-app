# Data Model: Audio File Dictation Lessons

Delta on `specs/001-youtube-dictation-system/data-model.md`. Only changed or new items are listed.
All other tables (`segments`, `words`, `vocab_items`, `practice_sessions`, `segment_attempts`,
`lesson_progress`, `notebook_entries`, …) are unchanged: they reference `video_id` and work for
both sources (research R6, R10).

## 1. `videos` (changed)

The table keeps its name. In the product, a row is a **lesson**, and `source` says what it was
built from.

| Column | Type | Change | Rule |
|---|---|---|---|
| `source` | enum `lesson_source` (`youtube`, `audio`) | **new**, NOT NULL, default `youtube` | Existing rows become `youtube` |
| `youtube_id` | text | **now NULL-able** | NOT NULL when `source = youtube`, NULL when `audio` |
| `audio_sha256` | char(64) | **new**, NULL-able | Lower-case hex SHA-256 of the original file. NOT NULL when `source = audio`, NULL otherwise |
| `audio_key` | text | **new**, NULL-able | Object key in the store, `audio/{user_id}/{audio_sha256}.m4a`. NOT NULL when `source = audio` |
| `audio_bytes` | bigint | **new**, NULL-able | Size of the stored playback file, from `HeadObject` |
| `source_name` | text | **new**, NULL-able | Original file name (with extension), max 255 chars. Shown nowhere; kept for support |
| `title` | text | unchanged | For audio: the file name without its extension (FR-020), trimmed, max 200 chars; never changed by a later import of the same content |
| `duration_s`, `status`, `last_error`, `pipeline_version` | | unchanged | Audio lessons are created directly as `ready`; `queued`/`processing`/`failed` are not used for audio (failures are reported by the command only, spec US3 scenario 3) |

Constraints:
- `UNIQUE (user_id, youtube_id)` stays (Postgres treats NULLs as distinct, so audio rows do not
  collide).
- **new** `UNIQUE (user_id, audio_sha256)`.
- **new** `CHECK ((source = 'youtube' AND youtube_id IS NOT NULL AND audio_sha256 IS NULL AND audio_key IS NULL)
  OR (source = 'audio' AND youtube_id IS NULL AND audio_sha256 IS NOT NULL AND audio_key IS NOT NULL))`.

Migration: one Prisma migration. It adds the enum and columns, sets `source = 'youtube'` on
existing rows, drops NOT NULL on `youtube_id`, and adds the unique index and the check. No data
is rewritten. It is reversible as long as no audio rows exist.

Code impact: `VideoDto.youtubeId` becomes `string | null`, and `VideoDto` gets `source`.
`IngestService.next` only claims jobs of YouTube rows (audio rows have no jobs), so its
`youtubeId` read stays non-null by construction; it asserts this.

## 2. Object store (new, outside Postgres)

| Item | Value |
|---|---|
| Bucket | one private bucket, name from `AUDIO_STORE_BUCKET` |
| Key | `audio/{user_id}/{audio_sha256}.m4a` |
| Content type | `audio/mp4` |
| Content | AAC-LC mono 64 kbit/s, `+faststart` (research R4) |
| Lifecycle | created by the import; replaced by a retried upload of the same file; deleted with the lesson (FR-027) |

Orphans: an object whose lesson was never stored (upload succeeded, `PUT` lesson failed, file
never retried). It is harmless (private and owner-scoped) and is replaced if the file is imported
again. Update (security review follow-up): the api's orphan sweep (`AUDIO_SWEEP_*`,
`apps/api/README.md`) deletes objects under `audio/` and `uploads/` that no `videos` row and no
queued/processing job references, once they are older than `AUDIO_SWEEP_GRACE_H` (24 h).

## 3. Import run (worker only, not stored on the server)

Kept in memory and printed at the end; also written to the worker's daily log.

| Field | Rule |
|---|---|
| `folder` | absolute path |
| `startedAt`, `endedAt` | local time |
| `files[]` | `{name, sha256?, outcome: imported | skipped | failed, reason?, lessonId?, seconds}` |
| reasons | `already imported`, `not a supported audio file`, `too long (max N min)`, `no speech found`, `not English`, `cannot read file`, `storage full`, `storage unavailable`, `api unavailable`, `rejected by the api: …` |

## 4. Configuration (new keys, Principle VII)

api server defaults (`apps/api/src/common/config/config.ts`, returned by `lookup`):

| Key | Default |
|---|---|
| `audio.maxDurationS` | 5400 |
| `audio.maxBytes` | 52428800 (50 MB: the store's file size limit, 004 research R10) |
| `audio.urlTtlS` | 1800 |
| `audio.uploadUrlTtlS` | 900 |

api environment (secrets and endpoint; never committed or logged):
`AUDIO_STORE_ENDPOINT`, `AUDIO_STORE_REGION`, `AUDIO_STORE_BUCKET`, `AUDIO_STORE_ACCESS_KEY_ID`,
`AUDIO_STORE_SECRET_ACCESS_KEY`, `AUDIO_STORE_FORCE_PATH_STYLE` (default `true`). When any of the
first five is missing, audio endpoints return `503 audio_store_not_configured`.

worker `config.json`: `audioExtensions` (default `[".mp3", ".m4a", ".wav", ".aac", ".ogg", ".flac"]`),
`audioBitrateKbps` (64), `audioChannels` (1), `ffprobePath` (default `ffprobe`).

## 5. Validation rules (untrusted worker data, Principle III)

- `sha256` path parameter and body fields: `^[0-9a-f]{64}$`.
- `title`: 1–200 chars after trim; control characters removed.
- `sourceName`: 1–255 chars.
- `durationS`: `0 < durationS ≤ audio.maxDurationS`.
- Lesson body: the same `TranscribeResult` schema and `checkTranscribeResult` / vocabulary
  re-check as YouTube results.
- Object: must exist, `ContentLength ≤ audio.maxBytes`, `ContentType = audio/mp4`; otherwise
  `422 audio_not_uploaded` / `422 audio_too_large`.
