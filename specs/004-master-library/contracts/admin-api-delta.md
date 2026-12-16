# Contract: Admin API changes (admin web ↔ api)

Delta on `specs/003-sign-up-user-admin/contracts/admin-api.md`. Same authentication, cookie,
`Origin` check, problem format and audit rules. All new routes are under `/api/admin/*`, tag
`admin`. Every change writes one `audit_events` row (data-model §6). The library routes work
whether `LIBRARY_ENABLED` is on or off (the admin may build the library first, FR-010).

## Users (changed)

`GET /api/admin/users` items get three fields (spec 004 FR-012, FR-021; the 003 contract test
"no other field" is updated to this list):

```json
{ "id": "uuid", "email": "…", "status": "active", "createdAt": "…", "lastSignInAt": "…",
  "libraryAccess": false, "dailyLessonQuota": { "mode": "default", "value": 1 } }
```
`dailyLessonQuota.mode`: `default` (value = current default) | `custom` (value 0–1000) |
`unlimited` (value null). The library account is never listed.

### `PUT /api/admin/users/{id}/library-access`
Body `{ "enabled": true }` → `200` user item. Only `active` or `pending` learners; `404` for
unknown ids and for the library account. Audit `library_access_on` / `_off`.

### `PUT /api/admin/users/{id}/daily-quota`
Body `{ "mode": "custom", "value": 3 }` | `{ "mode": "unlimited" }` | `{ "mode": "default" }`
→ `200` user item; `422 invalid_quota` outside 0–1000. Takes effect on the learner's next add.
Audit `quota_set` with old and new value.

### `GET /api/admin/users/{id}/lessons`
For "move to library" (FR-009a). `200 { items: [{ id, title, source, durationS, status,
createdAt }] }`, own lessons of that learner, newest first. Titles and metadata only; no
sentences, no progress (Principle III as amended).

## Library lessons

### `GET /api/admin/library`
Query: `q` (title substring), `categoryId`, `level`, `tag`, `status`, `removed=false|true`,
`page`. `200`:
```json
{ "items": [{
    "id": "uuid", "title": "…", "source": "youtube|audio", "durationS": 612.4,
    "status": "queued|processing|ready|failed", "origin": "admin_link|folder_import|suggestion|moved",
    "movedFrom": "ne***@example.com" , "category": { "id": "uuid", "name": "Business" },
    "cefrLevel": "B1", "tags": ["interview"],
    "levelEstimate": { "level": "B2", "confidence": "medium", "reasons": ["…"],
                       "hardWords": ["…"], "metrics": { "wpm": 152.1, "meanWords": 11.8,
                       "unclearShare": 0.04, "words": 4210 },
                       "promptVersion": "level-v1", "model": "…", "createdAt": "…" },
    "learnersStarted": 3, "createdAt": "…", "removedAt": null }],
  "page": 1, "pageSize": 50, "total": 12 }
```
`learnersStarted` = count of distinct learners with a practice session (a number only, FR-008).

### `GET /api/admin/library/{id}`
Same item plus `sentences: [{ idx, text, translationVi }]` for review (amended Principle III:
admins may read library lesson content).

### `POST /api/admin/library/youtube`
Body `{ "url": "…" }` → `201` item (`status: queued`, `origin: admin_link`). `409
already_in_library` with the existing id. No quota (FR-006). Audit `library_add_link`.

### `PUT /api/admin/library/{id}/meta`
Body `{ "categoryId": "uuid|null", "cefrLevel": "A1…C2|null", "tags": ["…"] }` → `200` item.
`422 invalid_tags` (> 10, length), `404 category_not_found`. Audit `library_meta_set`.

### `PUT /api/admin/library/category` (new, 2026-12-16, #20261216-212457)
Body `{ "videoIds": ["uuid", …], "categoryId": "uuid|null" }` (1–100 ids) → `200 { updated: n }`,
the number of lessons whose category changed. Level and tags stay. All or nothing: `404
not_found` when a lesson is not in the library (or was removed), `404 category_not_found`. Audit:
one `library_meta_set` per changed lesson (FR-038f).

### `POST /api/admin/library/{id}/estimate-level`
→ `202 { jobId }`. Creates an `estimate_level` job (counts toward the worker cap, no quota,
FR-044). `409 not_ready` unless `ready`. Audit `level_estimate_request`.

### `POST /api/admin/library/move`
Body `{ "userId": "uuid", "videoIds": ["uuid", …] }` (1–100) → `200 { moved: n }`. Only `ready`
own lessons of that learner; `409 already_in_library` for a YouTube id or audio content the
library already has (none are moved: all-or-nothing). Audit `library_move` (ids only).

### `POST /api/admin/library/{id}/remove`
Body `{ "mode": "return" | "delete" }`. `return` only when `origin = moved` and the original
learner still exists (`409 cannot_return` otherwise). `200 { mode }`. Effects: research R3.
Audit `library_remove` or `library_return`.

## Categories

- `GET /api/admin/categories` → `200 { items: [{ id, name, position, lessonCount }] }` by
  position.
- `POST /api/admin/categories` `{ "name": "Business" }` → `201`; `409 category_exists`.
- `PATCH /api/admin/categories/{id}` `{ "name": "…" }` → `200`; `409 category_exists`.
- `PUT /api/admin/categories/order` `{ "ids": ["uuid", …] }` (all ids, new order) → `200`;
  `422 order_mismatch` when the set differs.
- `DELETE /api/admin/categories/{id}` → `204`; `409 category_in_use { lessonCount }` (FR-032).

## Tags

`GET /api/admin/tags?prefix=job` → `200 { items: ["job interview", "jobs"] }` (≤ 20, library
lessons only, normalised prefix match).

## Suggestions

### `GET /api/admin/suggestions?status=pending`
`200 { items: [{ id, status, createdAt, learner: "ne***@example.com", lesson: { id, title,
source, durationS }, levelEstimate: {…}|null }], pendingCount }` (FR-015, FR-047).

### `GET /api/admin/suggestions/{id}`
Item plus `sentences: [{ idx, text, translationVi }]` of the suggested lesson (amended
Principle III: content of a lesson the learner chose to suggest).

### `POST /api/admin/suggestions/{id}/approve`
Body `{ "categoryId": "uuid|null", "cefrLevel": "…|null", "tags": [] }` → `200 { libraryVideoId,
autoRejected: n }`. `409 status_changed` if not pending; `409 already_in_library` (the
suggestion is then rejected automatically). Copies content (research R4). Audit
`suggestion_approve`.

### `POST /api/admin/suggestions/{id}/reject`
→ `200`. `409 status_changed`. Audit `suggestion_reject`.

## Problem codes (new)

`invalid_quota`, `already_in_library`, `invalid_tags`, `category_not_found`, `category_exists`,
`category_in_use`, `order_mismatch`, `not_ready`, `cannot_return`, `status_changed` (reused).
