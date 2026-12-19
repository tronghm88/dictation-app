# Contract: Lesson editor and reports API

Two route families share the same bodies and answers (research R2):

| Family | Auth | Prefix | Library switch |
|---|---|---|---|
| Moderator | learner Bearer JWT + `ModeratorGuard` | `/moderation` | `404` when `LIBRARY_ENABLED=false` |
| Admin | admin session cookie (`AdminSessionGuard`) | `/admin` | works when off |

Errors use the existing problem format `{ code, detail, … }`. Common codes: `401
invalid_access_token` / admin `401`; `403 not_moderator` (role off, account not active);
`404 not_found` (not a ready, not removed library lesson — own lessons of learners are always
404); `422 invalid_body`.

## Role

### `GET /me/role` (learner JWT)
`200 { isModerator: boolean }` — read per request (FR-003).

## Editor

`{base}` = `/moderation/lessons/{videoId}` or `/admin/library/{videoId}/editor`.

### `GET {base}`
`200`
```json
{
  "video": { "id": "…", "source": "youtube|audio", "youtubeId": "…|null", "durationS": 612.4,
             "title": "…", "cefrLevel": "B1|null", "categoryId": "…|null", "tags": ["…"],
             "levelEstimate": { "level": "B2", "reasons": ["…"] } , "infoUpdatedAt": "…|null" },
  "timeline": {
    "version": 3, "savedAt": "…|null", "savedBy": "Minh|Moderator|Admin|null",
    "sentences": [
      { "id": "…", "idx": 0, "start": 1.20, "end": 4.85,
        "words": [ { "w": "Hello", "start": 1.25, "end": 1.60, "score": 0.98 } ],
        "translationPending": false, "openReports": 2 }
    ]
  },
  "config": { "longSentenceS": 15, "longSentenceWords": 25, "silenceS": 2, "gapS": 3,
              "nudgeS": 0.1, "minWordS": 0.05 }
}
```
Word timings appear only here (research R4). `savedBy` (FR-034a): for a moderator caller the
saver's name, "Moderator" when the saver has no name, or "Admin"; for the admin the full email
or "Admin". The same rule applies to `savedBy` in `history` and `409 timeline_conflict`.

### `PUT {base}/info`
Body `{ baseUpdatedAt: string|null, title: string, cefrLevel: Cefr|null, categoryId: uuid|null,
tags: string[] }` (tags rules of spec 004 FR-034).
`200` the `video` object. `409 info_conflict { savedAt }`; `422 invalid_title` (empty or > 200);
`404 category_not_found`.

### `PUT {base}/timeline`
Body (≤ 2 MB)
```json
{ "baseVersion": 3,
  "sentences": [ { "id": "…|absent", "start": 1.20, "end": 4.85,
                   "words": [ { "w": "Hello", "start": 1.25, "end": 1.60, "score": 0.98 } ] } ] }
```
The full desired list in order. `score` of a changed or added word must be `null` (the api
also forces it when `w` differs from the stored word at that position).
`200 { version, summary: {unchanged, changed, added, retired}, sentences: [ …as GET… ] }`.
`409 timeline_conflict { savedAt, savedBy }`; `422 invalid_timeline { problems: [ { index,
code: "end_before_start|overlap|outside_media|no_words|no_sentences|word_too_long|words_out_of_order",
detail } ] }`; `413 payload_too_large`.

### `GET {base}/history`
`200 { versions: [ { version, savedAt, savedBy, restoredFrom, summary, sentencesBefore,
sentencesAfter } ] }` newest first.

### `POST /admin/library/{videoId}/editor/restore` (admin only)
Body `{ version: int, baseVersion: int }` → same as `PUT timeline` (a new version with
`restoredFrom`). No moderator route.

### Removed: `PUT /admin/library/{id}/meta`
Replaced by `PUT /admin/library/{id}/editor/info` (analyze D1). Removed from `openapi.yaml`; the
admin lesson page links to the editor's Info tab. `PUT /admin/library/category` (bulk) is unchanged.

## Reports

`{reports}` = `/moderation/reports` or `/admin/reports`.

### `GET {reports}?status=open|resolved|dismissed&videoId=…&page=1`
Library lessons only, and only reports made while the lesson was a library lesson
(`segment_reports.on_library`; FR-037, security review M1). Grouped by sentence, newest report first, 50 groups per page.
```json
{ "items": [ {
    "segmentId": "…", "videoId": "…", "videoTitle": "…", "idx": 11, "retired": false,
    "snapshotText": "…", "snapshotStart": 40.1, "count": 2, "latestAt": "…",
    "reports": [ { "id": "…", "kind": "wrong_answer", "note": "…|null", "createdAt": "…",
                   "status": "open", "reporterLabel": "Minh|a***@gmail.com",
                   "statusNote": null, "statusChangedAt": null } ] } ],
  "page": 1, "total": 5 }
```
`reporterLabel` = the reporter's name, or the masked email when they have no name. Admin answers
add `reporterName` and `reporterEmail` per report. Moderator answers never contain a full email
or a user id (FR-034).

Decisions at implementation (2026-12-19): without `status` the list shows `open` only; path
templates are `{videoId}` and `{reportId}` exactly as written here (contract tests look them up
literally); schemas are named `SegmentReport*` (`Report` is the AI report); 422 bodies may carry
`validation_error` (schema) or the named codes (checked in code).

### `GET /moderation/reports/count` · `GET /admin/reports/count`
`200 { open: int, byVideo: { "<videoId>": int } }` — for the button badge (FR-009).

### `PUT {reports}/{reportId}/status`
Body `{ status: "open|resolved|dismissed", note: string|null (≤ 500) }` → `200` the report.
`404` for reports on non-library lessons and for reports made before the lesson became a library
lesson (`on_library = false`).

## Learner API changes

- `GET /videos/{id}/lesson`: `segments` are active sentences only; `+ timelineVersion: int`.
- `POST /attempts`, `PATCH /attempts/{id}`, `POST /attempts/{id}/finish`,
  `PUT /progress/{videoId}`: optional `timelineVersion`; `409 lesson_updated { timelineVersion }`
  when it differs or the sentence is retired (FR-032).
- `POST /segments/{id}/report`: unchanged body; also stores `video_id` and the snapshot.
- Library list items for moderators: `+ openReports: int` (FR-009).

## Admin users API change

### `PUT /admin/users/{id}/moderator`
Body `{ enabled: boolean }` → `200` the user row (`+ isModerator`). `409 not_active` when turning
on for a pending or disabled account. `GET /admin/users?moderator=true` filters (FR-004).
Audit `moderator_on|moderator_off`.
