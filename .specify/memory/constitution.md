<!--
Sync Impact Report
==================
Version change: 1.0.0 → 2.0.0
Bump rationale: MAJOR — Principle I is redefined. It no longer requires all AI work to run
locally: lesson-data preparation stays local, and AI reports may use a configurable cloud AI
provider with anonymised, aggregated input. Approved by the project owner on 2026-12-05.

Modified principles:
  I. "Privacy and Local-Only AI" → "Privacy and Controlled AI Use"
  II. Code Computes, AI Interprets — wording: report input is selected and computed by code
      (no semantic change)

Added sections: none
Removed sections: none

History:
  1.0.0 (2026-12-05) — first ratified version, derived from "PRD – YouTube Dictation App.md"
  (Draft v0.1). Principle IV (Test-First) is a TECHVIFY recommendation, confirmed by the
  project owner on 2026-12-05.

Templates:
  ✅ .specify/templates/plan-template.md   — gates read from this file; no change needed
  ✅ .specify/templates/spec-template.md   — no change needed
  ✅ .specify/templates/tasks-template.md  — no change needed
  ✅ .specify/templates/commands/*.md      — no principle names referenced
  ✅ specs/001-youtube-dictation-system/{spec,plan,research,data-model}.md — updated for 2.0.0
  ⚠ "PRD – YouTube Dictation App.md"       — still says "LLM local only" (§12, NFR-05, F-37);
                                             owner to update
  ⚠ README.md                              — does not exist yet

Deferred TODOs: none
-->

# YouTube Dictation App Constitution

## Core Principles

### I. Privacy and Controlled AI Use

- Audio downloaded from YouTube MUST stay on the home worker machine and MUST be deleted
  after processing, including when processing fails.
- Building lesson data from a video (transcription, word timing, sentence splitting,
  vocabulary extraction, sentence translation) MUST run locally on the worker. Audio and full
  transcripts MUST NOT be sent to any external AI service.
- AI reports MAY use an external AI provider, chosen by configuration. Data sent to it MUST be
  limited to aggregated statistics and practice items selected by code (for example expected
  word / typed word pairs and their counts). It MUST NOT contain account data (email, name,
  user or device IDs), audio, or full transcripts.
- The AI provider, model and API key MUST be configurable without code changes; the key MUST
  come from the environment and MUST NOT be committed or logged.
- Transcripts and learning data MUST be visible only to the owning account. No sharing and
  no cross-user cache.
- Secrets MUST NOT be committed. Configuration comes from environment variables.

Rationale: personal-use scope and YouTube terms (PRD §10, R-01, R-02; NFR-04). Report input is
anonymised practice data, which the owner accepted sending to a cloud provider (amendment
2.0.0); lesson data stays local because it is built from downloaded audio.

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
  monolith, one Python worker, one PWA, Postgres as the only store, and the `jobs` table as
  the queue.
- Adding a new runtime service, message broker, cache, vector store, or native mobile app
  MUST be justified in the plan's Complexity Tracking section with the simpler option that
  was rejected and why.
- No speculative features: build only what the current phase needs (YAGNI).

Rationale: AD-03, AD-04, AD-05; a single owner operates the whole system.

### VI. Resilient, Idempotent Pipeline

- The worker MUST pull jobs from the API. It MUST NOT write to the database directly and
  MUST NOT need any inbound port.
- Result writes MUST be idempotent (upsert by `(user_id, youtube_id)`); re-running a job
  MUST NOT create duplicates.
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
- **Playback**: YouTube IFrame Player API only. The app MUST NOT play downloaded media.
- **Hosting**: one VPS with Docker Compose. Postgres listens only on the internal Compose
  network. Only ports 80, 443 and key-based SSH are open; HTTPS through a reverse proxy.
- **Auth**: JWT for users; device flow and hashed, revocable tokens for workers.
- **Time**: day boundaries for streaks are computed on the server in the user's time zone
  (default Asia/Ho_Chi_Minh).
- **Operations**: daily `pg_dump` backup kept outside the VPS; worker logs to a daily file.
- **Performance**: opening a lesson for a 10-minute video MUST take under 1 s on 4G;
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

**Version**: 2.0.0 | **Ratified**: 2026-12-05 | **Last Amended**: 2026-12-05
