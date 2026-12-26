# Data model: Writing exercise

One migration `…_writing_exercise`, named to sort after `20261227000100_attempt_progress_at`. IDs are
UUID v7. CHECK constraints and partial indexes live in the migration.

## New enums

| Enum | Values |
|---|---|
| `writing_kind` | `short_response`, `essay` |
| `writing_state` | `queued`, `ready`, `unavailable` |
| `writing_review_state` | `running`, `done`, `not_scored`, `failed` |
| `writing_review_reason` | `not_english`, `copied`, `too_short`, `off_topic`, `provider_error`, `invalid_answer`, `timeout`, `call_limit` |
| `writing_report_reason` | `unclear`, `too_hard`, `not_about_lesson`, `private_topic`, `other` |
| `writing_report_status` | `open`, `accepted`, `dismissed` |

Added values: `job_type.create_writing`; `lesson_tab.writing`; `audit_kind.writing_question_edit`,
`writing_recreate_request`, `writing_report_status_set`.

## Changes to existing tables

`videos`:

| Column | Type | Meaning |
|---|---|---|
| `writing_state` | `writing_state?` | `NULL` = never tried; the sweeper picks these |
| `writing_ideas` | `jsonb?` | `{ideas: string[], promptVersion, model}` |
| `writing_recreate_kinds` | `writing_kind[]` default `{}` | kinds waiting for a new question; the old one stays until it arrives |
| `writing_tried_kinds` | `writing_kind[]` default `{}` | kinds a job already asked for; not asked again by itself |
| `writing_recreate_short` | `int` default 0 | learner requests on their own lesson (max 2) |
| `writing_recreate_essay` | `int` default 0 | same, essay |

`users.settings` (JSON): new keys `writingKind`, the last chosen kind (FR-003), and
`writingHideAnswers` (boolean, FR-033).

## `writing_questions` (lesson content, no `user_id`, like `quiz_questions`)

`id`, `video_id` (FK, cascade), `kind`, `level` (CEFR), `text` (10–600), `version` (from 1 per lesson
and kind), `by_staff` (bool), `prompt_version?`, `model?`, `created_at`, `superseded_at?`.

Unique: `(video_id, kind) WHERE superseded_at IS NULL`. Rows are superseded, never deleted alone.

## `writing_texts` (learner data)

| Column | Notes |
|---|---|
| `id`, `user_id` | FK `users`, cascade |
| `video_id?` | FK `videos`, **set null** (research R11) |
| `lesson_title?` | copy at creation |
| `kind`, `level` | level used at creation; B1 when the lesson has none |
| `question_id`, `question_text`, `question_version` | copy; no FK (FR-011) |
| `draft` | ≤ 10,000 characters |
| `draft_revision` | +1 on every save |
| `closed_at?` | set when the learner starts a new text |
| `created_at`, `updated_at` | |

Unique: `(user_id, video_id, kind) WHERE closed_at IS NULL AND video_id IS NOT NULL`.
Indexes: `(user_id, updated_at DESC)`, `(user_id, video_id)`.

## `writing_reviews` (learner data; one row = one version and its review)

| Column | Notes |
|---|---|
| `id`, `user_id`, `text_id` | FK `writing_texts`, cascade |
| `number` | from 1 per text |
| `written_text` | the version as the learner wrote it; `input.text` is the masked text |
| `state`, `reason?` | |
| `word_count`, `counted_words` | by code |
| `input?` (`jsonb`) | exactly what was sent; `NULL` when nothing was sent |
| `result?` (`jsonb`) | criteria (level, reason, quote), strength, mistakes (quote, context, correction, range in `written_text`), suggestions, progress, next step |
| `score?` (`numeric(5,1)`) | short 0–100; essay 1–9 in half steps |
| `provider?`, `model?`, `prompt_version?`, `guide_version?` | FR-051 |
| `attempts` | calls made; tokens and cost are in the shared record of spec 013, linked by the review id |
| `created_at`, `finished_at?` | |

Unique: `(text_id, number)`; `(text_id) WHERE state = 'running'`.
Index: `(state, created_at)` for the stale-review timer.

State: `running` → `done` | `not_scored` (`off_topic`) | `failed`. The three code cases are inserted
as `not_scored` at once. A final state never changes.

## `writing_review_uses` (learner data; ledger of the daily limit)

`id`, `user_id` (FK, cascade), `day` (date in the learner's time zone), `time_zone`, `review_id` (no FK),
`video_id?` (no FK), `created_at`, `released_at?`. Index `(user_id, day)`.

Used today = rows of the current day with `released_at IS NULL`. Released only when the review fails.

**Current day** (013 FR-006): take the latest row that is not released. If its `day` is still today in
its own `time_zone`, that day and zone apply; else the day in the learner's time zone now. So a change
of time zone opens no new day before the old one ends.

## `writing_consents` (learner data)

`id`, `user_id` (FK, cascade), `notice_version`, `provider`, `agreed_at`, `withdrawn_at?`.

Valid = the latest row has no `withdrawn_at` and matches the configured notice version and provider
(FR-019). Rows are kept as history.

## `writing_question_reports` (learner data)

`id`, `user_id`, `video_id` (FK, cascade), `question_id` (FK, cascade), `reason`, `note?` (≤ 500),
`status` (changes the report only, never the question), `status_changed_at?`, `status_changed_by_admin_id?`, `status_changed_by_user_id?`,
`created_at`. Unique `(user_id, question_id)`; index `(video_id, status)`.

## `writing_comment_reports` (learner data, shown without the learner)

`id`, `user_id` (FK, cascade; never in a response), `review_id` (no FK), `item` (`criterion:<n>`, `strength`, `mistake:<n>`, `suggestion:<n>`, `next_step`), `comment`, `sentence?` (null when the comment quotes nothing), `kind`, `level`, `created_at`.
Unique `(user_id, review_id, item)`; index `(created_at DESC)`.

It stays when the text is deleted.

## `writing_daily_totals` (counter table, no `user_id`, no learner content)

Key `(day, kind)`: `reviews_done`, `reviews_done_under_60s`, `reviews_not_scored`, `reviews_failed`,
`texts_reviewed`, `texts_rewritten`, `score_delta_sum`, `comments_shown`, `comments_marked`.

- `texts_reviewed`: +1 at the first scored review of a text.
- `texts_rewritten`: +1 at its second scored review.
- `score_delta_sum`: + (new latest score − previous latest score). Divided by `texts_rewritten` it
  gives the average change from first to latest (SC-011).

SC-009 is computed at read time from `lesson_completions` and `writing_review_uses` (counts only).

## Rules that are computed, not stored

- **Offered kinds, targets, suggestion**: from the lesson level (spec table) and configuration.
- **First and latest score**: the first and last `done` review of a text.
- **Earlier comments for a rewrite**: the mistakes of the last 3 `done` reviews of the text.
