# Data Model (delta): Worker — category on import, always-on mode, playlist import

**Feature**: [spec.md](./spec.md) | **Research**: [research.md](./research.md)

Delta on `apps/api/prisma/schema.prisma` (after spec 005). One migration
`<ts>_playlist_import`. Worker-local files are listed at the end.

## 1. Enums

| Enum | Change |
|---|---|
| `job_type` | + `list_youtube_source` (R3) |
| `lesson_origin` | + `admin_playlist` (lesson made by a playlist or channel import) |
| `audit_kind` | + `playlist_import_create`, `playlist_import_confirm`, `playlist_import_pause`, `playlist_import_resume`, `playlist_import_cancel`, `playlist_import_delete` |
| NEW `playlist_source_kind` | `playlist`, `channel` |
| NEW `playlist_import_state` | `listing`, `list_failed`, `awaiting_confirmation`, `queued`, `running`, `paused`, `done`, `cancelled` |
| NEW `playlist_item_state` | `waiting`, `processing`, `ready`, `failed`, `left_out`, `dropped` |

## 2. New table `playlist_imports`

Owned by the library account (`user_id` = library account id), so the table follows Principle III
like every library row.

| Column | Type | Notes |
|---|---|---|
| `id` | uuid PK | uuidv7 |
| `user_id` | uuid FK → users, cascade | always the library account |
| `source_kind` | `playlist_source_kind` | |
| `source_id` | text | canonical id (R8): playlist id, `@handle`, `channel/UC…`, `c/…`, `user/…` |
| `source_url` | text | canonical URL built by the api, shown to the admin |
| `title` | text NULL | list or channel title from the listing (≤ 300 chars) |
| `category_id` | uuid FK → library_categories, ON DELETE SET NULL | required until the import is finished; NULL only for a `done`, `cancelled` or `list_failed` import whose category was removed (check `playlist_imports_category_check`, migration `20261223140000_playlist_import_keep_history`) |
| `state` | `playlist_import_state` | default `listing` |
| `list_error` | text NULL | reason when `list_failed` |
| `found_count` | int default 0 | entries yt-dlp returned (before duplicates) |
| `truncated` | bool default false | the list had more than `PLAYLIST_MAX_ITEMS` |
| `created_by_admin_id` | uuid | no FK (like audit rows) |
| `created_at` | timestamptz | |
| `confirmed_at` | timestamptz NULL | sets the queue order |
| `finished_at` | timestamptz NULL | `done` or `cancelled` |
| `failures_seen_at` | timestamptz NULL | last time the admin opened it (warning rule) |

Indexes: `(state, confirmed_at)`; **partial unique** `(source_kind, source_id) WHERE state IN
('listing','awaiting_confirmation','queued','running','paused')` (one active import per list).

## 3. New table `playlist_import_items`

| Column | Type | Notes |
|---|---|---|
| `id` | uuid PK | |
| `user_id` | uuid FK → users, cascade | library account |
| `import_id` | uuid FK → playlist_imports, cascade | |
| `position` | int | order in the list (0-based) |
| `youtube_id` | text | 11 chars `[A-Za-z0-9_-]` |
| `title` | text NULL | ≤ 300 chars, from the listing |
| `duration_s` | float NULL | from the listing |
| `state` | `playlist_item_state` | |
| `reason_code` | text NULL | `already_in_library`, `live`, `unavailable`, `too_long`, `video_unavailable`, `members_only`, `age_restricted`, `not_embeddable`, `geo_blocked`, or the job's final code |
| `reason` | text NULL | message for `failed` (job error, ≤ 500 chars) |
| `video_id` | uuid NULL FK → videos, set null | the library lesson it made |
| `started_at` / `finished_at` | timestamptz NULL | |

Indexes: unique `(import_id, youtube_id)`; `(import_id, state, position)`.

## 4. Changed tables

| Table | Column | Type | Notes |
|---|---|---|---|
| `jobs` | `playlist_item_id` | uuid NULL FK → playlist_import_items, set null | set on `transcribe` jobs made by an import; claim order puts them after single jobs (R4) |
| `worker_day_counts` | `playlist_claimed` | int default 0 | claims of jobs with `playlist_item_id` today (R4) |
| `devices` | `youtube_cooldown_until` | timestamptz NULL | R6 |
| `devices` | `youtube_cooldown_starts` | timestamptz[] default `{}` | starts in the last 7 days (doubling rule) |

## 5. State transitions

**Import**

```text
listing ──result ok──▶ awaiting_confirmation ──confirm──▶ queued ──head of queue──▶ running
   │                        │                                │  ▲                      │
   └─final fail─▶ list_failed│                          pause │  │ resume          pause│▲resume
                            │                                ▼  │                      ▼│
                       DELETE (no item added)               paused ◀───────────────────┘
running ──no waiting item and none processing──▶ done
queued | running | paused ──cancel──▶ cancelled   (waiting items → dropped)
```

- Only one import is `running`. The head is the `running` one, else the oldest `queued` by
  `confirmed_at`. A `paused` import keeps its `confirmed_at` and blocks the queue while it is
  the oldest confirmed import that is not finished.
- `DELETE` only for `list_failed` and `awaiting_confirmation`.

**Item**

```text
(listing) ──checks fail──▶ left_out
(listing) ──checks pass──▶ waiting ──claim (R4)──▶ processing ──job done──▶ ready
                              │                         ├─final, lasting code──▶ left_out (row deleted)
                              │                         ├─final, other code───▶ failed (row kept)
                              │                         └─youtube_limited / worker_stopped / retryable──▶ processing (job queued again)
                              └──import cancelled──▶ dropped
```

Item state follows its job in the same transaction as `JobStatusService.syncVideo`.

## 6. Validation rules

- `category_id` must exist at create time; a category used by an import that is not finished
  cannot be removed (`409 category_in_use_by_import`). Removing a category keeps the finished
  imports that used it, with an empty category, so their history and left-out items stay.
- `newCategoryName`: 1–60 chars after NFC + trim, same rule as spec 004 FR-038e; an existing name
  (case-insensitive) is used instead of creating a duplicate.
- Listing result: ≤ `PLAYLIST_MAX_ITEMS` items; `youtubeId` regex; `title` ≤ 300 chars after
  removing control characters; `durationS` 0 … 86 400 or null; unknown fields rejected.
- `PLAYLIST_DAILY_BUDGET` ≤ `WORKER_DAILY_JOB_CAP` (config check at start-up).

## 7. Worker-local files (state folder `~/Library/Application Support/dictation-worker/`)

| File | Change |
|---|---|
| `state.json` | + `cooldownUntil` (ISO time or absent) |
| `status.json` | NEW — written by `serve` (R2) |
| `starts.json` | NEW — start times for the crash-loop rule (R2) |
| `serve.lock` | NEW — held for the whole life of `serve` |
| `run.lock` (existing) | now taken by `serve` per job cycle |
| `config.json` | + `serve.pollMinS`, `serve.pollMaxS`, `listSleepRequestsS` |
