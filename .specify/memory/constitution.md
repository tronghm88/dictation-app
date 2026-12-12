<!--
Sync Impact Report
==================
Version change: 2.0.0 → 3.0.0
Bump rationale: MAJOR — Principle I, Principle V's baseline, Principle VI's idempotency key and
the "Playback" constraint are redefined so that lessons can also be built from the owner's own
audio files (feature 002-audio-file-dictation). The owner's own audio files MAY now be stored in
one private object store outside the VPS and played in the app. All rules for audio downloaded
from YouTube stay as they were. Approved by the project owner on 2026-12-12 (spec 002,
clarification Q1: A, storage: a free-tier S3-compatible service such as Supabase Storage).

Modified principles:
  I. Privacy and Controlled AI Use — split into rules for YouTube audio (unchanged) and new
     rules for the owner's own audio files (private object storage, owner-only access,
     short-lived links, no AI processing by the storage provider)
  V. Simplicity First — baseline now includes one private object store for owner audio files
  VI. Resilient, Idempotent Pipeline — upsert key is (user_id, source identity): YouTube ID or
      audio content fingerprint

Modified constraints (Technology and Security Constraints):
  Playback — YouTube lessons: YouTube IFrame Player only (unchanged). Audio-file lessons: the
  app plays the owner's stored audio through short-lived links.
  Added: Audio storage. Operations: audio backup rule. Performance: "video" → "lesson".

Added sections: none
Removed sections: none

History:
  2.0.0 (2026-12-05) — Principle I redefined: AI reports may use a configurable cloud AI
  provider with anonymised, aggregated input; lesson-data preparation stays local.
  1.0.0 (2026-12-05) — first ratified version, derived from "PRD – YouTube Dictation App.md"
  (Draft v0.1). Principle IV (Test-First) is a TECHVIFY recommendation, confirmed by the
  project owner on 2026-12-05.

Templates:
  ✅ .specify/templates/plan-template.md   — gates read from this file; no change needed
  ✅ .specify/templates/spec-template.md   — no change needed
  ✅ .specify/templates/tasks-template.md  — no change needed
  ✅ .specify/templates/commands/*.md      — no principle names referenced
  ✅ specs/002-audio-file-dictation/spec.md — already written for 3.0.0 (FR-005, FR-024..FR-024c)
  ✅ specs/001-youtube-dictation-system/*  — still valid: it covers YouTube lessons only, whose
                                             rules did not change. Its plan says "Postgres
                                             (only store)" and "(user_id, youtube_id)"; these
                                             stay true for YouTube lessons
  ⚠ CLAUDE.md                              — points to the 001 plan; /speckit-plan for 002
                                             should update it
  ⚠ "PRD – YouTube Dictation App.md"       — still says "LLM local only" (§12, NFR-05, F-37)
                                             and has no audio-file lessons; owner to update
  ⚠ README.md                              — does not exist yet

Deferred TODOs: none
-->

# YouTube Dictation App Constitution

## Core Principles

### I. Privacy and Controlled AI Use

- Audio downloaded from YouTube MUST stay on the home worker machine and MUST be deleted
  after processing, including when processing fails.
- Audio files that the owner imports from their own folder ("owner audio") MAY be uploaded to
  one private object store outside the VPS, so the owner can play them in the app. That store
  MUST NOT be public. Owner audio MUST be playable only by the owning account, through links
  that expire after a short time. The web client MUST NOT hold storage credentials.
- The object store is used for storage only. Owner audio MUST NOT be sent to any service that
  processes it with AI. Owner audio MUST be deleted from the store when its lesson is deleted.
- Building lesson data from a video or from owner audio (transcription, word timing, sentence
  splitting, vocabulary extraction, sentence translation) MUST run locally on the worker. Audio
  and full transcripts MUST NOT be sent to any external AI service.
- AI reports MAY use an external AI provider, chosen by configuration. Data sent to it MUST be
  limited to aggregated statistics and practice items selected by code (for example expected
  word / typed word pairs and their counts). It MUST NOT contain account data (email, name,
  user or device IDs), audio, or full transcripts.
- The AI provider, model and API key MUST be configurable without code changes; the key MUST
  come from the environment and MUST NOT be committed or logged. The same applies to the
  object store's endpoint and credentials.
- Transcripts and learning data MUST be visible only to the owning account. No sharing and
  no cross-user cache.
- Secrets MUST NOT be committed. Configuration comes from environment variables.

Rationale: personal-use scope and YouTube terms (PRD §10, R-01, R-02; NFR-04). Report input is
anonymised practice data, which the owner accepted sending to a cloud provider (amendment
2.0.0); lesson data stays local because it is built from audio. Owner audio is the owner's own
study material; the owner accepted keeping it in a private third-party store so it can be
played on any computer (amendment 3.0.0). YouTube audio is never stored or played.

### II. Code Computes, AI Interprets

- Anything that can be computed deterministically (scoring, word diff, error classification,
  statistics, streaks, speech rate) MUST be computed by code, not by an LLM.
- An LLM MAY only interpret pre-aggregated numbers and propose recommendations. It MUST NOT
  produce or change any number shown to the learner.
- Every LLM output MUST be validated by code before it is stored: JSON schema check, and for
  vocabulary items a `wordRange` that matches words in the source sentence. Items that fail
  are dropped.
- The input of every AI report MUST be selected and computed by code, and MUST be stored with
  the report (with provider, model and prompt version), so results can be audited.

Rationale: prevents fabricated vocabulary and statistics (PRD §5, F-22, F-35, R-07).

### III. Per-User Isolation from Day One

- Every business table MUST carry `user_id`, and every query MUST be scoped by it.
- Each worker MUST authenticate with its own revocable device token, stored only as a hash.
  Device tokens MUST be limited to `/ingest/*`.
- Data from the worker MUST be treated as untrusted: schema validation, payload size limits
  and rate limits on the ingest API.

Rationale: phase A is single-user, but phase B must not need a refactor (AD-07, NFR-01, NFR-02).

### IV. Test-First for Learning Logic

- Text normalisation, word diff, hint-ladder rules (H-01 to H-11), sentence scoring, error
  classification, Leitner scheduling and streak rules MUST have automated tests written
  before the implementation, and those tests MUST fail first.
- Each PRD acceptance criterion that can be automated MUST map to at least one test.
- A bug fix MUST start with a failing test that reproduces it.

Rationale: these rules decide what the learner sees as right or wrong; a silent regression
breaks the core product.

### V. Simplicity First

- Use the simplest design that meets the requirement. The agreed baseline is: one NestJS
  monolith, one Python worker, one PWA, Postgres as the only database, one private object
  store for owner audio files only, and the `jobs` table as the queue.
- Adding a new runtime service, message broker, cache, vector store, or native mobile app
  MUST be justified in the plan's Complexity Tracking section with the simpler option that
  was rejected and why.
- No speculative features: build only what the current phase needs (YAGNI).

Rationale: AD-03, AD-04, AD-05; a single owner operates the whole system.

### VI. Resilient, Idempotent Pipeline

- The worker MUST pull jobs from the API. It MUST NOT write to the database directly and
  MUST NOT need any inbound port.
- Result writes MUST be idempotent (upsert by `(user_id, source identity)`, where the source
  identity is the YouTube ID or the content fingerprint of an owner audio file); re-running a
  job or an import MUST NOT create duplicates.
- Stuck jobs MUST return to `queued` after a timeout and fail after a bounded number of
  attempts, with the error visible to the user.
- Raw `words` and `pipeline_version` MUST be stored so segmentation can be re-run without
  downloading audio again.
- Learning MUST NOT depend on the worker being online.

Rationale: AD-01, PRD §7 fault tolerance, NFR-09, R-04, R-10.

### VII. Configuration over Hard-Coding

- Tunable thresholds MUST live in configuration, not in code: hint-ladder listen counts,
  segmentation parameters, padding, scoring weights, streak thresholds, Leitner intervals,
  daily video limit.
- Changing one of these values MUST NOT require a code change or a migration.

Rationale: many values in the PRD are marked "tạm, để test" (temporary, for testing).

## Technology and Security Constraints

- **Backend**: NestJS monolith, Postgres. **Worker**: Python 3.11 in a `uv` venv on a
  Mac mini M4 (mlx-whisper, whisperx, spaCy, mlx-lm, yt-dlp, ffmpeg).
- **AI reports**: generated by the backend through a provider-neutral interface; provider
  (for example Anthropic, OpenAI, Google Gemini), model and key are set by configuration.
  **Frontend**: one PWA for web and mobile.
- **Playback**: YouTube lessons play only through the YouTube IFrame Player API; the app MUST
  NOT play audio downloaded from YouTube. Owner-audio lessons play the owner's stored audio in
  the browser through short-lived links.
- **Audio storage**: one private, S3-compatible object store for owner audio only (for example
  a free-tier service such as Supabase Storage). Its space and download limits MUST be checked
  in the plan of any feature that adds audio.
- **Hosting**: one VPS with Docker Compose. Postgres listens only on the internal Compose
  network. Only ports 80, 443 and key-based SSH are open; HTTPS through a reverse proxy.
- **Auth**: JWT for users; device flow and hashed, revocable tokens for workers.
- **Time**: day boundaries for streaks are computed on the server in the user's time zone
  (default Asia/Ho_Chi_Minh).
- **Operations**: daily `pg_dump` backup kept outside the VPS; worker logs to a daily file.
  Owner audio is not backed up separately: the owner keeps the original files, and an import
  can be run again.
- **Performance**: opening a lesson for a 10-minute video or audio file MUST take under 1 s on 4G;
  answer checking runs on the client and gives instant feedback (NFR-07).
- **Scope**: English only. No payments, ads, or content sharing between users in phase A.

## Development Workflow and Quality Gates

- New or large work follows the SpecKit feature cycle (specify → clarify → plan → tasks →
  analyze → implement → test). Small changes use `/speckit-fast`; bugs use `/speckit-fix`.
- Every spec MUST trace its requirements to PRD IDs (US-, F-, H-, NFR-, AD-) where they
  exist, and MUST separate requirements, assumptions and open questions.
- Every plan MUST pass the Constitution Check before Phase 0 research and again after
  design.
- A change is done only when: tests pass, linters pass, no secret is in the diff, and a
  human has reviewed it. AI-generated code is not trusted without review.
- Human approval is REQUIRED for production deployment, destructive data operations,
  schema migrations on production data, and any change to Principles I–III.
- Moving from phase A to phase B MUST NOT start before legal advice is obtained
  (PRD §10).

## Governance

- This constitution overrides other practices in this repository. Where a plan conflicts
  with it, the plan changes or the conflict is justified in Complexity Tracking.
- Amendments are made through `/speckit-constitution`, recorded in the Sync Impact Report,
  and approved by the project owner.
- Versioning follows semantic versioning: MAJOR for removing or redefining a principle,
  MINOR for adding a principle or section or materially expanding guidance, PATCH for
  wording and clarifications.
- Code review MUST check compliance with these principles. `CLAUDE.md` and the current
  `plan.md` provide runtime development guidance.

**Version**: 3.0.0 | **Ratified**: 2026-12-05 | **Last Amended**: 2026-12-12
