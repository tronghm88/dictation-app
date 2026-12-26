<!--
Sync Impact Report
==================
Version change: 10.0.0 → 10.1.0
Bump rationale: MINOR — guidance is added to Principles I, III and VII for feature
013-ai-cost-control; nothing is removed or redefined. Approved by the project owner on 2026-12-26
("Duyệt, theo từng người").

Modified principles:
  I.   Privacy and Controlled AI Use — every feature that uses an external AI provider has a limit
       for each user and records its use, without content.
  III. Per-User Isolation — the counts administrators may see include AI use and its cost for each
       account.
  VII. Configuration over Hard-Coding — AI limits, prices and budget are configuration.

Modified constraints: none. Added sections: none. Removed sections: none.

Templates:
  ✅ .specify/templates/*                  — gates read from this file; no change needed
  ✅ specs/013-ai-cost-control/spec.md     — written for this version
  ⚠ specs/011-writing-exercise/*           — FR-043, FR-050 and the planned totals must follow spec
                                             013 (one shared record, use for each account)
  ⚠ AI comments in reports (spec 001 US6)  — have no limit for each user until spec 013 is built

Deferred TODOs: none

Previous report (10.0.0)
------------------------
Version change: 9.0.0 → 10.0.0
Bump rationale: MAJOR — Principle I is redefined for feature 011-writing-exercise: more may be
sent to the external AI. Approved by the project owner on 2026-12-26 (clarification of spec 011,
option "A").

Modified principles:
  I.   Privacy and Controlled AI Use — a repeat review of the same writing text may also send the
       comments of that text's earlier reviews; never scores, levels or another text.

Modified constraints: none. Added sections: none. Removed sections: none.

Templates:
  ✅ .specify/templates/*                  — gates read from this file; no change needed
  ✅ specs/011-writing-exercise/*          — updated with this version
  ⚠ "PRD – YouTube Dictation App.md"       — does not describe the writing exercise; owner to update
  ⚠ AI provider's terms                    — training use and retention not checked (spec 011)

Deferred TODOs: none

Previous report (9.0.0)
-----------------------
Version change: 8.0.0 → 9.0.0
Bump rationale: MAJOR — Principles I, II and III are redefined for feature 011-writing-exercise.
Approved by the project owner on 2026-12-26: changes 1 and 2 in
docs/requirements/writing-exercise/requirement.md section 9, changes 3 and 4 while the spec was
written.

Modified principles:
  I.   Privacy and Controlled AI Use — (1) an online AI may review a learner's own text, after the
       learner agreed, with only the question, the lesson level and a short list of main ideas;
       (3) moderators and administrators may read a comment that a learner reported as wrong, with
       the sentence it quotes and without who reported it.
  II.  Code Computes, AI Interprets — (2) for the writing exercise only, AI may choose the level of
       each criterion, with a quote as proof; code checks it and computes the score.
  III. Per-User Isolation — (3) reading writing comment reports; (4) moderators may read and change
       the writing questions of library lessons and resolve reports on them.

Modified constraints: none. Added sections: none. Removed sections: none.

Templates:
  ✅ .specify/templates/*                  — gates read from this file; no change needed
  ✅ specs/011-writing-exercise/spec.md    — written for this version
  ⚠ "PRD – YouTube Dictation App.md"       — does not describe the writing exercise; owner to update
  ⚠ Sign-up data note                      — must mention learners' texts (spec 011 FR-045)
  ⚠ AI provider's terms                    — training use and retention not checked (spec 011)

Deferred TODOs: none

Previous report (8.0.0)
-----------------------
Version change: 7.0.0 → 8.0.0
Bump rationale: MAJOR — Principle III is redefined for fast change
20261225-074000-google-signin-single-login: one account table with one role (learner, moderator,
administrator) and one sign-in page. Approved by the project owner on 2026-12-25 ("ok hãy update
constitution"), and changed before release the same day on the owner's instruction to keep admins
and learners in one table as one account, with a role column ("B").

Modified principles:
  III. Per-User Isolation — an administrator is an account with the administrator role, no longer
       a separate account. Administrator functions keep their own session.

Modified constraints: Auth — Google Sign-In for learners and administrators.
Added sections: none. Removed sections: none.

Templates:
  ✅ .specify/templates/*                  — gates read from this file; no change needed
  ✅ specs/003-sign-up-user-admin/spec.md  — updated (FR-020, FR-022, User Stories 1, 3, 8)

Deferred TODOs: none

Previous report (7.0.0)
-----------------------
Version change: 6.1.0 → 7.0.0
Bump rationale: MAJOR — Principles I and III are redefined for feature
007-listening-comprehension (listening quiz): a second kind of learner report (wrong quiz
question on a library lesson) may be read and resolved by moderators and administrators, and
moderators may read and change the quiz questions of library lessons. Approved by the project
owner on 2026-12-24 (/speckit-plan for spec 007: "i approve now").

Modified principles:
  I.  Privacy and Controlled AI Use — quiz questions are lesson data built locally on the
      worker; quiz answers, scores and listen counts are private learning data; question
      reports on library lessons are readable like wrong-answer reports.
  III. Per-User Isolation — moderators may read and change quiz questions of library lessons
       and resolve question reports; listing those reports across learners is a second named
       exception to `user_id` scoping.

Modified constraints: Performance — quiz answers are scored on the server.
Added sections: none. Removed sections: none.

Templates:
  ✅ .specify/templates/plan-template.md   — gates read from this file; no change needed
  ✅ .specify/templates/spec-template.md   — no change needed
  ✅ .specify/templates/tasks-template.md  — no change needed
  ✅ specs/007-listening-comprehension/spec.md — written for this version
  ✅ CLAUDE.md                             — points to the 007 plan (updated by the plan)
  ⚠ "PRD – YouTube Dictation App.md"       — does not describe the quiz; owner to update
  ⚠ Legal advice (PRD §10)                 — not obtained; unchanged

Deferred TODOs: none

Previous report (6.1.0)
-----------------------
Version change: 6.0.0 → 6.1.0
Bump rationale: MINOR — new section "Administration UI" added. Requested and approved by the
project owner on 2026-12-20 (fast change 20261220-192028-admin-design-system). No principle is
removed or redefined.

Modified principles: none
Added sections: Administration UI — the admin area MUST follow
  design-system/dictation-admin/MASTER.md (WGSN × Coloro S/S 27 palette, status with icon + text,
  WCAG AA in light and dark, self-hosted fonts, tokens, no UI kit without justification).
Removed sections: none

Templates:
  ✅ .specify/templates/plan-template.md   — gates read from this file; no change needed
  ✅ .specify/templates/spec-template.md   — no change needed
  ✅ .specify/templates/tasks-template.md  — no change needed
  ✅ design-system/dictation-admin/MASTER.md, preview.html — added with this version
  ⚠ specs/003, 004, 005 admin pages        — restyled by fast change 20261220-192028

Deferred TODOs: none

Previous report (6.0.0)
-----------------------
Version change: 5.0.0 → 6.0.0
Bump rationale: MAJOR — Principles I and III are redefined to add a Moderator role (feature
005-moderator-lesson-editor): a learner chosen by the admin may read and edit the content of
library lessons and read wrong-answer reports on library lessons, with the reporter's email
partly hidden. Approved by the project owner on 2026-12-19 (/speckit-plan for spec 005:
"Approve v6.0.0").

Modified principles:
  I.  Privacy and Controlled AI Use — learning data stays visible only to its learner, except
      wrong-answer reports on library lessons (kind, note, sentence, date, reporter), which
      moderators (reporter's display name, or partly hidden email when there is none) and
      administrators (full email) may read; typed answers and all other practice data never.
  III. Per-User Isolation — new bullet: moderators are learner accounts with a role set only by
       the admin; moderator functions are separate from administrator functions; lesson content
       writes by moderators are limited to library lessons and audited; the cross-learner
       listing of library wrong-answer reports is the one named exception to `user_id` scoping.
  Depends on the learner display name (fast change 20261219-113633-learner-name).

Modified constraints and workflow: none
Added sections: none
Removed sections: none

History:
  5.0.0 (2026-12-13) — master library (feature 004): Principles I, III, V, VI, VII and the Scope
  constraint redefined; library ships switched off.
  4.0.0 (2026-12-12) — Principle III redefined for phase B (admin accounts, system tables, shared
  worker); phase-B features ship switched off until legal advice (feature 003).
  3.0.0 (2026-12-12) — owner audio files may be stored in one private object store and played
  in the app (feature 002). Principles I, V, VI and the Playback constraint redefined.
  2.0.0 (2026-12-05) — Principle I redefined: AI reports may use a configurable cloud AI
  provider with anonymised, aggregated input; lesson-data preparation stays local.
  1.0.0 (2026-12-05) — first ratified version, derived from "PRD – YouTube Dictation App.md"
  (Draft v0.1). Principle IV (Test-First) is a TECHVIFY recommendation, confirmed by the
  project owner on 2026-12-05.

Templates:
  ✅ .specify/templates/plan-template.md   — gates read from this file; no change needed
  ✅ .specify/templates/spec-template.md   — no change needed
  ✅ .specify/templates/tasks-template.md  — no change needed
  ✅ specs/004-master-library/*            — written for 5.0.0; unaffected by 6.0.0
  ✅ specs/005-moderator-lesson-editor/*   — written for 6.0.0
  ✅ specs/002-audio-file-dictation/spec.md — updated for the library and learner uploads
  ⚠ specs/002-audio-file-dictation/plan.md, tasks.md — written for 3.0.0; superseded where
                                             specs/004-master-library/research.md R14 says so;
                                             tasks to be regenerated
  ✅ CLAUDE.md                             — points to the 005 plan
  ⚠ "PRD – YouTube Dictation App.md"       — does not describe the library; owner to update
  ⚠ Legal advice (PRD §10)                 — not obtained; sign-up, shared worker and library
                                             stay off or private-group only until it is

Deferred TODOs: none
-->

# YouTube Dictation App Constitution

## Core Principles

### I. Privacy and Controlled AI Use

- Audio downloaded from YouTube MUST stay on the home worker machine and MUST be deleted
  after processing, including when processing fails.
- Audio files of lessons ("lesson audio": files the admin imports into the library and files a
  learner uploads for their own lessons) MAY be kept in one private object store outside the
  VPS, so they can be played in the app. That store MUST NOT be public. Lesson audio MUST be
  playable only by accounts that may open the lesson, through links that expire after a short
  time. The web client MUST NOT hold storage credentials or upload URLs.
- The object store is used for storage only. Lesson audio MUST NOT be sent to any service that
  processes it with AI. Lesson audio MUST be deleted from the store when its lesson is deleted
  or removed, unless another lesson still uses that object.
- Building lesson data from a video or from lesson audio (transcription, word timing, sentence
  splitting, vocabulary extraction, sentence translation, level estimate, listening-quiz
  questions) MUST run locally on the worker. Audio and full transcripts MUST NOT be sent to any external AI service.
- AI reports MAY use an external AI provider, chosen by configuration. Data sent to it MUST be
  limited to aggregated statistics and practice items selected by code (for example expected
  word / typed word pairs and their counts). It MUST NOT contain account data (email, name,
  user or device IDs), audio, or full transcripts.
- For the writing exercise, an external AI provider MAY review a learner's own text, only after
  the learner agreed to a notice that names the provider and what is sent. Data sent MUST be
  limited to the question, the learner's text, the lesson level and a short list of the lesson's
  main ideas, and, when the same text is reviewed again, the comments of its earlier reviews.
  Scores, criterion levels and comments on any other text MUST NOT be sent. It MUST NOT contain
  account data, audio, or full transcripts. When the learner withdraws the agreement, nothing
  more MUST be sent.
- The AI provider, model and API key MUST be configurable without code changes; the key MUST
  come from the environment and MUST NOT be committed or logged. The same applies to the
  object store's endpoint and credentials.
- Every feature that calls an external AI provider for a user MUST have a limit for each user and
  day, checked by the server before the call. Failed calls MUST count toward a limit too. A feature
  without a configured limit MUST NOT run. Each call MUST be recorded with account, feature, model,
  tokens, cost and result, and MUST NOT be recorded with any content or lesson.
- Learning data (practice, answers, quiz tries and listen counts, writing texts and their
  feedback, scores, notebook, statistics, reports) MUST be visible only to the owning learner. Lesson content (transcript, translations, vocabulary, audio) MUST be
  visible only to the owning account, except library lessons: content the admin puts in the
  master library MAY be read by learners the admin gave library access, while the library is
  switched on. Wrong-answer reports on library lessons (report kind, the learner's note, the
  sentence, the date and who reported) MAY be read by moderators and administrators
  (Principle III). Moderators see the reporter's display name, or the email partly hidden when
  the learner has no name; administrators MAY see the full email. Question reports on library
  lessons (reason, the learner's note, the question, the date and who reported) MAY be read in
  the same way, without the learner's answers, texts or score. Writing comment reports (a feedback
  comment the learner reported as wrong and the sentence it quotes) MAY be read by moderators and
  administrators, only when the learner chose to send them, and without who reported. Moderators MAY see the display
  name of the moderator who last saved a lesson. A moderator MUST NOT see a full email, typed
  answers or, apart from the reports above, any other practice data of another learner. No other sharing and no cross-user
  cache.
- Secrets MUST NOT be committed. Configuration comes from environment variables.

Rationale: personal-use scope and YouTube terms (PRD §10, R-01, R-02; NFR-04). Report input is
anonymised practice data, which the owner accepted sending to a cloud provider (amendment
2.0.0); lesson data stays local because it is built from audio. Owner audio is the owner's own
study material; the owner accepted keeping it in a private third-party store so it can be
played on any computer (amendment 3.0.0). Learners need feedback on their own sentences within the
study session, so their texts may be reviewed online with their agreement (amendment 9.0.0). The library lets the owner prepare good lessons once
for a private group; learners' own uploads are their personal study material (amendment 5.0.0).
YouTube audio is never stored or played.

### II. Code Computes, AI Interprets

- Anything that can be computed deterministically (scoring, word diff, error classification,
  statistics, streaks, speech rate) MUST be computed by code, not by an LLM.
- An LLM MAY only interpret pre-aggregated numbers and propose recommendations. It MUST NOT
  produce or change any number shown to the learner, except as in the next point.
- For the writing exercise only, an LLM MAY choose the level of each scoring criterion, with a
  quote from the learner's text as proof. Code MUST check that each level is in its allowed range
  and that each quote is in the text, MUST NOT use a level whose quote is not there, and MUST
  compute the score. A level that means "nothing to judge" needs no quote.
- Every LLM output MUST be validated by code before it is stored: JSON schema check, and for
  vocabulary items a `wordRange` that matches words in the source sentence. Items that fail
  are dropped.
- The input of every AI report MUST be selected and computed by code, and MUST be stored with
  the report (with provider, model and prompt version), so results can be audited.

Rationale: prevents fabricated vocabulary and statistics (PRD §5, F-22, F-35, R-07).

### III. Per-User Isolation from Day One

- Every table that holds learner data MUST carry `user_id`, and every query on it MUST be
  scoped by it.
- System tables (administrator sessions, audit events, counters,
  library categories) MAY have no `user_id`. They MUST NOT hold learning content (lessons,
  transcripts, audio, notebook items, statistics, reports).
- Library lessons MUST belong to one system "library" account, which can never sign in, so
  that every content row still has an owning `user_id`.
- Administrators MAY see account data, and the lesson content of library lessons, of lessons a
  learner suggested for the library, and the titles of a learner's lessons when moving them to
  the library. Administrators MAY read wrong-answer reports and question reports on library
  lessons, and writing comment reports (Principle I). Apart from these reports, administrators
  MUST NOT see learners' practice data (answers, writing texts, scores, notebook, statistics, AI
  evaluation reports); counts are allowed, including the AI use and its cost for each account.
- One person has one account, with exactly one role: learner, moderator or administrator.
  The administrator role MUST be given only by the deployment (`ADMIN_EMAIL`) or the operator
  (`seed:admin`), never from the web. Administrator functions MUST be reached only with a
  server-side administrator session, separate from the learner session: a learner session MUST
  NOT reach an administrator function, and an administrator session MUST NOT reach a learner
  function. An administrator session MUST be started only by signing in to an account with the
  administrator role: with its password, or with a Google identity that has a verified,
  Google-run address. An account that gets the role at start-up MUST NOT keep an earlier
  password, Google link or session.
- Moderators are accounts that the admin gave the moderator role; only the admin sets
  or removes it, and the role is checked on every request. Moderator functions MUST be separate
  from administrator functions (own routes and guard). A moderator MAY read and change the
  content of library lessons (title, level, category, tags, sentences and their words, quiz
  questions, writing questions) and MAY read and resolve wrong-answer reports, quiz question
  reports and writing question reports on library lessons. A moderator MAY read writing comment
  reports (Principle I). Apart from these reports, a moderator MUST NOT read or change
  learners' own lessons or any practice data. Every moderator change MUST be in the audit log,
  and the previous sentences of a lesson MUST be kept so the admin can restore them.
- Listing wrong-answer reports, quiz question reports and writing question reports of library
  lessons, and writing comment reports, across learners are the only reads of learner tables that
  are not scoped by `user_id`; they are allowed only for moderators and administrators. The first
  three MUST be limited to library lessons. A writing comment report MUST show only the comment,
  the quoted sentence, the kind of writing, the lesson level and the date, never the lesson or the
  learner. Changing or removing a reported question MUST NOT expose any learner's answers, texts
  or score.
- Each worker MUST authenticate with its own revocable device token, stored only as a hash,
  and belongs to one account. Device tokens MUST be limited to `/ingest/*`.
- The operator MAY mark a worker as shared. A shared worker MAY claim jobs of any active
  account. Each result MUST be written only to the account that owns the job, job payloads
  MUST NOT contain account data (email, name, settings), and no prepared data is reused
  between accounts.
- Data from the worker MUST be treated as untrusted: schema validation, payload size limits
  and rate limits on the ingest API.

Rationale: phase B (a closed group of learners) starts with feature 003; the per-user design
from phase A carries it without a refactor (AD-07, NFR-01, NFR-02). A shared worker lets
learners without a machine get lessons, while each account's data stays its own.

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
  store for lesson audio only, and the `jobs` table as the queue.
- Adding a new runtime service, message broker, cache, vector store, or native mobile app
  MUST be justified in the plan's Complexity Tracking section with the simpler option that
  was rejected and why.
- No speculative features: build only what the current phase needs (YAGNI).

Rationale: AD-03, AD-04, AD-05; a single owner operates the whole system.

### VI. Resilient, Idempotent Pipeline

- The worker MUST pull jobs from the API. It MUST NOT write to the database directly and
  MUST NOT need any inbound port.
- Result writes MUST be idempotent (upsert by `(user_id, source identity)`, where `user_id` is
  the owning account — a learner or the library account — and the source identity is the
  YouTube ID or the content fingerprint of an audio file); re-running a job or an import MUST
  NOT create duplicates.
- Stuck jobs MUST return to `queued` after a timeout and fail after a bounded number of
  attempts, with the error visible to the user.
- Raw `words` and `pipeline_version` MUST be stored so segmentation can be re-run without
  downloading audio again.
- Learning MUST NOT depend on the worker being online.

Rationale: AD-01, PRD §7 fault tolerance, NFR-09, R-04, R-10.

### VII. Configuration over Hard-Coding

- Tunable thresholds MUST live in configuration, not in code: hint-ladder listen counts,
  segmentation parameters, padding, scoring weights, streak thresholds, Leitner intervals,
  daily lesson quotas, the worker's daily job cap, length and size limits of lessons, and the
  limits, prices and budget of AI use.
- Changing one of these values MUST NOT require a code change or a migration.

Rationale: many values in the PRD are marked "tạm, để test" (temporary, for testing).

## Technology and Security Constraints

- **Backend**: NestJS monolith, Postgres. **Worker**: Python 3.11 in a `uv` venv on a
  Mac mini M4 (mlx-whisper, whisperx, spaCy, mlx-lm, yt-dlp, ffmpeg).
- **AI reports**: generated by the backend through a provider-neutral interface; provider
  (for example Anthropic, OpenAI, Google Gemini), model and key are set by configuration.
  **Frontend**: one PWA for web and mobile.
- **Playback**: YouTube lessons play only through the YouTube IFrame Player API; the app MUST
  NOT play audio downloaded from YouTube. Audio lessons play their stored lesson audio in the
  browser through short-lived links.
- **Audio storage**: one private, S3-compatible object store for lesson audio only (for
  example a free-tier service such as Supabase Storage). Its space and download limits MUST be checked
  in the plan of any feature that adds audio.
- **Hosting**: one VPS with Docker Compose. Postgres listens only on the internal Compose
  network. Only ports 80, 443 and key-based SSH are open; HTTPS through a reverse proxy.
- **Auth**: JWT for learners; email and password or Google Sign-In (ID token verified on the
  server); server-side sessions for administrator functions;
  device flow and hashed, revocable tokens for workers.
- **Time**: day boundaries for streaks are computed on the server in the user's time zone
  (default Asia/Ho_Chi_Minh).
- **Operations**: daily `pg_dump` backup kept outside the VPS; worker logs to a daily file.
  Lesson audio is not backed up separately: the owner keeps the original library files, and an
  import can be run again; learners keep their own original files.
- **Performance**: opening a lesson for a 10-minute video or audio file MUST take under 1 s on 4G;
  dictation answer checking runs on the client and gives instant feedback (NFR-07). Quiz answers
  are scored on the server, and correct answers reach the client only after submitting.
- **Scope**: English only. No payments or ads. No content sharing between learners, except
  lessons the admin puts in the master library.

## Administration UI

- The administration area (`apps/web/src/admin`, routes under `/admin`) MUST follow the admin
  design system in `design-system/dictation-admin/MASTER.md`. A page file in
  `design-system/dictation-admin/pages/` overrides the master for that page. The learner app is
  not bound by it.
- Brand colours (WGSN × Coloro S/S 27: Luminous Blue as primary, Energy Orange as accent, Pop
  Pink, Meadowland Green, Clay) are decorative. Status MUST use the semantic colours (red error,
  green success, amber warning) together with an icon and text, never colour alone.
- Text MUST meet WCAG AA contrast (4.5:1; 3:1 for large text and UI graphics) in both light and
  dark themes. Focus MUST stay visible, every action MUST work with the keyboard, and
  `prefers-reduced-motion` MUST be respected.
- Components MUST use the design tokens, not raw colour values. Fonts MUST be self-hosted; the
  app MUST NOT load fonts or styles from a third-party CDN.
- Adding a CSS framework or UI component kit MUST be justified in the plan's Complexity Tracking
  section.
- Code review of an admin UI change MUST check it against the design system. Changing the design
  system itself is done by editing `MASTER.md` with the owner's approval.

Rationale: one consistent, accessible admin experience; brand colours must not be mistaken for
status; no third-party calls that expose administrators (Principle I); simplicity (Principle V).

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
  (PRD §10). Code that lets other people use the app MAY be built and tested before that, but
  MUST ship switched off by configuration, and MUST be switched on in production only after
  legal advice is obtained. The master library MUST ship switched off; the operator MAY open it
  to a small private group chosen by the admin, and MUST NOT open it to everyone before legal
  advice is obtained.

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

**Version**: 10.1.0 | **Ratified**: 2026-12-05 | **Last Amended**: 2026-12-26
