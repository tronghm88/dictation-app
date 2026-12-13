# Research: Audio File Dictation Lessons

**Feature**: `specs/002-audio-file-dictation/spec.md` | **Date**: 2026-12-12
**Constitution**: 3.0.0 (owner audio in one private object store, playback through short-lived links)

Each item: Decision, Rationale, Alternatives considered, Existing code. Items marked **Verify**
are confirmed in the first spike task, not open requirements.

## Existing code this feature builds on

| Area | Symbol / file | How this feature uses it |
|---|---|---|
| Worker pipeline | `Runner._build_result` (`apps/worker/src/worker/runner.py`) | Everything after `downloader.download()` (transcribe → align → tail drop → split → proper nouns → translate → vocabulary → `TranscribeResult`) moves into one shared function used by both `run-once` and `import-audio` |
| Worker CLI | `build_parser`, `build_steps`, `run_once` (`apps/worker/src/worker/cli.py`) | New sub-command `import-audio`; reuses `build_steps`, `load_worker_config`, `setup_logging`, `KeychainTokenStore` |
| Run lock | `hold_run_lock` (`runner.py`) | Import takes the same lock, so it never runs at the same time as `run-once` (one ASR + one LLM model in memory) |
| ffmpeg | `YtDlpDownloader` (`pipeline/download.py`) calls ffmpeg as a subprocess without a shell | Same pattern for `ffprobe` (duration) and the two conversions |
| Ingest API | `IngestService.storeResult` (`apps/api/src/ingest/ingest.service.ts`), `checkTranscribeResult`, `recheckVocabItems` | The body of `storeResult` (words upsert, segment update by `idx`, vocabulary replace, keep `edited_text`) is extracted into `storeLessonData(tx, videoId, result)` and reused for audio |
| Ingest auth | `IngestDeviceGuard`, `IngestRateLimitGuard`, `X-Ingest-Contract` (`apps/api/src/devices/*`, `apps/api/src/ingest/*`) | New audio endpoints live under `/api/ingest/*` with the same guards |
| Lesson model | `videos` table, `Video` model (`apps/api/prisma/schema.prisma`) | Extended with a `source` column; all other tables already key on `video_id` and need no change |
| Player | `PlayerLike`, `createPlayerController` (`apps/web/src/player/player-controller.ts`) | An `HTMLAudioElement` adapter implements `PlayerLike`; the controller (padding, stop loop, range replay) is reused unchanged |
| Player hook | `usePlayer(youtubeId, config)` (`apps/web/src/player/usePlayer.ts`) | Takes a lesson source instead of a YouTube ID and picks the YouTube or the audio adapter |
| Lesson page | `LessonPage.tsx` (`playerHost`, `videoHidden`, `captionCover`) | Audio lessons render the placeholder in `playerWrap`; "hide video" hides it |

## R1 — How the import runs

**Decision**: a new worker sub-command `worker import-audio <folder>` (contract:
[contracts/import-audio-cli.md](./contracts/import-audio-cli.md)). It runs on the worker machine
and pushes results through the ingest API. It does not create rows in the `jobs` table.

Per run:
1. Check settings and folder; take the run lock.
2. List the top-level files of the folder; keep supported extensions (configurable, default
   `.mp3 .m4a .wav .aac .ogg .flac`).
3. Compute the SHA-256 of each file (streamed, the file is only read).
4. `POST /ingest/audio-lessons/lookup` with all fingerprints → the api answers which are already
   imported and returns the server defaults (segmentation, ASR, audio limits).
5. For each new file, one at a time: `ffprobe` duration → skip if too long → in a temporary
   work folder, convert to 16 kHz mono WAV (for ASR) and to the playback file (R4) → shared
   lesson pipeline → get an upload URL → upload → `PUT /ingest/audio-lessons/{sha256}` with the
   lesson data. The work folder is deleted in `finally`.
6. Print the summary; exit code shows whether any file failed.

**Rationale**: the owner starts the import by hand on the machine that has the files and the
models. A push flow is simpler than creating queued jobs that point to local paths. The
"pull jobs" rule (Principle VI) is about YouTube work queued from the web; the import adds no
inbound port and no direct database write, which is what that rule protects.

**Alternatives considered**: (a) the web uploads files and queues jobs. Rejected: the spec has
no upload form, and audio would travel through the VPS. (b) The command creates `jobs` rows
and `run-once` processes them. Rejected: the job would have to point to a local path, and
`run-once` would count audio against `dailyVideoLimit` (FR-012).

## R2 — Lesson identity and resume

**Decision**: the identity of an audio lesson is the SHA-256 of the original file bytes,
unique per learner: `UNIQUE (user_id, audio_sha256)`. "Already imported" is decided by the api
(`lookup`), not by a local state file. A re-run after a stop asks again and only processes files
that have no lesson yet.

**Rationale**: content identity covers renamed files and copies in other folders (FR-006, edge
cases). The api is the single source of truth, so a deleted lesson can be imported again.

**Alternatives considered**: file path or name (fails on rename); a local "done" file (gets out
of sync with deletes and with a second machine).

## R3 — Audio storage access

**Decision**: the api is the only component that holds storage credentials. It uses the S3
protocol (AWS SDK for JavaScript v3: `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`)
against the bucket configured by environment variables. The bucket is private.
- Upload: the worker asks for a presigned PUT URL (`POST /ingest/audio-lessons/upload-url`,
  lifetime 15 min) and uploads with `httpx`. It never sees a storage key.
- Store: before saving the lesson, the api checks the object with `HeadObject` (exists, size ≤
  limit, content type).
- Play: the browser asks `GET /api/videos/{id}/audio` (learner JWT, scoped by `user_id`) and
  gets a presigned GET URL. The lifetime is configurable (`audio.urlTtlS`, default 1800 s).
- Delete: `DeleteObject` when the lesson is deleted (FR-027).
- Object key: `audio/{userId}/{sha256}.m4a`. It is deterministic, so a retried upload replaces
  the same object.

When the store is not configured, the audio endpoints answer `503 audio_store_not_configured`,
and YouTube lessons keep working.

**Rationale**: one place for credentials matches constitution 3.0.0 ("the web client MUST NOT
hold storage credentials") and least privilege. Presigned URLs keep audio bytes off the VPS and
the api. They also meet "links expire after a short time" (FR-024, SC-006). Using the S3
protocol, not a Supabase-only SDK, means the owner can move to another S3-compatible store (for
example Cloudflare R2) by changing configuration only.

**Verify** (spike):
- Supabase documents presigned URLs on its S3 endpoint (SigV4 query parameters). Check presigned
  **PUT** and **GET** with the exact SDK version.
- An open issue reports that some modern AWS SDK signing does not work with the Supabase S3
  gateway. If presigned PUT fails, the fallback is Supabase's own signed upload URL / signed URL
  REST calls, behind the same `AudioStore` interface in the api.

**Verify result (spike T001, 2026-12-13)**: `@aws-sdk/client-s3` and `s3-request-presigner`
3.1189.0 against a private bucket on the Supabase S3 endpoint: presigned PUT 200, GET with
`Range` 206, full GET 200 with the same size, PUT and GET after expiry 400 `ExpiredToken`,
`HeadObject` returns size and content type. The fallback is not needed. The project's file size
limit is 50 MB (a 100 MB upload got `413 EntityTooLarge`), so `audio.maxBytes` is 50 MB (R7
table; 004 research R10).

**Alternatives considered**: (a) the worker holds the S3 key. Rejected: Supabase S3 keys give
full access to the project storage, and the key would sit on a second machine. (b) Audio
streams through the api. Rejected: more VPS traffic and load, plus Range request handling. (c) A
public bucket with secret names. Rejected: links never expire (SC-006).

## R4 — Playback file format

**Decision**: the worker converts every file to **AAC-LC, mono, 64 kbit/s, in M4A with
`+faststart`**, using ffmpeg's built-in encoder. Bitrate and channels are configurable
(`audio.bitrateKbps`). The original file is only read, never changed (FR-024c). The fingerprint
is still taken from the original file.

**Rationale**:
- **Size**: about 0.48 MB per minute, so the 1 GB free tier holds about 35 hours of audio.
  With 128 kbit/s MP3 files kept as they are, 1 GB holds about 17 hours.
- **Accurate seeking**: browsers seek inside VBR MP3 files by estimating, which can be off by
  a fraction of a second. That would break sentence start/stop (SC-007). In M4A, the sample
  table gives exact seeks.
- **Support**: AAC in M4A plays in desktop Chrome, Safari and Firefox.
- **Fast start**: `+faststart` puts the index at the front, so playback starts after the first
  range request (SC-004).

The spec assumption "stored as imported unless the plan shows a reason" is met: size and seek
accuracy are the reasons.

**Alternatives considered**: keep the original (VBR MP3 seek drift, larger files); Opus in
WebM/Ogg (smaller, but Safari support is less certain for seeking); 32 kbit/s (speech
artefacts that hurt listening practice).

**Verify result (spike T002, 2026-12-12)**: harness in `apps/web/spikes/audio-seek/`. The source
is a 10-minute repeating chirp (300 → 10 300 Hz every 20 s), so an `AnalyserNode` can tell which
moment is really heard. For each file, 10 ranges of 3 s + 0.2 s padding, spread over the 10
minutes, are played with the controller's stop rule (pause on the first frame where
`currentTime ≥ end + pad`). **Drift** = heard − `currentTime`, minus the same value for the
uncompressed WAV (which removes the audio-graph latency). Served by a local server with Range
support. Results (median / max of 10 ranges, ms):

| File | Chromium drift | WebKit drift | Stop overshoot (both) |
|---|---|---|---|
| M4A from WAV | 0 / 1 | 0 / 0 | ≤ 17 |
| M4A from CBR MP3 | 0 / 1 | 0 / 0 | ≤ 17 |
| M4A from VBR MP3 | 1 / 1 | 0 / 0 | ≤ 17 |
| CBR MP3 as is | 25 / 25 | 13 / 13 | ≤ 17 |
| VBR MP3 as is | 1 409 / 2 880 | 65 / 1 606 | ≤ 13 |

- The converted M4A is exact (≤ 1 ms) in both engines, whatever the original format. A VBR MP3
  played as is drifts by up to **2.9 s**, which would cut whole words. **Decision confirmed.**
- The stop rule stops at most one animation frame late (≤ 17 ms), well inside the 200 ms
  padding, so it does not risk SC-007.
- Limits: Playwright WebKit is Safari's engine, not Safari itself. **Firefox was not measured**:
  the Playwright Firefox build exits at start on this macOS version ("Could not find profile
  folder"). A chirp is not speech, and a local server is not the Supabase endpoint. Firefox,
  real Safari and real speech are checked by hand in T065 (quickstart §5, SC-007 row).

## R5 — Web playback

**Decision**: `createAudioPlayer(url)` returns a `PlayerLike` over a hidden `HTMLAudioElement`:
`seekTo → currentTime`, `playVideo → play()`, `pauseVideo → pause()`, `getCurrentTime →
currentTime`, `setPlaybackRate → playbackRate`, `getAvailablePlaybackRates → [0.5, 0.75, 1]`.
`preload="auto"`. `usePlayer(source, config)` picks the YouTube or audio adapter.
`createPlayerController` is reused unchanged, so padding, the stop loop, range replay, speeds,
replay counting and auto-play of the next sentence behave the same (FR-023, SC-005).

**Expired link**: on a media `error`, the hook asks `GET /videos/{id}/audio` once for a new URL,
sets it, and seeks back to the last time. If that also fails, the page shows the player error
message.

**Placeholder**: one static SVG in `apps/web/public/` with the lesson title shown over it (FR-021,
FR-022). The list uses the same image at thumbnail size, with an "Audio" badge (FR-026).

**Rationale**: the existing controller was built on an injected `PlayerLike` with tests using
fakes, so the new adapter is small and testable. `HTMLAudioElement` timing comes from the media
clock, which is at least as accurate as the YouTube iframe.

**Alternatives considered**: Web Audio API with a decoded buffer (exact timing, but the whole
file must be downloaded and decoded first, which slows lesson open); a separate audio-only
controller (duplicates logic already tested).

## R6 — Data model change

**Decision**: extend `videos`; do not rename it. Add `source` (`youtube` | `audio`), make
`youtube_id` nullable, and add `audio_sha256`, `audio_key`, `audio_bytes` and `source_name` (the
original file name). Add `UNIQUE (user_id, audio_sha256)` and a check constraint that each source
has exactly its own identity. Details: [data-model.md](./data-model.md).

**Rationale**: segments, words, vocabulary, attempts, progress, notebook entries and statistics
already reference `video_id`. Keeping one table means FR-025 and FR-030 work without touching
those modules. Renaming `videos` to `lessons` would touch every module for no user value.

**Alternatives considered**: a separate `audio_lessons` table (every foreign key would need two
nullable parents); a rename to `lessons` (large churn).

## R7 — Limits and configuration (Principle VII)

**Decision**: new api server defaults, returned to the worker by `lookup`:

| Key | Default | Use |
|---|---|---|
| `audio.maxDurationS` | 5400 (90 min) | FR-011; checked by the worker and re-checked by the api |
| `audio.maxBytes` | 52428800 (50 MB) | Upper bound for the converted file; checked on `HeadObject`. 50 MB is the store's file size limit (004 research R10) |
| `audio.urlTtlS` | 1800 | Presigned GET lifetime |
| `audio.uploadUrlTtlS` | 900 | Presigned PUT lifetime |

Worker config (`config.json`): `audioExtensions`, `audioBitrateKbps` (64), `audioChannels` (1).

**Note**: the spec assumed that YouTube already had a maximum length. It has none, so a new
setting is added only for audio. The spec Assumptions section is updated to say so.

## R8 — Deleting an audio lesson

**Decision**: `DELETE /api/videos/{id}` (learner JWT). For `source = audio`, the api deletes the
object (`DeleteObject`, which is idempotent) and then deletes the row; existing cascades remove
segments, attempts, progress and notebook links. If the object delete fails, the row stays and
the api answers `502 audio_store_unavailable`, so the audio is never left behind without a lesson.
For `source = youtube`, the api answers `409 not_deletable` (deleting YouTube lessons is not in
this feature). The list page has a delete action, with a confirm step, for audio lessons only.

## R9 — Free-tier limits and risks (Supabase, checked 2026-12-12)

Free plan: **1 GB file storage**, **5 GB uncached + 5 GB cached egress per month**. Free plans are
not billed for overage. Limits change, so check supabase.com/pricing before relying on them.

- Storage: at 0.48 MB/min (R4), 1 GB ≈ 35 h of audio. A 60-file folder of 30-minute episodes
  (30 h) fits. The command reports `storage full` per file when the store refuses (FR-024b).
- Egress: one 10-minute lesson ≈ 5 MB. The browser keeps the media buffer while the page is open,
  so replays rarely download again. 5 GB ≈ 1 000 lesson opens per month.
- **Verify**: Supabase pauses free projects after a period of inactivity. Check whether storage
  traffic alone keeps the project active. If not, either the owner resumes it from the dashboard,
  or switches the store to another S3-compatible provider by configuration (R3).
- **Verify result (task T003, Supabase docs read 2026-12-12)**:
  - Supabase's docs define inactivity as "not receiving sufficient user **database** activity over
    the past week"; "a few user requests to the database each day" is usually enough. Paid plans
    are never paused.
  - The docs and the KB page do **not** say whether Storage/S3 requests count, or whether Storage
    can be reached while the project is paused. **Assumption: they do not count.** The lesson
    database is our own Postgres on the VPS, so the Supabase project gets no database traffic and
    will likely be paused after about 7 days without use.
  - A paused project "keeps all of its data and settings" and can be restored for up to 1 year.
    The owner gets a warning email about a week before the pause, and another email when it
    happens.
  - **Effect**: while the project is paused, audio lessons cannot play and imports fail with
    `storage unavailable` (the run stops, exit 4: contracts/import-audio-cli.md). YouTube
    lessons, lesson data and practice history are not affected.
  - **Options** (owner decides before production; no code change is needed for 1 or 3):
    1. Accept the pause: when the warning email comes, open the project in the dashboard.
    2. Add a small daily keep-alive request to the Supabase project. Not planned: it adds a
       moving part only to work around the free plan, and the docs say it "isn't a guarantee".
    3. Use an S3-compatible store that does not pause (for example Cloudflare R2), set by
       the `AUDIO_STORE_*` configuration only (R3).
  - Sources: [Project Pausing](https://supabase.com/docs/guides/platform/free-project-pausing),
    [Free project pausing FAQ](https://supabase.com/kb/faqs/platform/free-project-pausing).

## R10 — Things that need no change

- Grading, hint ladder, scoring, corrections, resume, restart, redo: keyed by segment and
  `video_id` (FR-025).
- Notebook, flashcards, statistics, streak: keyed by `video_id` (FR-030, FR-031). The notebook
  "open source sentence" link already goes to `/videos/{id}/lesson?segment=…`.
- AI reports: the input builder uses aggregates and error pairs only. Audio adds no field to it,
  so the anonymisation rules hold (US4 scenario 3).
- Mobile: `DesktopOnly` wraps the lesson page whatever the source (US3 scenario 4).

## R11 — "Not English" check

**Decision**: before the full transcription, the worker runs language detection on the first
30 s of speech with the same ASR model (no forced language), and reads the detected language.
If it is not `en`, the file fails with `not English`. The detection step is configurable
(`audioLanguageCheck`, default on).

**Rationale**: the existing transcriber forces `language="en"` (`MlxWhisperTranscriber`,
`pipeline/transcribe.py`). That is right for YouTube, where the learner chose an English video,
but a folder may hold other material. Forced English on non-English speech gives a wrong
transcript instead of an error (spec edge case).

**Alternatives considered**: no check (bad lessons that look valid); a separate language-ID
model (extra dependency for the same result).

Sources: [Supabase S3 compatibility](https://supabase.com/docs/guides/storage/s3/compatibility),
[Supabase storage issue #750](https://github.com/supabase/storage/issues/750),
[Supabase pricing](https://supabase.com/pricing.md),
[Supabase egress FAQ](https://supabase.com/kb/faqs/platform/egress-cost).
