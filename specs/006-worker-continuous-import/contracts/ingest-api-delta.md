# Ingest API delta (worker ↔ api)

Delta on `specs/001-youtube-dictation-system/contracts/ingest-api.md` and the 002, 004, 005
deltas. Device token, `X-Ingest-Contract: 1` (additive change, no version bump), per-device rate
limit, all unchanged. Schemas go into `packages/contracts/schemas/ingest.schema.json` and
`openapi.yaml`; worker models are regenerated (`apps/worker/scripts/gen_models.py`).

## 1. `GET /ingest/library/categories` (NEW, R1)

`serves_library` devices only; another device → `403 not_library_device` (same code as the
audio-lesson calls).

```json
200 { "items": [ { "id": "0193…", "name": "Business", "position": 1, "lessonCount": 12 } ] }
```

`position` order; `lessonCount` = library rows with this category that are not removed.

## 2. `AudioLessonIn` (`PUT /ingest/audio-lessons/{sha256}`) — changed (R1)

| Field | Change |
|---|---|
| `categoryId` | NEW optional uuid. Unknown → `404 category_not_found` |
| `category` | name, as before; now used only together with `createCategory: true`. A name that does not exist without it → `404 category_not_found`; an existing name works without it |
| `createCategory` | NEW optional boolean, default `false` |

`categoryId` and `category` together → `422`. A file already in the library keeps its category
(unchanged).

## 3. `POST /ingest/jobs/next` — changed

- `types` may contain `list_youtube_source`.
- While the device has `youtube_cooldown_until > now()`, the api ignores `transcribe` and
  `list_youtube_source` in `types` (R6).
- For a `serves_library` device asking for `transcribe`, when no job is queued, the api may make
  and return the next playlist video as a normal `transcribe` envelope (R4). The worker sees no
  difference.

### New envelope: `list_youtube_source`

```json
{
  "jobId": "…",
  "type": "list_youtube_source",
  "attempt": 1,
  "payload": { "sourceKind": "channel", "sourceId": "@example", "maxItems": 200 }
}
```

`sourceKind` `playlist` → `sourceId` matches `^[A-Za-z0-9_-]{10,64}$`; `channel` → one of
`^@[A-Za-z0-9._-]{3,30}$`, `^channel/UC[A-Za-z0-9_-]{22}$`, `^(c|user)/[A-Za-z0-9._-]{1,100}$`.
The worker refuses any other value with `POST fail` `retryable: false, code: "invalid_payload"`.

## 4. `POST /ingest/jobs/{id}/result` for `list_youtube_source` (NEW body)

```json
{
  "title": "Example channel – Videos",
  "truncated": false,
  "items": [
    { "youtubeId": "dQw4w9WgXcQ", "title": "…", "durationS": 213, "liveStatus": null, "availability": "public" }
  ]
}
```

- `items` ≤ `maxItems`; `youtubeId` `^[A-Za-z0-9_-]{11}$`; `title` string ≤ 300 or null;
  `durationS` number 0–86 400 or null; `liveStatus` one of `not_live`, `is_live`, `is_upcoming`,
  `was_live`, `post_live` or null; `availability` string ≤ 40 or null. `additionalProperties:
  false`.
- `204`. The api applies the item checks (research R5) and sets the import to
  `awaiting_confirmation`. A repeated result for a done job is a no-op (as for other types).

## 5. `POST /ingest/jobs/{id}/fail` — changed (R5, R6)

New `code` values:

| Code | Final? | Api behaviour |
|---|---|---|
| `youtube_limited` | no | job → `queued`, attempt not counted; device cool-down set; answers **`200 { "cooldownUntil": "<ISO>" }`** |
| `worker_stopped` | no | job → `queued`, attempt not counted; `204` |
| `video_unavailable`, `members_only`, `age_restricted`, `not_embeddable`, `geo_blocked` | yes | `failed`; a playlist item becomes `left_out` and its library row is deleted |
| `invalid_payload` | yes | `failed` |
| `list_not_found` | yes | (`list_youtube_source`) import → `list_failed` |

All other codes and responses unchanged.
