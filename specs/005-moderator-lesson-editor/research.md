# Research: Moderators and the Lesson Editor

**Feature**: `005-moderator-lesson-editor` | **Date**: 2026-12-19 | **Spec**: [spec.md](./spec.md)

Codebase facts below were read from the repository on 2026-12-19 (`apps/api/prisma/schema.prisma`,
`apps/api/src/common/db/lesson-access.ts`, `apps/api/src/ingest/store-lesson-data.ts`,
`apps/api/src/lessons/lessons.service.ts`, `apps/api/src/practice/practice.service.ts`,
`apps/api/src/admin/admin-library.*`, `apps/worker/src/worker/runner.py`,
`apps/worker/src/worker/pipeline/segment.py`). No `NEEDS CLARIFICATION` was left in the
Technical Context; the items marked **Verify** are checked by the first tasks.

---

## R1. Where the moderator role is stored and checked

**Decision**: `users.is_moderator boolean NOT NULL DEFAULT false`, set only by
`PUT /admin/users/{id}/moderator`. `loadViewer` (already read on every learner request) also
reads `is_moderator` and `status`; the viewer gets `isModerator = kind = learner AND status =
active AND is_moderator`, and `libraryAccess = learner AND (library_access OR isModerator)`
(clarification Q3, FR-006). A new `ModeratorGuard` (after `JwtAuthGuard`) uses the same read and
answers `403 not_moderator` when false. Disabling an account keeps the flag (spec US1 #5);
pending/disabled accounts cannot be given it (`409 not_active`).

**Rationale**: the flag is read per request, so a removal applies at the next request on every
device without touching tokens (FR-003, SC-004). Reusing `loadViewer` keeps one place that
decides library visibility (004 R2).

**Alternatives considered**: a role claim in the JWT (stale until the token refreshes, up to the
access-token TTL; fails FR-003); a `roles` table (YAGNI: one role); making moderators admin
accounts (breaks Principle III "separate accounts" and the user's wish that moderators stay
learners).

**Existing code**: `loadViewer`, `readableVideoWhere`, `readableVideoSql`
(`common/db/lesson-access.ts`); `JwtAuthGuard`, `CurrentUserId` (`auth/jwt-auth.guard.ts`);
`AdminUsersController.setLibraryAccess` as the pattern for the new admin action.

## R2. Two entry points, one service

**Decision**: one `LessonEditorService` (new module `apps/api/src/lesson-editor/`) with an
`EditorActor = { kind: 'admin', adminId } | { kind: 'moderator', userId }`. Two thin controllers:

- `/moderation/*` — learner JWT + `ModeratorGuard`; returns `404` when `LIBRARY_ENABLED=false`
  (a moderator edits only what learners can see).
- `/admin/library/{id}/editor`, `/admin/reports` — `AdminSessionGuard`; works when the library is
  off (the admin prepares lessons before opening the library).

Every query is limited to library lessons: `videos.user_id = libraryAccountId AND removed_at IS
NULL AND status = 'ready'`. The admin's existing `PUT /admin/library/{id}/meta` (spec 004) is **removed** (analyze D1,
owner chose B): its rules move into `LessonEditorService.saveInfo`, and the admin uses
`PUT /admin/library/{id}/editor/info`. The meta form on the admin lesson page
(`LibraryLessonPage`) is replaced by a "Sửa bài học" link to the editor's Info tab, so one UI
edits these fields. The bulk category endpoint `PUT /admin/library/category` (fast
20261216-212457) and the suggestion approval body stay; `library_meta_set` stays the audit kind
of the bulk endpoint, single-lesson edits write `lesson_info_set`.

**Rationale**: Principle III (v6.0.0) — moderator functions are separate from administrator
functions; a learner token never reaches `/admin/*`, an admin cookie never reaches
`/moderation/*`. One service avoids two copies of the timeline rules.

**Alternatives considered**: let moderators call `/admin/*` with a learner token (violates
Principle III); a separate moderator web app (no need; same PWA, lazy route).

## R3. Keeping practice history when sentences change (retire, do not delete)

**Finding**: `segment_attempts`, `notebook_entries`, `segment_reports` and `vocab_items` reference
`segments.id` with `ON DELETE CASCADE`. `storeLessonData` already deletes extra segments on a
re-run, which deletes their attempts. A naive "replace all sentences" would break FR-029/FR-031.

**Decision**: sentence rows are never deleted by the editor.

- New columns: `segments.retired_at timestamptz NULL`, `segments.timeline_version int NOT NULL
  DEFAULT 0`; `videos.timeline_version int NOT NULL DEFAULT 0`, `videos.timeline_saved_at`,
  `videos.timeline_saved_by_*`.
- The unique `(video_id, idx)` becomes a partial unique index `WHERE retired_at IS NULL`
  (Prisma: `@@unique` removed; index in the migration SQL, like 004's partial indexes).
- Save (one transaction, FR-025): an **unchanged** sentence (same words, same start and end, to
  the millisecond) keeps its row and id; only `idx` moves. A **changed, split, merged** or
  **deleted** sentence's row gets `retired_at = now()`; new rows are inserted for the new
  sentences. `idx` of active rows is rewritten 0..n-1 (temporarily offset to avoid the unique
  index clash, then set).
- One helper `activeSegmentWhere = { retiredAt: null }` (and SQL `g.retired_at IS NULL`) is added
  to every **lesson-content** read: `LessonsService.getLesson`, `readableSegment` (report),
  `PracticeService.startAttempt` (retired → `409 lesson_updated`), `lessonCompleted`,
  `setProgress` idx check, `AdminLibraryService.detail`, `AdminSuggestionsService` copy,
  `StatsService` "practise these sentences" list. **History** reads (attempt aggregates, minutes,
  error stats, streak, AI report input, notebook source sentence) keep reading retired rows on
  purpose (FR-031).
- `storeLessonData` (worker re-run) refuses to touch segments of a lesson whose
  `timeline_version > 0`: it updates words/title only and logs a warning, so a moderator's work is
  never overwritten by a re-run.

**Rationale**: attempts keep a valid `segment_id`, so statistics, notebook sources and reports
stay correct with no data migration; "unchanged = same row" gives FR-029 for free because
completion is computed per `segment_id`.

**Alternatives considered**: copy attempts to the new sentences (wrong: a completed long sentence
does not mean its halves were completed); `ON DELETE SET NULL` on attempts (loses which sentence
an error was in; stats join `segments` for `video_id` and `speech_rate`); a separate
`segment_versions` table (duplicates every read path).

**Test**: an isolation-style test lists every learner route that returns sentences and asserts no
retired sentence id appears (same approach as 004 R16).

## R4. The editor's word model

**Finding**: the worker builds `segments.text` as `" ".join(w.w for w in words[lo..hi])`
(`pipeline/segment.py:287`), so the whitespace-separated words of an unedited sentence are 1:1
with the raw words `words.data[word_from..word_to]` (`{w, start, end, score}`). Raw word timings
are never sent to the learner client (spec 001 clarification Q4).

**Decision**:

- The editor endpoint returns, per active sentence, `words: [{w, start, end, score|null}]`: for a
  never-edited sentence taken from `words.data[word_from..word_to]`; for a sentence saved by the
  editor taken from its new column `segments.words jsonb`. Word timings are sent **only** to
  moderators and admins on the editor endpoints (learner endpoints unchanged).
- Every sentence written by the editor stores its own `words` (so later edits never depend on
  raw indexes). `text = words.map(w).join(' ')`; `word_from/word_to` are set to the raw words
  that overlap the sentence by time (informative only: they are read by ingest checks and the
  suggestion copy, not by learner features) — **Verify** this list with a code search in the
  first task.
- Word edits (clarification Q1, FR-024): a changed word keeps its start/end and gets
  `score = null`; an added word gets a time inside the gap between its neighbours (or a share of
  the neighbour when there is no gap, minimum 0.05 s); a removed word disappears. Sentence start
  and end are not changed by word edits.
- `low_confidence_word_idx` is recomputed from `score < EDITOR_LOW_CONFIDENCE_SCORE` (new api variable, default 0.3 = the
  worker's `lowConfidenceScore`; R12);
  `null` scores are never low-confidence (spec edge case). `proper_nouns` keeps the entries whose
  words are still in the sentence. `edited_text` is `NULL` on new rows (library rows cannot be
  learner-corrected, 004 R5).
- Split/merge/move take times from word timings (FR-018 to FR-020).

**Verified 2026-12-19 (T002)** — code search for `wordFrom`, `wordTo`, `word_from`, `word_to` in
`apps/api/src` and `apps/worker/src`. Readers and writers of **`segments.word_from/word_to`**:

- Writers: worker `pipeline/segment.py` (`SegmentSpan`), `lesson.py` (ingest body), api
  `ingest/ingest-payloads.ts` (range check against `words`) and `ingest/store-lesson-data.ts`
  (insert/update).
- `admin/admin-suggestions.service.ts` `copyLesson` (spec 004 suggestion copy): copies the two
  columns as they are.
- `ingest/ingest.service.ts` `estimateLevelPayload` → `level-estimate-check.ts`
  `computeLevelMetrics`: **reads them as data** — `meanWords` = Σ (`wordTo` − `wordFrom` + 1) /
  sentences (spec 004 R12, admin "estimate level" re-run).
- Worker `pipeline/align.py` (low-confidence index at ingest) and `pipeline/level_metrics.py`
  use the in-memory span of the first ingest only, not the stored columns.
- Not related (same names, other meaning): vocabulary `wordFrom/wordTo` (`vocab_items.word_range`,
  `lessons.service.ts`, `vocab-recheck.ts`, worker `pipeline/vocab.py`) are positions of the
  whitespace-separated words of the sentence `text`, not indexes into `words.data`.

No learner feature (lesson, practice, grading, stats, notebook) reads the columns.
**Decision kept** ("raw range by time, informative only"), with two corrections for the api
work: (1) `estimateLevelPayload` must count words of an editor-saved sentence as
`segments.words.length` (the raw range by time can differ after word edits) and read only active
sentences (`retired_at IS NULL`); (2) `copyLesson` copies a learner's own lesson, which the editor
never changes (spec Assumptions: library lessons only), so it needs no change; filtering it on
`retired_at IS NULL` is a cheap safety rule (already listed in R3). Vocabulary ranges of a sentence whose words changed are re-made by
`enrich_sentences` (R7), so they never point into stale text.

**Rationale**: smallest change that lets edited and unedited sentences be handled the same way;
raw `words` stay untouched for Principle VI (re-segmentation of never-edited lessons).

**Alternatives considered**: rewrite `words.data` (shifts indexes of every sentence and retired
row); store only text (split would need re-alignment).

## R5. Shared, pure timeline rules (`packages/timeline`)

**Decision**: a new workspace package `@dictation/timeline` (pure TypeScript, no dependencies,
like `@dictation/grading`) with:

- operations: `split(s, afterWord)`, `merge(a, b)`, `moveFirstWordToPrevious`, `moveLastWordToNext`,
  `setStart/setEnd`, `deleteSentence`, `editWords(s, newWords)`;
- `validateTimeline(sentences, durationS)` → list of blocking problems (end ≤ start, overlap,
  outside media, no sentence, empty sentence, word > 50 chars, words out of time order) — FR-023;
- `flags(sentence, next, cfg)` → `empty | silence | too_long | overlap | gap | cut_word |
  word_outside` — FR-015 and clarification U1 (warnings only; words are never moved
  automatically);
- `diffTimelines(before, after)` → unchanged / changed / new / retired, and the summary
  ("split 12, deleted 15") — FR-027;
- `mapPosition(oldSentences, newSentences, oldIdx)` → new idx (FR-030).

The web editor uses it for instant feedback and undo/redo; the api runs the same
`validateTimeline` and `diffTimelines` on save and never trusts the client.

**Rationale**: Principle IV (test-first) — these are deterministic rules with clear tests;
one copy avoids web/api drift.

**Alternatives considered**: put it in `@dictation/grading` (unrelated concern); rules only on
the api (no instant flags, every drag would need a round trip).

## R6. Save protocol and conflicts

**Decision**: `PUT …/timeline` with `{ baseVersion, sentences: [{ id?, start, end, words }] }`
(the full desired list; `id` present = the client claims "this is that sentence"). In one
transaction: `SELECT … FROM videos WHERE id = $1 FOR UPDATE`; if `timeline_version <> baseVersion`
→ `409 timeline_conflict { savedBy, savedAt }` (FR-026; the draft stays in the browser);
validate; diff by content against active rows (an `id` whose content differs is retired and
re-inserted); write rows; increment `videos.timeline_version`; insert a `timeline_versions` row;
move learners' positions (R8); mark changed sentences for enrichment (R7); write the audit row.
Body limit 2 MB; at most 2,000 sentences and 20,000 words per lesson.

The info section uses `PUT …/info` with `{ baseUpdatedAt, title, cefrLevel, categoryId, tags }`
and the same conflict answer when the info changed since it was loaded.

**Rationale**: whole-list save is simple to validate and atomic (SC-003); a 30-minute lesson
(~400 sentences, ~5,000 words) is ~300 KB JSON.

**Alternatives considered**: per-operation API calls (many partial states visible to learners;
breaks "nothing reaches learners until Save"); CRDT/live collaboration (YAGNI, 1–2 editors).

## R7. Translations and vocabulary for changed sentences

**Decision**: new job type `enrich_sentences` (owned by the library account, like
`estimate_level` in 004 R12). New column `segments.enrich_pending boolean`. A save sets it on new
rows and queues at most one job per lesson (advisory lock + "no queued/processing job for this
lesson" check, same as `estimate_level`). The payload is built **at claim time** from the active
rows with `enrich_pending = true` (`[{segmentId, text}]`, no account data), so many saves need
one job. The worker runs the existing `translate_sentences` and vocabulary extraction on those
texts and posts `{ sentences: [{ segmentId, translationVi, vocab }] }`; the api checks it with
the existing `recheckVocabItems` rules, writes only to rows that are still active with the same
text, and clears `enrich_pending`. Until then the sentence is shown without translation
(spec 001 FR-013a). The job uses no learner quota; it counts toward the worker's daily cap like
every claim (004 R7).

**Rationale**: Principle I — translation and vocabulary stay on the local worker; Principle VI —
idempotent result write; reuses existing worker code.

**Alternatives considered**: translate in the api with the cloud provider (forbidden by
Principle I); re-run the whole lesson (re-downloads, loses edits).

## R8. Learners after a save (FR-029 to FR-032)

**Decision**:

- Completion and scores are per `segment_id`, so unchanged rows keep them; new rows have no
  attempts (FR-029).
- Positions are moved **lazily, per learner** (analyze C2, Principle III: every query on a
  learner table is scoped by `user_id`). `lesson_progress` gains `timeline_version` (the version
  the stored `current_segment_idx` belongs to; a new row gets the lesson's current version,
  rows that exist before the migration get 0 = the original timeline). The save transaction does **not** touch
  `lesson_progress`. When a learner opens the lesson (`getLesson`, scoped by their `user_id`)
  and their `timeline_version` is lower than `videos.timeline_version`, the api takes the
  sentence list of their version from `timeline_versions.snapshot` (version 0 = the original
  list stored at the first save), finds the start time of their old sentence, maps it with
  `mapPosition` to the current active list (the sentence that contains that time, else the
  next one, else the last — FR-030), and updates their row (`current_segment_idx`,
  `timeline_version`) in the same scoped write. A learner who skipped several versions is mapped
  in one step from their version to the current one; the result equals step-by-step mapping
  because each mapping uses start times. `PUT /progress/{videoId}` also stores the current
  `timeline_version`. Open `in_progress` attempts on retired rows
  are left as they are (they are history and are never resumed; `getLesson` only resumes an
  attempt of the current active sentence).
- `LessonDto` gains `timelineVersion`. The web sends it with progress and attempt calls; the api
  answers `409 lesson_updated` when it differs or when the sentence is retired. The web then
  shows "Bài học vừa được cập nhật" and reloads the lesson (FR-032). The typed text is not kept
  (spec 001).
- Notebook entries keep their source sentence (retired row) and text; vocabulary links of
  retired rows stay valid because vocab rows are not deleted for retired sentences.

## R9. Wrong-answer reports (US4, FR-033 to FR-037)

**Decision**: extend `segment_reports`: `status report_status_enum (open|resolved|dismissed)
DEFAULT open`, `video_id` (copied at insert, for listing), `snapshot_text`, `snapshot_start`,
`snapshot_end` (the sentence at report time; backfilled from the current segment in the
migration), `status_changed_at`, `status_changed_by_admin_id`, `status_changed_by_user_id`,
`status_note` (≤ 500). Listing joins videos of the library account only and keeps only reports
made while the lesson was a library lesson (`on_library`, security review M1) (FR-037), groups by
`segment_id` with a count, newest first, filters by status and lesson; page size 50.
"Open in editor" sends `segmentId` and `snapshotStart`; when the segment is retired the editor
selects the active sentence that contains `snapshotStart`.

Reporter identity (clarifications Q4 and analyze 2026-12-19, FR-034): the moderator DTO has only
`reporterLabel` = `users.display_name` (from fast change 20261219-113633-learner-name), or, when
it is NULL, the email masked by a new `maskEmailForModerator` (first character of the local
part + `***@` + domain, for every local-part length, so a short local part is never shown whole —
security review L1). The admin DTO has
`reporterName` and `reporterEmail`. "Last saved by" (FR-034a): moderators get the saver's
`display_name` (else "Moderator") or "Admin"; the admin gets the full email or "Admin".
The existing `maskEmail` (1 character, audit rows) is not changed. The learner's typed answer is
never stored (spec 001), so it cannot leak.

**Alternatives considered**: a separate `report_resolutions` table (one status per report is
enough); show nothing about the reporter (owner chose the masked email).

## R10. Editor UI

**Decision**: a lazy route chunk `features/lesson-editor/` used by both apps:

- learner app: `/videos/:videoId/edit?section=info|timeline&sentence=N` and `/moderation/reports`,
  shown only when the new `GET /me/role` says `isModerator` (no `GET /me` exists today); "Sửa bài học" button on the lesson page header
  and in the library tile menu with the open-report count (FR-009);
- admin app: `/admin/library/:id/edit` and `/admin/reports`, same components with an admin API
  adapter.

Layout (desktop only, reuse `DesktopOnly`): header with lesson title, two tabs **Thông tin bài
học** and **Timeline** (FR-010), each with its own Save/Discard and an unsaved-changes guard
(`useBlocker`, FR-011). Timeline tab: player at the top (existing `player-controller`, YouTube
IFrame or audio element — no waveform, because YouTube audio cannot be read in the browser and
must not be downloaded, Principle I/Playback). **List + side panel** (owner decision 2026-12-19, after trying both clickable mockups on the
canvas "Lesson editor layouts"; both layouts have the same functions): left, one scrolling list
of compact rows (number, flag chips, report count, start–end, length, words as text; "only
flagged" toggle); clicking a row, or ↑/↓, selects it. Right, a fixed panel for the selected
sentence holding, together: a zoomed time bar (sentence ±3 s) with word blocks placed by their
times (gaps = no speech, neighbours' words dashed), draggable start/end handles, click a gap
between words to split; a words row of chips (click to change, ✕ to delete, "+ từ" to add, ⇤
moves the first word to the previous sentence, ⇥ moves the last word to the next one — only
boundary words can move, because sentences follow each other in time); warnings ("cut word",
"word outside the sentence", never blocking); buttons Merge with next, Delete, play / play 2 s
before / after, ±0.1 s nudges, "set to play position". Playback follows the selected sentence.
Keyboard shortcuts (↑/↓ select previous/next, Space play, `[`/`]` nudge start, `{`/`}` nudge
end, `S` split at the playhead word gap, Ctrl+Z/Ctrl+Shift+Z). Mockup finding: at ~560 px the
panel's time bar cannot show word labels; the panel MUST be at least 720 px wide on a 1440 px
screen (list `minmax(480px, 1fr)`, panel `minmax(720px, 1.4fr)`), and when a block is still
too narrow its word shows on hover/focus and in the words row below. Draft state is a reducer over `@dictation/timeline` operations
with an undo stack. A 400-row list uses CSS `content-visibility: auto` (no new dependency);
**Verify** SC-007 on a 30-minute lesson.

**SC-007 check 2026-12-19** (T063, `apps/web/tests/e2e/lesson-editor-perf.spec.ts`): passed, no
code change needed.
- Machine: Mac mini, Apple M4, 10 CPU, 16 GB, macOS 26.7; Playwright 1.65 Chromium (headless),
  window 1440 × 900; Vite dev server (development build of React, so slower than production).
- Lesson: stubbed 30-minute YouTube lesson (1,800 s), 400 sentences of 12 words (4 s each),
  11 rows with a report badge; the api and the player are route stubs, so the numbers are the
  browser's own work plus the stub round trips.
- Method: one warm-up open, then 3 opens in new pages. Open time = navigation start → first
  animation frame after all 400 rows are in the DOM (`performance.now()`); then a click on row
  200 → row selected (next frame). Scroll: the list (27,836 px) scrolled top → bottom → top by
  120 px per animation frame (267 frames), gaps between `requestAnimationFrame` calls recorded.
  Repeated with a 4× CPU slowdown (DevTools emulation) as a stand-in for a slower laptop.
- Results: open 220–227 ms (median 223 ms; target < 2 s); click → selected 10–12 ms; scroll
  frame gaps median 16.7 ms, max 16.8 ms, 0 gaps > 50 ms. With 4× CPU slowdown: open 671–693 ms,
  click → selected 39–40 ms, scroll max gap 16.8 ms, 0 gaps > 50 ms.
- Not measured here: a real api over the network, the production bundle, a real YouTube player.

**Rationale**: reuse of the player and time bar keeps playback identical to the learner's
(FR-016); no new frontend dependency (Principle V).

## R11. Audit and history

**Decision**: `audit_events` gains `actor_user_id uuid NULL` (moderator actions; `admin_id` stays
for admin actions). New `audit_kind` values: `moderator_on`, `moderator_off`, `lesson_info_set`,
`timeline_save`, `timeline_restore`, `report_status_set`. `lesson_info_set` detail holds old and
new title, level, category id and tags — library lesson titles are lesson metadata, not learner
data, so the 004 rule "no lesson text in audit" is narrowed to "no sentence text". Timeline audit
detail holds ids, version numbers and the summary counts only.

New table `timeline_versions` (`video_id`, `version`, `saved_at`, `saved_by_admin_id`,
`saved_by_user_id`, `summary jsonb`, `sentences_before`, `sentences_after`, `restored_from`,
`snapshot jsonb` = the full sentence list after the save). On the first save the original list
is stored as version 0. Restore (admin only, FR-027) = a normal save whose desired list is the
chosen snapshot.

**Rationale**: restore without reconstructing from retired rows; ~300 KB per version for a
30-minute lesson is acceptable at library scale (≤ 300 lessons).

## R12. Configuration (Principle VII)

New variables (validated at start-up like 004 R15): `EDITOR_LONG_SENTENCE_S` (15),
`EDITOR_LONG_SENTENCE_WORDS` (25), `EDITOR_SILENCE_S` (2), `EDITOR_GAP_S` (3), `EDITOR_NUDGE_S`
(0.1), `EDITOR_MIN_WORD_S` (0.05), `EDITOR_LOW_CONFIDENCE_SCORE` (0.3; keep equal to the worker's
`lowConfidenceScore`). Sent to the editor in the `GET …/editor` response.

## R13. Tests (Principle IV)

Written first: `@dictation/timeline` operations, validation, flags, diff, `mapPosition`; api —
role guard (removed role → 403 on next call; disabled; pending), moderator cannot reach own
lessons of others / admin routes, retired rows hidden on all learner sentence routes, conflict
409, atomic save (failure mid-way leaves the old timeline), progress mapping, unchanged rows keep
attempts, `storeLessonData` refuses edited lessons, enrich result written only to active same-
text rows, report listing excludes own lessons, masked email format, restore; worker — enrich
job payload/result; web — reducer undo/redo, unsaved guard, conflict message; Playwright — split,
trim, delete and word edit end to end, learner sees new sentences.
