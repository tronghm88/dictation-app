# Data Model (delta): Moderators and the Lesson Editor

**Feature**: `005-moderator-lesson-editor` | **Date**: 2026-12-19
Delta on the schema after spec 004 (`apps/api/prisma/schema.prisma`). One migration
`<ts>_moderator_lesson_editor`. Reasons are in [research.md](./research.md).

## 1. `users` (+1 column)

| Column | Type | Rule |
|---|---|---|
| `is_moderator` | `boolean NOT NULL DEFAULT false` | Set only by the admin (FR-001). Can be turned on only when `kind = 'learner' AND status = 'active'`; kept when the account is disabled (US1 #5). The library account never has it (CHECK `kind = 'learner' OR NOT is_moderator`). |

Partial index `users (id) WHERE is_moderator` (user-list filter, FR-004).

Effective rights (computed per request, R1):
`isModerator = kind = learner AND status = active AND is_moderator`;
`libraryAccess = kind = learner AND (library_access OR isModerator)`.

## 2. `videos` (+5 columns)

| Column | Type | Rule |
|---|---|---|
| `timeline_version` | `int NOT NULL DEFAULT 0` | +1 on every timeline save or restore. 0 = never edited. Conflict check (R6). |
| `timeline_saved_at` | `timestamptz NULL` | Last timeline save. |
| `timeline_saved_by_admin_id` | `uuid NULL` | No FK (like audit rows). |
| `timeline_saved_by_user_id` | `uuid NULL` | Moderator; no FK. |
| `info_updated_at` | `timestamptz NULL` | Last info save; conflict check of the info section. |

`title` (existing, nullable) — editor rule: trimmed, 1–200 characters (FR-013). Only library rows
are edited.

## 3. `segments` (+4 columns, index change)

| Column | Type | Rule |
|---|---|---|
| `retired_at` | `timestamptz NULL` | Set when the editor replaces or deletes the sentence. Retired rows are never shown in lessons, never practised, never deleted by the editor (R3). |
| `timeline_version` | `int NOT NULL DEFAULT 0` | The `videos.timeline_version` that created the row. |
| `words` | `jsonb NULL` | `[{w, start, end, score}]` (`score` number 0–1 or `null`), 1–200 items, `w` 1–50 characters, no whitespace. NULL = never edited: words are `words.data[word_from..word_to]` (R4). Not sent to learner endpoints. |
| `enrich_pending` | `boolean NOT NULL DEFAULT false` | true = translation and vocabulary must be made by an `enrich_sentences` job (R7). |

- `@@unique([videoId, idx])` is replaced by the partial unique index
  `segments (video_id, idx) WHERE retired_at IS NULL`. Index `segments (video_id) WHERE
  enrich_pending AND retired_at IS NULL`.
- Rows written by the editor: `text = join(words.w, ' ')`, `edited_text = NULL`,
  `translation_vi = NULL` until enriched, `speech_rate = words / (end - start)`,
  `low_confidence_word_idx` from `score < EDITOR_LOW_CONFIDENCE_SCORE`, `proper_nouns` kept when
  still present, `word_from/word_to` = raw words overlapping `[start, end]` by time.
- Validation on save (same rules in `@dictation/timeline`, FR-023): `0 ≤ start < end ≤
  durationS`; next `start ≥` previous `end` (touching allowed); ≥ 1 word; ≥ 1 sentence; words
  in time order. A word cut by an edge, or outside `[start, end]`, is a **warning** flag
  (`cut_word`, `word_outside`), never a save blocker (clarification U1).

**Active sentence** = `retired_at IS NULL`. Every lesson-content read filters on it; history
reads (attempts, stats, streak, notebook sources, AI report input) do not (R3).

## 3a. `lesson_progress` (+1 column)

| Column | Type | Rule |
|---|---|---|
| `timeline_version` | `int NOT NULL DEFAULT 0` | The lesson's `timeline_version` that `current_segment_idx` belongs to. Written by `PUT /progress/{videoId}` and by the lazy remap in `getLesson` (research R8); both are scoped by the learner's `user_id`. The timeline save never writes this table. |

## 4. `vocab_items`

No column change. Rows of retired sentences are kept (notebook links stay valid). The
`enrich_sentences` result inserts items for the new rows (same `word_range` rules, re-checked by
`recheckVocabItems`).

## 5. `segment_reports` (+10 columns)

| Column | Type | Rule |
|---|---|---|
| `status` | `segment_report_status NOT NULL DEFAULT 'open'` | enum `open`, `resolved`, `dismissed`. Any → any (reopen allowed, FR-036). |
| `video_id` | `uuid NOT NULL` FK `videos` `ON DELETE CASCADE` | Copied from the segment at insert; backfilled. |
| `snapshot_text` | `text NOT NULL` | `coalesce(edited_text, text)` of the sentence at report time; backfilled from today's row. |
| `snapshot_start`, `snapshot_end` | `real NOT NULL` | Sentence times at report time; backfilled. |
| `status_changed_at` | `timestamptz NULL` | |
| `status_changed_by_admin_id` | `uuid NULL` | No FK. |
| `status_changed_by_user_id` | `uuid NULL` | Moderator; no FK. |
| `status_note` | `text NULL` | ≤ 500 characters. |
| `on_library` | `boolean NOT NULL` (no default) | Security review M1: `true` when the lesson was owned by the library account at report time (set by `reportSegment` under a `FOR SHARE` lock on the video row). Lists, counts, the editor's `openReports` and status changes (moderator and admin) use only `on_library = true` rows, so reports a learner made on their own lesson stay hidden after the lesson is moved to the library (FR-007, FR-037). Added by migration `20261219150000_report_on_library`; backfilled `true` when the lesson is owned by the library account now AND the reporter is not `videos.moved_from_user_id`, else `false`. |

Index `segment_reports (video_id, status, created_at DESC)`.

State: `open → resolved | dismissed`, `resolved | dismissed → open`. Each change writes a
`report_status_set` audit row.

## 6. `timeline_versions` (new)

| Column | Type | Rule |
|---|---|---|
| `id` | `uuid PK` | uuidv7 |
| `video_id` | `uuid NOT NULL` FK `videos ON DELETE CASCADE` | |
| `version` | `int NOT NULL` | unique with `video_id`; 0 = the original timeline, stored at the first save |
| `saved_at` | `timestamptz NOT NULL DEFAULT now()` | |
| `saved_by_admin_id` / `saved_by_user_id` | `uuid NULL` | exactly one set, except version 0 (both NULL) |
| `restored_from` | `int NULL` | set by a restore |
| `summary` | `jsonb NOT NULL` | `{unchanged, changed, added, retired, splits, merges, deletes, wordEdits}` counts |
| `sentences_before`, `sentences_after` | `int NOT NULL` | |
| `snapshot` | `jsonb NOT NULL` | `[{start, end, words:[{w,start,end,score}]}]` after the save. Also read by the lazy remap of learners' positions (R8). |

Lesson content, not learner data: no `user_id` (it belongs to a library video, which belongs to
the library account, Principle III).

## 7. `audit_events`

- `+ actor_user_id uuid NULL` — the moderator who acted (`admin_id` stays for the admin).
- `audit_kind` + `moderator_on`, `moderator_off`, `lesson_info_set`, `timeline_save`,
  `timeline_restore`, `report_status_set`.
- Detail: `moderator_*` → `{}` (target in `target_user_id`, `target_email_masked`);
  `lesson_info_set` → `{videoId, changes: {title?: [old,new], cefrLevel?, categoryId?, tags?}}`;
  `timeline_save|restore` → `{videoId, fromVersion, toVersion, summary, restoredFrom?}`;
  `report_status_set` → `{reportId, videoId, from, to}`. Never sentence text or full emails.

## 8. `jobs`

`job_type` + `enrich_sentences` (owner = library account, `ref_id` = video id). At most one
`queued|processing` per lesson (advisory lock, like `estimate_level`). Payload is built at claim
time: `{ sentences: [{segmentId, text}] }` from active rows with `enrich_pending`. If none are left
at claim time the job is completed with no work.

## 9. Configuration (Principle VII)

`EDITOR_LONG_SENTENCE_S=15`, `EDITOR_LONG_SENTENCE_WORDS=25`, `EDITOR_SILENCE_S=2`,
`EDITOR_GAP_S=3`, `EDITOR_NUDGE_S=0.1`, `EDITOR_MIN_WORD_S=0.05`,
`EDITOR_LOW_CONFIDENCE_SCORE=0.3`. Invalid values stop start-up (004 R15 rule).

## 10. Migration notes

- Backfill `segment_reports.video_id/snapshot_*` from `segments` in the same migration.
- Replace the unique constraint by the partial unique index (no data change: no retired rows yet).
- `20261219150000_report_on_library` (security review M1) adds `segment_reports.on_library`.
  Backfill rule: `true` only when the lesson is owned by the library account now and the reporter
  is not the learner it was moved from. A learner's own lesson can be read (so reported) only by
  its owner, so this matches lessons moved before and after release 005. Known limits (both hide,
  never show): a report the original learner made after the move, and reports made while a lesson
  was in the library that was later returned, get `false`.
- No data is deleted. Production run needs human approval (constitution workflow).
