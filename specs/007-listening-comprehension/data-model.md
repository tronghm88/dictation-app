# Data Model (delta): Listening Quiz

Delta on the 001–006 data models. One Prisma migration,
`apps/api/prisma/migrations/<ts>_listening_quiz/`. Production needs human approval.

## 1. New enums and enum values

| Enum | Values |
|---|---|
| `quiz_state` (new) | `queued`, `ready`, `unavailable` |
| `quiz_question_type` (new) | `main`, `detail`, `inference` |
| `quiz_report_reason` (new) | `wrong_answer`, `unclear`, `not_in_audio`, `other` |
| `quiz_report_status` (new) | `open`, `accepted`, `dismissed` |
| `lesson_tab` (new) | `quiz`, `dictation` |
| `job_type` | + `create_quiz` |
| `audit_kind` | + `quiz_question_edit`, `quiz_question_remove`, `quiz_recreate_request`, `quiz_report_status_set` |

`ALTER TYPE … ADD VALUE` values are not used inside the same migration.

## 2. `videos` (+2 columns)

| Column | Type | Notes |
|---|---|---|
| `quiz_state` | `quiz_state?` | null = never tried. The backfill sweeper picks `status='ready' AND removed_at IS NULL AND quiz_state IS NULL` |
| `quiz_recreate_count` | `int default 0` | learner requests on their own lesson (FR-037) |

```text
null ──sweeper──▶ queued ──result with ≥ 3 questions──▶ ready
null ──preparation result with a quiz─────────────────▶ ready | unavailable
queued ──final failure, or < 3 questions──────────────▶ unavailable
unavailable ──recreate request────────────────────────▶ queued
ready ──recreate request──▶ ready (old quiz stays until the new one arrives; a failed
                                   recreation keeps the old quiz)
queued ──admin move / return──▶ null (queued or processing job deleted; sweeper queues it again)
```

## 3. `quizzes`

| Column | Type | Notes |
|---|---|---|
| `id` | uuid (v7) PK | |
| `video_id` | uuid FK → videos, cascade | |
| `level` | `cefr` | level the questions were written for (B1 when unknown) |
| `prompt_version` | text | |
| `model` | text | |
| `timeline_version` | int | `videos.timeline_version` at creation |
| `created_at` | timestamptz | |
| `retired_at` | timestamptz? | set when a newer quiz replaces it |

Partial unique index `(video_id) WHERE retired_at IS NULL`.

Computed, not stored: **out of date** = `quiz.timeline_version < video.timeline_version`;
**level differs** = `video.cefr_level IS NOT NULL AND quiz.level <> video.cefr_level`.

No `user_id`: like `segments`, a quiz is lesson content and its owner is the video's owner. Admin
move and return change `videos.user_id` only, so nothing here needs rewriting.

## 4. `quiz_questions`

Rows are **immutable** (text, options, answer, evidence). An edit inserts a new row and sets
`superseded_at` on the old one, so submitted tries never change (FR-038).

| Column | Type | Rules |
|---|---|---|
| `id` | uuid PK | |
| `quiz_id` | uuid FK → quizzes, cascade | |
| `position` | int | order in the quiz (by first evidence time) |
| `type` | `quiz_question_type` | |
| `text` | text | 1–300 characters |
| `options` | text[] | exactly 3, each 1–200 characters, different ignoring case |
| `answer_idx` | smallint | 0–2 (CHECK) |
| `evidence` | jsonb | 1–3 of `{text, start, end}`: a **copy** of the sentences |
| `created_at` | timestamptz | |
| `superseded_at` | timestamptz? | replaced by an edit |
| `removed_at` | timestamptz? | deleted by a moderator/admin, or a report was accepted |

Evidence is copied, not referenced by segment id: it survives timeline edits, re-transcription and
suggestion copies, and replay only needs the times.

**Active question** = `superseded_at IS NULL AND removed_at IS NULL`.

Removing a question sets `removed_at` on that row **and on every other version of it** (same
`quiz_id` and `position`), so an accepted report also applies to tries that saw another version.

## 5. `quiz_tries` (learner data, `user_id` scoped)

| Column | Type | Notes |
|---|---|---|
| `id` | uuid PK | |
| `user_id` | uuid FK → users, cascade | |
| `video_id` | uuid FK → videos, cascade | |
| `quiz_id` | uuid FK → quizzes, cascade | |
| `number` | int | 1, 2, …; shown as "Làm lại" when > 1 |
| `question_ids` | uuid[] | the active questions when the try started |
| `answers` | jsonb | `{questionId: 0..2}` |
| `first_answers` | jsonb? | fixed when listen 2 starts, else at submit |
| `listens_started` | smallint 0 | ≤ `QUIZ_MAX_LISTENS` |
| `listens_finished` | smallint 0 | ≤ `listens_started` |
| `short_plays_used` | smallint 0 | ≤ `QUIZ_MAX_SHORT_PLAYS` |
| `position_s` | double 0 | resume point of the unfinished listen; never decreases inside a listen |
| `submitted_at` | timestamptz? | |
| `created_at`, `updated_at` | timestamptz | |

Unique `(user_id, video_id, number)`; partial unique `(user_id, video_id) WHERE submitted_at IS
NULL` (one open try).

```text
new ─▶ listening 1 ─ended─▶ after 1 ─submit─▶ submitted
                              └─▶ listening 2 ─ended─▶ after 2 (short plays) ─submit─▶ submitted
```

- Starting a listen while one is unfinished resumes it and uses nothing (FR-022).
- Submit needs `listens_finished ≥ 1`. Short plays need `listens_finished = QUIZ_MAX_LISTENS`.
- When a quiz is replaced, open tries on the old quiz stay in the table but are dead: every call
  on such a try answers `409 quiz_changed`, the quiz read and the lesson lists ignore it, and the
  learner's next start deletes it. Submitted tries stay.

### Scores (computed on read, never stored)

```text
counted    = question_ids without removed questions
first      = round(100 × |{q ∈ counted : first_answers[q] = answer_idx}| / |counted|)
final      = round(100 × |{q ∈ counted : answers[q] = answer_idx}| / |counted|)
|counted|=0 → no score
```

Computing on read gives FR-041 (recalculate after an accepted report) with no write to other
learners' rows.

## 6. `quiz_question_reports` (learner data)

| Column | Type | Notes |
|---|---|---|
| `id` | uuid PK | |
| `user_id` | uuid FK → users, cascade | |
| `video_id` | uuid FK → videos, cascade | |
| `question_id` | uuid FK → quiz_questions, cascade | |
| `reason` | `quiz_report_reason` | |
| `note` | text? | ≤ 500 |
| `status` | `quiz_report_status` default `open` | |
| `status_changed_at`, `status_changed_by_admin_id`, `status_changed_by_user_id` | | as `segment_reports` |
| `created_at` | timestamptz | |

Unique `(user_id, question_id)`: a second report of the same question changes nothing.
Accepted is final (the question is gone); open ⇄ dismissed is allowed.

## 7. `lesson_tab_uses` (learner data)

`(user_id, video_id)` PK, `tab lesson_tab`, `used_at`. Both FKs cascade. Written when the learner
opens a tab (FR-032).

## 8. What each lesson operation does

| Operation | Quiz data |
|---|---|
| Learner deletes or cancels own lesson | cascade: quiz, questions, tries, reports, tab use |
| Admin removes library lesson (soft) | rows stay; every read filters `removed_at`; queued quiz jobs are deleted with the lesson's other jobs |
| Admin returns a lesson to its learner | rows follow `video_id`; reports on it leave the Reports view (library filter); queued **and processing** `create_quiz` jobs deleted (the worker of a processing one gets 404), `quiz_state` null where it was `queued` (`ready` and `unavailable` stay) |
| Admin moves a lesson to the library | rows follow; same job rule |
| Suggestion approved (`copyLesson`) | the active quiz and active questions are copied with new ids; `quiz_state` copied, except `queued` → null (the copy has no job, so the sweeper queues one); tries not copied |
| Timeline save or restore | nothing changes; the quiz becomes "out of date" |
| Lesson prepared again (retry) | a quiz in the result replaces the old one. It is ignored when the lesson editor's sentences were kept (`timeline_version > 0`): its sentence numbers would not match |
| Sentences saved while a `create_quiz` job runs | the result is not stored; the job is queued again, the attempt is not counted |

A quiz that enters the library with a learner's lesson (approve or move) counts as approved with
it (owner decision 2026-12-24). The suggestion review screen does not show the questions; staff
can read, edit and delete them in the library lesson editor.
