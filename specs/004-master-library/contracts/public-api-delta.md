# Contract: Public API changes (learner web ↔ api)

Delta on `specs/001-youtube-dictation-system/contracts`, `specs/002-audio-file-dictation/
contracts/public-api-delta.md` and `specs/003-sign-up-user-admin/contracts/public-api-delta.md`.
All routes need the learner JWT as today.

## Schema `Video` (changed)

New fields:

| Field | Type | Notes |
|---|---|---|
| `origin` | `"mine" \| "library"` | label in the list (FR-005). A lesson moved from me shows `library` |
| `category` | `{ id, name } \| null` | library only |
| `level` | `"A1"…"C2" \| null` | library: admin-confirmed level only; mine: `null` |
| `levelEstimate` | `{ level, confidence, reasons[], hardWords[] } \| null` | **mine only** (FR-043); never sent for library lessons |
| `tags` | `string[]` | library only, else `[]` |
| `canCorrect` | boolean | `false` on library lessons (FR-030a) |
| `suggestion` | `null \| { status: "pending" \| "approved" \| "rejected" }` | mine only |
| `progress` | `null \| { stage, queuePosition, capReached }` | when `status` is `queued` or `processing` (FR-028) |
| `cancellable` | boolean | `true` only while `queued` and the lesson is mine (FR-028a) |
| `errorCode` | string \| null | `too_long`, `not_audio`, `no_speech`, `not_english`, … for `failed` |

`progress.stage`: `waiting` (job queued) or the worker stage (`downloading`, `transcribing`, …).

## `GET /api/videos` (changed)

Query (all optional): `origin=mine|library`, `categoryId` (a category id, or `none` for library
lessons without a category; `none` added 2026-12-14, #20261214-203557), `level`, `tag`
(repeatable; all must match). Returns own lessons (every status) + readable library lessons
(research R2) that are `ready` (changed 2026-12-14, #20261214-203557; was: "own lessons +
readable library lessons"), newest first. Filters by
category/level/tag apply to library lessons only (FR-035). Library lessons without a category or
level are included only when no category/level filter is set (FR-036).

## `GET /api/library/filters` (new)

`200 { categories: [{ id, name }], levels: ["A1"…"C2"], tags: ["…"] }` — only values used by
readable library lessons. `404 not_found` when the learner cannot see the library.

## `GET /api/library/categories` (new, 2026-12-14, #20261214-203557)

`200 { categories: [{ id, name, lessonCount }], uncategorizedCount }` — categories in the admin's
order with the number of ready library lessons the learner may read; categories with none are
left out. `404 not_found` when the learner cannot see the library (FR-038a, FR-038c).

## `GET /api/me/limits` (new)

`200 { dailyLessonQuota: 1 | null (unlimited), usedToday: 0, resetsAt: "2026-12-14T00:00:00+07:00",
libraryAccess: true, libraryEnabled: true, maxYoutubeMin: 30, maxAudioMb: 50, maxAudioMin: 30 }`.

## `POST /api/videos` (changed: YouTube link)

New answers before anything is queued:
- `409 quota_reached` — `{ quota, resetsAt }` (FR-022).
- `409 too_many_waiting` (003, unchanged).
A video that is also a library lesson is accepted as the learner's own lesson; the answer has
`alsoInLibrary: true` (edge case).

## `POST /api/videos/audio` (new: learner upload, spec 002 US5)

`multipart/form-data` with exactly one part `file`. Checks in this order:
0. `409 upload_in_progress` — the learner already has an upload in progress; `503 upload_busy`
   with `Retry-After` — `LEARNER_UPLOAD_MAX_CONCURRENT` (default 4) uploads are in progress
   (both before the body is read; security review M1).
1. `409 quota_reached` (before the body is read).
2. `413 file_too_large` — `Content-Length` > `LEARNER_AUDIO_MAX_MB` (before the body is read).
3. `422 not_audio` — first bytes are not a supported format.
4. `409 duplicate_audio` — `{ videoId }` of the learner's existing lesson with the same content.
5. `503 audio_store_not_configured` / `503 upload_unavailable` (store full or down).

`201` → `Video` (`status: queued`). A broken upload leaves no object, no lesson and no quota use
(FR-019). More than one file → `422 one_file_only`.

## `DELETE /api/videos/{id}` (changed)

Own lessons only (library lessons: `404`).
- `queued` → cancel: removes lesson + job + uploaded original, gives the quota slot back,
  `204`. If the worker claimed it meanwhile: `409 already_started`.
- `processing` → `409 already_started`.
- `ready` / `failed` → delete as spec 002 FR-027 (audio object too); the quota is not given back.

## `POST /api/videos/{id}/suggest` (new)

Own `ready` lesson, learner has library access and the library is on. `201 { status: "pending" }`.
`409 already_suggested`, `409 already_in_library`, `409 not_ready`, `404` otherwise.

## Segments (changed)

`PATCH /api/segments/{id}` (correct) on a library lesson → `403 library_read_only`.
`POST /api/segments/{id}/report` works on library lessons too (report is stored with the
learner's `user_id`).

## Read routes that now allow library lessons

`GET /api/lessons/{id}`, `GET /api/videos/{id}/audio`, practice session start / restart /
progress, notebook save from a library segment — all through `readableVideoWhere` (research R2);
anything else → `404 not_found` (SC-003).
