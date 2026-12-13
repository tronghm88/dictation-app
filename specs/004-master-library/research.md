# Research: Master Library and Per-User Limits

Phase 0 of [plan.md](./plan.md). Each item: Decision, Rationale, Alternatives considered,
Existing code. Decisions of spec 001 (R5 auth, R6 job queue), spec 002 (R1–R11 audio) and spec
003 (R1–R13) stay unless stated. Spec 002 is not implemented yet (3/66 tasks), so its design is
changed here directly where 004 needs it (R14).

## R1. Where library content lives: one system "library" account — Chosen

- **Decision**: add `users.kind` enum `learner | library` (existing rows → `learner`). The
  migration creates exactly one `library` account (partial unique index on `kind = 'library'`),
  `status = active`, an unusable password hash, email `library@system.invalid`. A library
  lesson is a `videos` row whose `user_id` is the library account. Everything that today hangs
  off `videos` (words, segments, vocabulary, jobs, ingest upserts by `(user_id, youtube_id)` /
  `(user_id, audio_sha256)`) works unchanged for library lessons.
  The library account can never sign in (`AuthService.login` and `refresh` refuse
  `kind <> 'learner'` with the same `401 invalid_credentials`), is not in the admin user list,
  has no devices, and `seed:user` refuses its email.
- **Rationale**: Principle III scoping (`user_id` on every content row, `userScoped(...)`)
  keeps working; the ingest path "write results to the job's account" (spec 003 R8) needs no
  change; idempotency keys stay `(user_id, source identity)`; duplicate library YouTube videos
  are refused by the existing `UNIQUE (user_id, youtube_id)`.
- **Alternatives considered**: (a) `videos.user_id` NULL for library rows — touches every
  query, both unique constraints, `jobs.user_id`, cascade rules and the ingest writes; (b) a
  separate `library_lessons` table with its own segments — duplicates the lesson model and
  every practice query.
- **Existing code**: `apps/api/prisma/schema.prisma` (`User`, `Video @@unique([userId,
  youtubeId])`, `Job.userId`); `apps/api/src/common/db/user-scoped.ts` (`userScoped`,
  `requireUserId`); `apps/api/src/auth/auth.service.ts` (login/refresh status checks of 003).

## R2. Who may read a lesson: one helper for every read path — Chosen

- **Decision**: new `apps/api/src/common/db/lesson-access.ts` with
  `readableVideoWhere(viewer)` → Prisma `where` and a SQL fragment, used by every read of a
  lesson or its segments:

  ```text
  removed_at IS NULL AND (
       user_id = :me                                              -- own lessons
    OR (user_id = :library AND :libraryOn AND :myAccess)          -- library lessons
    OR (user_id = :library AND moved_from_user_id = :me)          -- lessons moved from me (FR-009a)
  )
  ```

  `viewer = { userId, libraryAccess }`; `libraryAccess` is read from `users` once per request
  on lesson routes (one indexed row; JWT is not used because access changes must apply at once,
  SC-007). Writes that change lesson content (`correctSegment`, delete, suggest) keep
  `userScoped(...)` = own lessons only. Places to change (found in the code): `VideosService.list`,
  `LessonsService.getLesson` and `ownSegment` (split into `readableSegment` for report/read and
  `ownSegment` for correct), `PracticeService.readyVideo` (start session, restart),
  `NotebookService` (save from a vocabulary item or a segment).
- **Rationale**: one rule in one place; a missed path shows up as a `404` in the isolation tests
  rather than a leak. Practice rows (`practice_sessions`, `lesson_progress`, `segment_attempts`,
  `notebook_entries`) already carry the learner's `user_id`, so FR-003 holds with no change.
- **Alternatives considered**: Postgres row-level security (new mechanism, Principle V); copying
  library lessons into each learner's account (breaks "stored once", FR-002).
- **Existing code**: `lessons.service.ts:72,117`, `practice.service.ts:74,295`,
  `notebook.service.ts:128,166`, `videos.service.ts` (`list`).

## R3. Removing a library lesson keeps history: soft remove — Chosen

- **Decision**: `videos.removed_at timestamptz NULL`. "Delete completely" (FR-009) sets
  `removed_at`, deletes the stored audio object, deletes every `lesson_progress` row of the
  lesson, and keeps `videos`, `segments`, `practice_sessions`, `segment_attempts`,
  `word_errors` and `notebook_entries`. Removed lessons are invisible to `readableVideoWhere`;
  a notebook entry whose segment's video is removed shows "This lesson was removed" and its
  source link is disabled. "Return to learner" (FR-009b) sets `user_id = moved_from_user_id`,
  clears `moved_from_user_id`, deletes other learners' `lesson_progress` rows, keeps the audio.
  Learners' own lessons keep the existing hard delete (spec 002 FR-027).
- **Rationale**: clarification Q2 (history stays). The rows hold only lesson text, already
  needed by the kept notebook entries and statistics; a hard delete would cascade through
  `segments` into attempts and notebook entries.
- **Alternatives considered**: hard delete with `ON DELETE SET NULL` on every history FK
  (schema-wide change; statistics would lose the sentence text); copying history rows into an
  archive table (more code, same result).
- **Existing code**: cascades in `schema.prisma` (`Segment → Video onDelete: Cascade`,
  `NotebookEntry → Segment onDelete: Cascade`).

## R4. Suggestions copy; admin moves re-own — Chosen

- **Decision**:
  - **Approve suggestion** (FR-016): one transaction copies the learner's `videos` row (new id,
    `user_id = library`, `origin = suggestion`), its `words`, `segments` (with `edited_text`
    folded into `text`) and `vocab_items` with `INSERT … SELECT`; `level_estimate` is copied;
    category, level and tags come from the approval form. For audio lessons the api copies the
    stored object to the library key with S3 `CopyObject` before the transaction commits
    (orphan copy on failure is deleted).
  - **Move** (FR-009a): `UPDATE videos SET user_id = :library, moved_from_user_id = :learner,
    origin = 'moved'` for the chosen ready lessons of that learner. No content copy; the
    learner's practice rows already point at the same `video_id`. The audio object keeps its
    key (keys are opaque; R10).
  - A moved lesson's `edited_text` values become the shared text (they were the owner's
    corrections).
- **Rationale**: spec decisions (approve = copy; move = no copy, return possible).
- **Alternatives considered**: reference the learner's object from the library row (breaks when
  the learner deletes their lesson).
- **Existing code**: `IngestService` result writes (same tables); spec 002 `AudioStore`
  interface (to be built) gets `copy(fromKey, toKey)`.

## R5. Learner corrections on library lessons — Chosen

- **Decision**: `PATCH /segments/{id}` (correct) works only on own lessons (`userScoped`);
  library segments answer `403 library_read_only`. The web hides the correct action on library
  lessons and keeps "report wrong answer" (`segment_reports` keeps `user_id`).
- **Rationale**: owner decision in this planning session (spec clarification "(plan)").
- **Alternatives considered**: per-learner overrides table (grading, lesson and vocabulary code
  would read two sources).

## R6. Daily quota per learner — Chosen

- **Decision**:
  - `users.daily_lesson_quota int NULL` (NULL = default from `LESSON_DAILY_QUOTA_DEFAULT`,
    `CHECK (>= 0)`) and `users.daily_lesson_quota_unlimited boolean NOT NULL DEFAULT false`.
  - Ledger table `lesson_quota_uses(id, user_id, video_id NULL, day date, created_at,
    released_at NULL)`. `day` = `(now() AT TIME ZONE :QUOTA_TIME_ZONE)::date`, computed in SQL
    so the server's own zone never matters (FR-024).
  - Adding a lesson (YouTube or audio upload) takes `pg_advisory_xact_lock(hashtext(user_id))`
    (already used by 003's waiting limit), counts unreleased uses of today, refuses with
    `409 quota_reached` (`{ quota, resetsAt }`) or inserts a use with the new `video_id`.
  - Released (`released_at = now()`) when: the job fails for good (`failed`), the worker
    reports `too_long` / `not_audio` / `no_speech`, the learner cancels while waiting (R8), or
    an upload is refused after it arrived. Deleting a lesson after the worker started it does
    not release (clarification Q3).
  - Library jobs (admin links, folder import, re-estimates) write no quota use.
- **Rationale**: a ledger survives lesson deletion (deleted rows cannot be counted) and makes
  "slot given back" one column; the advisory lock avoids two parallel adds both passing.
- **Alternatives considered**: counting `videos.created_at` today (deleted lessons disappear,
  failed ones need status logic); a counter column (lost on cancel/delete races).
- **Existing code**: `VideosService.add` (`pg_advisory_xact_lock`, `maxWaitingPerUser`).

## R7. Global daily worker cap in the api — Chosen

- **Decision**: table `worker_day_counts(day date PRIMARY KEY, claimed int NOT NULL)`. Inside
  `JobsService.claim`, after a job row is chosen and before it is returned:
  `INSERT … ON CONFLICT (day) DO UPDATE SET claimed = claimed + 1 WHERE claimed < :cap
  RETURNING claimed`; no row → the transaction rolls back and `GET /ingest/jobs/next` answers
  `204` with header `X-Daily-Cap-Reached: 1`. Every claim counts, also a retry (spec
  Assumptions). The cap (`WORKER_DAILY_JOB_CAP`, default 50) covers all devices and all job
  types. The worker's own `dailyVideoLimit` (machine safety, `config.json`) stays but its
  default becomes 50, and the README says the lower of the two applies.
- **Rationale**: FR-027 needs one count across learners, library and devices; only the api sees
  all claims. Keeping the worker limit protects the home IP against YouTube rate limits
  independently of the server.
- **Alternatives considered**: worker-only limit (cannot cover several devices; not visible to
  learners); counting `jobs` rows by `locked_at` (retries overwrite `locked_at`).
- **Existing code**: `apps/api/src/jobs/jobs.service.ts` `claim()`;
  `apps/worker/src/worker/runner.py` `_run()` / `DailyCounter`; `config.py` `dailyVideoLimit`.

## R8. Live stage, queue position and cancel — Chosen

- **Decision**:
  - `jobs.stage text NULL` set by a new `POST /api/ingest/jobs/{id}/stage { stage }` (enum:
    `checking`, `downloading`, `transcribing`, `aligning`, `splitting`, `translating`,
    `vocabulary`, `estimating_level`, `uploading_audio`); the worker calls it at each step
    (best effort: a failed call never fails the job).
  - `GET /videos` returns per not-ready lesson `{ stage, queuePosition, capReached }`.
    `queuePosition` = 1 + the number of `queued` jobs of active accounts (incl. library) ordered
    before this job by `(created_at, id)` (1 = next to start; the UI shows `queuePosition − 1`
    lessons before yours) — the same order the shared worker claims (spec 003 R8).
    `capReached` = today's `claimed >= cap`.
  - The web lesson list refetches every 10 s while any lesson is not ready (TanStack Query
    `refetchInterval`), and stops when all are ready or failed.
  - Cancel = `DELETE /videos/{id}` on a lesson whose job is still `queued`: one transaction locks
    the job row `FOR UPDATE`, deletes job and video only if still `queued`, releases the quota
    use, and deletes an uploaded original audio object; if the worker claimed it meanwhile →
    `409 already_started`.
- **Rationale**: FR-028 / FR-028a; polling every 10 s is enough for jobs that take minutes and
  needs no websocket (Principle V).
- **Alternatives considered**: server-sent events or websockets (new moving part); exact
  per-device queue positions (a non-shared device sees only its own jobs; the global order is a
  good, explainable estimate).
- **Existing code**: `jobs.service.ts` claim order `ORDER BY j.created_at, j.id`;
  `ingest.controller.ts`; `runner.py` `_process`.

## R9. Length limits — Chosen

- **Decision**:
  - The api puts `limits: { maxDurationS }` in each job payload: learner jobs
    `YOUTUBE_MAX_DURATION_MIN` / `LEARNER_AUDIO_MAX_DURATION_MIN`, library jobs
    `LIBRARY_MAX_DURATION_MIN` (default 90, replaces spec 002 `audio.maxDurationS`).
  - YouTube: the worker reads the length with `yt-dlp --skip-download` metadata (no audio) and,
    if too long, posts `fail` with code `too_long` (not retryable) before any download.
  - Learner audio: the api refuses `Content-Length > LEARNER_AUDIO_MAX_MB` before reading the
    body (`413 file_too_large`), and checks the first bytes (magic numbers of MP3/ID3, MP4/M4A,
    WAV/RIFF, AAC/ADTS, OGG, FLAC) before storing (`422 not_audio`). The worker runs `ffprobe`
    on the file and posts `fail` `too_long` / `not_audio` / `no_speech`.
- **Rationale**: the app has no YouTube API key and reads no metadata when a link is added
  (spec FR-025 updated); the browser's size and type claims are untrusted (FR-026).
- **Alternatives considered**: YouTube Data API for the length at add time (needs a key and a
  Google project; quota; not needed for a private group).
- **Existing code**: `pipeline/download.py` (`Downloader`), `ingest.service.ts` payload build
  (`payload: { youtubeId, config }`).

## R10. Learner audio upload path: through the api — Chosen

- **Decision**: `POST /api/videos/audio` (`multipart/form-data`, one file). The api: checks the
  quota (R6) and `Content-Length`; streams the body to the object store with
  `@aws-sdk/lib-storage` `Upload` under key `uploads/{uuid}` (no account data, security review L1) while hashing it
  (SHA-256) and checking the first bytes; refuses a duplicate of the learner's own audio
  (`UNIQUE (user_id, audio_sha256)`, `409 duplicate_audio`, object deleted); creates the video
  (`source = audio`, `status = queued`) and a `transcribe_audio` job. The worker gets a
  short-lived presigned GET for the upload in the job payload, prepares the lesson, converts to
  the playback M4A (spec 002 R4), uploads it with a presigned PUT from
  `POST /ingest/jobs/{id}/audio-upload-url`, and posts the result; the api `HeadObject`-checks
  the playback file and deletes the original upload. Playback key:
  `audio/{uuid}.m4a` (opaque; the owner is in the database, not the key, so a move needs no
  object rename); for a `transcribe_audio` job the uuid is the job id, so repeated
  `audio-upload-url` calls give one key per job (security review M2); for a folder-import item
  the uuid is derived from the file's SHA-256, so a retried import overwrites the same object
  (security review follow-up). nginx `client_max_body_size` = `LEARNER_AUDIO_MAX_MB` + 1 MB.
- **Rationale**: one place for all checks (quota, size, magic bytes, duplicate) before anything
  is stored; no CORS rules on the bucket; the browser never sees store credentials or upload
  URLs. 50 MB uploads for a small group are fine on the VPS.
- **Alternatives considered**: browser → presigned PUT straight to the store (needs bucket CORS
  on Supabase, the size can only be fixed by a signed `Content-Length`, and the api checks the
  file only after it is stored); `multer` memory storage (50 MB per request in RAM).
- **Existing code**: none yet (spec 002 not built); spec 002 R3 `AudioStore` interface
  (presign GET/PUT, head, delete) gains `uploadStream` and `copy`. **New api package**:
  `@aws-sdk/lib-storage` (same SDK family as 002's `@aws-sdk/client-s3`).
- **Verify (spike, first task)**: streaming `Upload` to the Supabase S3 endpoint with a 50 MB
  file; `CopyObject` on Supabase.
- **Spike result (T001, 2026-12-13, `apps/api/scripts/spike-audio-store.ts`, SDK
  `@aws-sdk/client-s3` / `lib-storage` 3.1189.0, private bucket on the Supabase S3 endpoint)**:
  - `CopyObject`: works; the copy has the same size and the source stays.
  - Streamed `Upload` (5 MiB parts, queue 2): 50 MB stored in 10.1 s, 10 MB in 3.8 s. Process
    memory grew 32 MB (10 MB file) and 79 MB (50 MB file): it grows with the file in this
    test, so T067 must measure memory again inside the api with `busboy` and back-pressure
    before the "never buffered in memory" rule is called met.
  - Aborted upload (stopped at 10 of 20 MB): no object left, 0 open multipart uploads.
  - 100 MB upload: refused with `413 EntityTooLarge`. The project's storage file size limit
    is 50 MB (Supabase free plan), so every stored object MUST be ≤ 50 MB:
    `LEARNER_AUDIO_MAX_MB` (50) fits; spec 002's `audio.maxBytes` default is lowered to 50 MB
    (done in the 002 docs); a 90-minute library file at 64 kbit/s mono (~43 MB) fits.
  - Presigned PUT/GET (spec 002 T001, `apps/worker/spikes/audio_store/run.sh`): PUT 200, GET
    with `Range` 206, full GET 200 with the same size, PUT and GET after the link expired
    400 `ExpiredToken`, `HeadObject` gives size and `audio/mp4`. Pass.

## R11. Folder import and admin YouTube links write to the library — Chosen

- **Decision**: `devices.serves_library boolean NOT NULL DEFAULT false`, set by a new server
  CLI `npm run device:library -w apps/api -- --id <deviceId> [--off]` (operator on the server =
  admin authority, like `device:share`). Such a device:
  - may call the spec 002 `/api/ingest/audio-lessons/*` endpoints, which now write to the
    library account (a device without the flag gets `403 not_library_device`);
  - claims library jobs (admin YouTube links, re-estimates) in addition to its own account's
    jobs, even when `SHARED_WORKER_ENABLED=false`.
  Admin YouTube links: `POST /api/admin/library/youtube` creates a library `videos` row and a
  `transcribe` job (no quota).
- **Rationale**: spec 002 FR-002 "only the admin may run it"; a server-side flag is the same
  trust model as 003's `device:share`; the worker command needs no admin password.
- **Alternatives considered**: the import CLI signs in with admin credentials (an admin session
  on the worker machine; cookie handling in Python); a separate "library worker" token type.
- **Existing code**: `apps/api/src/devices/device-share.ts`, `IngestDeviceGuard`,
  `JobsService.claim` (`ClaimingDevice.isShared`).

## R12. CEFR level estimate with the local model — Chosen

- **Decision**:
  - New worker step `pipeline/level.py`, after vocabulary, for every transcribe job (YouTube,
    learner audio, folder import) when the job payload has `levelEstimate.enabled`.
  - **Measured by code** (`pipeline/level_metrics.py`, deterministic, tested first): words per
    minute (word timings), mean words per sentence, share of sentences with low-confidence
    words, word count.
  - **Prompt** `level-v1` to the existing `LlmClient` (mlx-lm, `llmModel`, greedy decoding):
    the transcript (if longer than `levelEstimate.maxWords`, default 6,000, an even sample of
    whole sentences) + the metrics; asks for JSON
    `{ level: A1..C2, confidence: low|medium|high, reasons: [1..3 strings, Vietnamese, ≤ 200
    chars], hardWords: [≤ 10 strings, each found in the transcript] }`.
  - **Validation by code** (worker and again in the api): schema; a `hardWords` item that does
    not occur in the transcript (case-insensitive, whole words) is removed and the estimate is
    kept (owner decision 2026-12-13, FR-040); any other invalid answer → no estimate (job still
    succeeds).
  - `runs` (default 1): if > 1, the step runs N times and keeps the middle level by CEFR order.
  - Stored with `promptVersion`, `model`, `metrics`, `createdAt` (Principle II audit).
  - Re-estimate (admin, FR-044): job type `estimate_level`; payload = sentence texts + metrics
    computed by the api from `words`/`segments`; result `POST /ingest/jobs/{id}/result` with
    `{ levelEstimate }` only.
  - **Quality check (SC-011, SC-012)**: `npm run level:eval -w apps/api` compares, for library
    lessons with an admin-confirmed level, the latest estimate with the confirmed level (exact
    and within-one rates) and, for lessons with ≥ 2 estimates of the same prompt+model, whether
    the last two agree. Output only counts and rates.
- **Rationale**: owner decision: the model must read the whole script, because word and phrase
  difficulty matters most; numbers it cannot hear (speed, unclear audio) are measured by code
  (Principle II: code computes, AI interprets, admin decides). Local model → no transcript
  leaves the worker (Principle I). Greedy decoding makes repeated runs identical for the same
  input, so `runs = 1` is expected to meet SC-012; `runs` stays configurable.
- **Alternatives considered**: frequency-list estimate only (word frequency ≠ difficulty, as
  `vocab.py` notes); cloud model (privacy decision needed for learner transcripts; possible
  later for library only); per-word CEFR labels (already found unreliable, `vocab.py`).
- **Existing code**: `apps/worker/src/worker/pipeline/translate.py` (`LlmClient`,
  `MlxLlmClient`, `_extract_json_array`), `vocab.py` (batch prompt, validation pattern,
  `PROMPT_VERSION`), `apps/worker/spikes/local_llm.md` (Qwen2.5-7B-Instruct-4bit, T013 open).
- **Verify (spike)**: time and peak memory of one `level-v1` call on a 30-minute (≈ 4,500
  words) and a 90-minute transcript on the Mac mini (SC-014 budget 2 minutes); JSON validity
  on 20 lessons. If over budget: lower `maxWords`.
- **First result (2026-12-13, 16 GB MacBook, `apps/worker/spikes/llm_compare.py`, model
  `mlx-community/gemma-4-12B-it-4bit`, mlx-lm 0.32.2, whisper loaded in the same process)**:
  on two short written texts (70 and 120 words) the draft prompt gave valid JSON 6/6 times,
  the same level on all 3 repeats (easy text A1, hard text C1), 13–20 s per call, peak memory
  8.9 GB. One hard phrase was not an exact copy of the transcript ("call into question" for
  "called … into question"), so the exact-copy check of `hardWords` is needed. Gemma 4 has a
  reasoning mode that mlx-lm turns on by default: with it on, 0/6 answers were valid (the
  hidden reasoning used the token budget); the worker now passes `enable_thinking=False`.
  **Still open**: time and memory on real 30- and 90-minute transcripts and JSON validity on
  20 real lessons (T002 stays open until then).

## R13. Categories, tags and confirmed level — Chosen

- **Decision**: table `library_categories(id, name citext UNIQUE, position int)`;
  `videos.category_id uuid NULL → library_categories ON DELETE RESTRICT`;
  `videos.cefr_level cefr NULL` (admin-confirmed, library only); `videos.tags text[] NOT NULL
  DEFAULT '{}'` with a GIN index; tags normalised in the api (trim, collapse spaces, lower
  case, 1–40 chars, ≤ 10, unique). Tag suggestions: `SELECT DISTINCT unnest(tags)` of library
  lessons with a prefix filter (small library). Learner filters are query parameters of
  `GET /videos` (`origin`, `categoryId`, `level`, `tag` repeatable = all must match).
- **Rationale**: Principle V; tags have no management page (spec), so a join table adds
  nothing now.
- **Alternatives considered**: `tags` + `video_tags` tables (needed only for rename/merge,
  deferred).
- **Existing code**: `Cefr` enum already exists in `schema.prisma` (used by `vocab_items`).

## R14. Changes to the spec 002 design (not built yet)

| 002 item | Change |
|---|---|
| `videos` audio columns (002 data-model §1) | kept; `audio_key` format becomes `audio/{uuid}.m4a` (R10); `UNIQUE (user_id, audio_sha256)` now also gives library dedupe (library account) |
| Audio lessons are created `ready`, no jobs (002 §1) | still true for the folder import; **learner uploads** use `queued` → job `transcribe_audio` → `ready` / `failed` |
| `audio.maxDurationS` 5400 | replaced by `LIBRARY_MAX_DURATION_MIN` (90) and `LEARNER_AUDIO_MAX_DURATION_MIN` (30) env settings |
| `audio.maxBytes` 50 MB (playback file check) | kept as the server-side check of the stored playback file; learner upload size is `LEARNER_AUDIO_MAX_MB` (50) |
| Ingest audio endpoints write to the device's account | write to the library account; only `serves_library` devices (R11) |
| `GET /videos/{id}/audio` owner only | anyone for whom `readableVideoWhere` allows the lesson (R2) |
| `DELETE /videos/{id}` audio only | own lessons of both sources; cancel rule for waiting lessons (R8) |
| 002 tasks.md (66 tasks) | out of date; regenerate after this plan (`/speckit-tasks` for 002 and 004, see plan "Delivery Order") |

## R15. Configuration (Principle VII) — Chosen

All new values are api environment variables, parsed with the existing `int` / `bool` / `str`
helpers in `config.ts`, so an invalid value stops start-up with its name (existing rule; spec
FR-030 updated). Worker values that must follow them are sent in the job payload, so the
operator changes one place.

| Variable | Default | Min |
|---|---|---|
| `LIBRARY_ENABLED` | `false` | — |
| `LESSON_DAILY_QUOTA_DEFAULT` | `1` | 0 |
| `WORKER_DAILY_JOB_CAP` | `50` | 1 |
| `YOUTUBE_MAX_DURATION_MIN` | `30` | 1 |
| `LEARNER_AUDIO_MAX_MB` | `50` | 1 |
| `LEARNER_AUDIO_MAX_DURATION_MIN` | `30` | 1 |
| `LIBRARY_MAX_DURATION_MIN` | `90` | 1 |
| `QUOTA_TIME_ZONE` | `Asia/Ho_Chi_Minh` | valid IANA name (checked with `Intl.DateTimeFormat`) |
| `LEVEL_ESTIMATE_ENABLED` | `true` | — |
| `LEVEL_ESTIMATE_RUNS` | `1` | 1 (max 5) |
| `LEVEL_ESTIMATE_MAX_WORDS` | `6000` | 500 |

`SERVER_DEFAULTS.worker.dailyVideoLimit` (api, unused by the api since 003) is removed; the
worker `config.json` `dailyVideoLimit` default becomes 50 (R7).

## R16. Tests first (Principle IV) — Chosen

Written and failing before the code:
- `lesson-access` isolation: learner without access / library off / removed lesson / moved
  lesson → `404` on every read route (list, lesson, segment report, practice start, notebook
  save, audio URL); library practice rows of two learners never mix (SC-002, SC-003).
- quota: parallel adds (10 at once with quota 1 → exactly 1 accepted), day boundary at 00:00
  UTC+7 with the server in UTC, release on fail/cancel/too_long, no release after start,
  unlimited and 0.
- worker cap: 60 queued, cap 50 → 50 claims, then `204` + header; next day continues in order
  (SC-006, using an injectable clock).
- cancel race: cancel vs claim in parallel → exactly one wins.
- suggestion: approve copies (content equal, ids new, learner rows unchanged), duplicate video
  refused, other pending ones auto-rejected; move + return keeps progress.
- level: `level_metrics` numbers on fixtures; JSON validation drops invalid answers; median of
  runs; api re-validation of `hardWords`.
- upload: size, magic bytes, duplicate, broken stream → no object, no quota use (SC-009).
