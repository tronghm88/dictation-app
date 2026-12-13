# Data Model: Master Library and Per-User Limits

Delta on `specs/001-youtube-dictation-system/data-model.md`, `specs/002-audio-file-dictation/
data-model.md` (not built yet; its `videos` audio columns are assumed, with the changes in
research R14) and `specs/003-sign-up-user-admin/data-model.md`. One Prisma migration
`<ts>_master_library` (after the 002 migration if 002's foundation is built first).

## 1. `users` (changed)

| Column | Type | Change | Rule |
|---|---|---|---|
| `kind` | enum `user_kind` (`learner`, `library`) | **new**, NOT NULL, default `learner` | Existing rows → `learner`. Partial unique index: one row with `kind = 'library'` |
| `library_access` | boolean | **new**, NOT NULL, default `false` | FR-011; set only by the admin |
| `daily_lesson_quota` | int | **new**, NULL | NULL = `LESSON_DAILY_QUOTA_DEFAULT`; `CHECK (daily_lesson_quota >= 0)` |
| `daily_lesson_quota_unlimited` | boolean | **new**, NOT NULL, default `false` | true = no limit (wins over the number) |

The migration inserts the library account: `kind = library`, `status = active`,
`email = 'library@system.invalid'`, `password_hash = '!'` (not a valid Argon2 hash, so
verification always fails), `library_access = false`. Login and refresh refuse
`kind <> 'learner'`; the admin user list and `seed:user` exclude/refuse it; it owns no devices.

## 2. `videos` (changed; a row is a lesson)

| Column | Type | Change | Rule |
|---|---|---|---|
| `origin` | enum `lesson_origin` (`learner`, `admin_link`, `folder_import`, `suggestion`, `moved`) | **new**, NOT NULL, default `learner` | Existing rows → `learner`. Library rows never have `learner` |
| `moved_from_user_id` | uuid → `users(id)` ON DELETE SET NULL | **new**, NULL | Set only when `origin = moved` and the row belongs to the library account (FR-009a) |
| `removed_at` | timestamptz | **new**, NULL | Library rows only; soft remove (research R3) |
| `category_id` | uuid → `library_categories(id)` ON DELETE RESTRICT | **new**, NULL | Library rows only |
| `cefr_level` | `cefr` | **new**, NULL | Admin-confirmed level, library rows only (FR-033, FR-042) |
| `tags` | text[] | **new**, NOT NULL, default `'{}'` | Library rows only; ≤ 10, each 1–40 chars, normalised lower case (research R13). GIN index |
| `level_estimate` | jsonb | **new**, NULL | Latest valid estimate: `{level, confidence, reasons[], hardWords[], metrics{wpm, meanWords, unclearShare, words}, promptVersion, model, createdAt}`; NULL = none |
| `audio_key` | text | 002 column, **format changed** | `audio/{uuid}.m4a` (opaque). For a learner upload before preparation: `uploads/{uuid}` in `upload_key` (below; no account data in the key, security review L1) |
| `upload_key` | text | **new**, NULL | Original learner upload while `queued`/`processing`; deleted from the store and set NULL after the result or on cancel |

Constraints (new): index `(user_id, removed_at, created_at DESC)` for list queries;
index `(moved_from_user_id) WHERE moved_from_user_id IS NOT NULL`. "Return to learner" sets
`user_id = moved_from_user_id`, `moved_from_user_id = NULL`, `origin = 'learner'`.
Existing: `UNIQUE (user_id, youtube_id)`, 002's `UNIQUE (user_id, audio_sha256)`; for the
library account they give "one library lesson per video / per audio content" (FR-018).

State of a learner lesson: `queued` → `processing` → `ready` | `failed`; cancel removes the row
only from `queued` (research R8). Library lessons from the folder import are created `ready`
(002); admin links follow the same states as learner lessons.

## 3. `jobs` (changed)

| Column | Change | Rule |
|---|---|---|
| `type` | enum `job_type` gets `transcribe_audio`, `estimate_level` | `transcribe` (YouTube) unchanged |
| `stage` | **new** text NULL | One of `checking, downloading, transcribing, aligning, splitting, translating, vocabulary, estimating_level, uploading_audio`; set by the worker (research R8); cleared when done/failed |
| `error_code` | **new** text NULL | Machine code from `POST fail` (`too_long`, `not_audio`, `no_speech`, `not_english`, …) used to release quota and show the message |

Job payloads (envelope `payload`, no account data — spec 003 FR-042):

| Type | Payload |
|---|---|
| `transcribe` | `{ youtubeId, config, limits: { maxDurationS }, levelEstimate: { enabled, runs, maxWords } }` |
| `transcribe_audio` | `{ audioUrl (presigned GET, 1 h), sha256, title, config, limits, levelEstimate }` |
| `estimate_level` | `{ sentences: [text], metrics: {…}, levelEstimate: { runs, maxWords } }` |

## 4. New tables

### `lesson_quota_uses` (learner data, has `user_id`)

| Column | Type | Rule |
|---|---|---|
| `id` | uuid PK | |
| `user_id` | uuid → `users` ON DELETE CASCADE | |
| `video_id` | uuid → `videos` ON DELETE SET NULL | NULL after a lesson is deleted (the use still counts) |
| `day` | date | `(now() AT TIME ZONE QUOTA_TIME_ZONE)::date` at insert |
| `created_at` | timestamptz | |
| `released_at` | timestamptz NULL | set when the slot is given back (research R6) |

Index `(user_id, day) WHERE released_at IS NULL`.

### `worker_day_counts` (system table, no learning content)

| Column | Type | Rule |
|---|---|---|
| `day` | date PK | quota time zone |
| `claimed` | int NOT NULL | claims that day, all devices and job types (research R7) |

### `library_categories` (system table: names only)

| Column | Type | Rule |
|---|---|---|
| `id` | uuid PK | |
| `name` | citext UNIQUE | 1–60 chars, trimmed |
| `position` | int NOT NULL | display order; reorder rewrites positions in one transaction |
| `created_at` | timestamptz | |

### `library_suggestions` (learner data, has `user_id`)

| Column | Type | Rule |
|---|---|---|
| `id` | uuid PK | |
| `user_id` | uuid → `users` ON DELETE CASCADE | the suggesting learner (edge case: account deleted → suggestion removed) |
| `video_id` | uuid → `videos` ON DELETE CASCADE | the learner's own lesson (deleted → suggestion removed) |
| `status` | enum `suggestion_status` (`pending`, `approved`, `rejected`) | |
| `library_video_id` | uuid → `videos` ON DELETE SET NULL | the copy, when approved |
| `created_at`, `decided_at` | timestamptz | |
| `decided_by_admin_id` | uuid → `admins` ON DELETE SET NULL | |
| `auto_rejected` | boolean default false | true when rejected because another suggestion of the same video was approved (FR-018) |

Partial unique index `(video_id) WHERE status = 'pending'` (FR-014).

### `level_estimates` (history for SC-011/SC-012)

| Column | Type | Rule |
|---|---|---|
| `id` | uuid PK | |
| `video_id` | uuid → `videos` ON DELETE CASCADE | |
| `level` | `cefr` | |
| `confidence` | text | `low`, `medium`, `high` |
| `prompt_version`, `model` | text | |
| `created_at` | timestamptz | |

`videos.level_estimate` holds the latest full estimate; this table keeps one small row per
estimate so `level:eval` can compare runs. Learner own lessons' rows are deleted with the
lesson.

## 5. `devices` (changed)

| Column | Change | Rule |
|---|---|---|
| `serves_library` | **new** boolean NOT NULL default `false` | Set by `device:library` (research R11); may push folder imports to the library and claim library jobs |

## 6. `audit_events` (changed)

`audit_kind` gets: `library_access_on`, `library_access_off`, `quota_set`, `library_add_link`,
`library_move`, `library_remove`, `library_return`, `library_meta_set` (category / level /
tags), `category_add`, `category_rename`, `category_reorder`, `category_remove`,
`suggestion_approve`, `suggestion_reject`, `level_estimate_request`. Detail JSON holds ids,
masked emails and the changed values only (spec 003 R7 rules: no full email, no lesson text).

## 7. Configuration

See research R15 (api environment). Removed: `SERVER_DEFAULTS.worker.dailyVideoLimit`.
Worker `config.json`: `dailyVideoLimit` default 1 → 50; `levelPromptVersion` is code, not
config.

## 8. Object store keys

| Key | Content | Lifecycle |
|---|---|---|
| `uploads/{uuid}` | original learner upload (older uploads: `uploads/{user_id}/{uuid}`, still accepted) | written by `POST /videos/audio`; deleted after the result, on cancel, on refusal |
| `audio/{uuid}.m4a` | playback copy (learner, folder import, approved suggestion copy) | deleted with a learner's own lesson, on library "Delete completely"; kept on move/return |

Space budget (Supabase free tier 1 GB): a 30-minute playback copy is about 14 MB (64 kbit/s),
so about 65 half-hour lessons fit in total; originals of up to 50 MB exist only while queued.
Quickstart §5 tells the operator how to check use.

## 9. Validation rules

- `tags`: after normalising, 1–40 chars, ≤ 10, no control characters.
- Category `name`: 1–60 chars after trim.
- `level_estimate` from the worker: JSON Schema in `packages/contracts`; `level ∈ cefr`;
  `reasons` 1–3 × ≤ 200 chars; `hardWords` ≤ 10 (api re-check: an item not in the lesson text
  is removed, the estimate is kept); `metrics` numbers ≥ 0; otherwise the estimate is dropped and
  the result is still stored.
- Quota value from the admin: integer 0–1000 or `unlimited`; `reset` → NULL.
