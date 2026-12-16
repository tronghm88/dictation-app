# Phase 0 Research: YouTube Dictation System (Phase A)

**Feature**: `001-youtube-dictation-system` | **Date**: 2026-12-05
**Inputs**: `spec.md` (with Clarifications 2026-12-05), `.specify/memory/constitution.md` v1.0.0,
`PRD – YouTube Dictation App.md` v0.1, plan prompt in `spectask-prompts.md`.

**Existing code**: none. The repository is greenfield (only the PRD, the prototype HTML and
SpecKit files), so there are no symbols to reuse or call chains to integrate with.

Legend: **Fixed** = decided by the PRD or the constitution, recorded only for traceability.
**Chosen** = decided in this plan. **Verify** = a fact to confirm in the first spike, because
it depends on library versions or hardware behaviour that this plan cannot confirm.

---

## R1. Monorepo layout and tooling — Chosen

- **Decision**: One git repository. TypeScript apps and packages use **npm workspaces**
  (owner decision, 2026-12-05). The Python worker is a separate **uv** project inside the same
  repo, not part of the npm workspaces. No Nx or Turborepo at the start.
  - `apps/api` (NestJS), `apps/web` (PWA), `apps/worker` (Python)
  - `packages/grading`, `packages/contracts`, `packages/tsconfig`
  - `infra/` for Compose, reverse proxy, backup and launchd files
- **Rationale**: the user asked for one repo with independently deployable services and shared
  libraries where needed. npm workspaces (built into npm 7+) link shared packages locally
  with no extra tool. Principle V: the build orchestrators add caching and graphs we do not need for 3 apps
  and 2–3 packages. They can be added later without moving code.
- **Alternatives considered**: Nx (strong, but heavy config for a one-person project);
  Turborepo (useful caching, not needed yet); separate repos (breaks the "one repo" request
  and makes shared contracts harder); pnpm workspaces (stricter about undeclared
  dependencies and faster, but one more tool to install; the owner prefers npm). Mitigation for
  npm's hoisting: each app and package declares every dependency it imports, and a lint rule
  (`import/no-extraneous-dependencies`) fails the build on undeclared imports.

## R2. Independent deployment — Chosen

- **Decision**: three deploy units, each with its own version, build and pipeline:

  | Unit | Artifact | Target | Trigger |
  |---|---|---|---|
  | api | Docker image | VPS (Docker Compose) | changes in `apps/api/**`, `packages/grading/**`, `packages/contracts/**` |
  | web | Docker image (static files + small web server) | VPS (Docker Compose) | changes in `apps/web/**`, `packages/grading/**`, `packages/contracts/**` |
  | worker | uv project + launchd agent | Mac mini M4 (not Docker: needs Apple GPU) | changes in `apps/worker/**`, `packages/contracts/schemas/**` |

  CI uses path filters so a change in one app does not rebuild the others. Shared packages
  are consumed from source inside the repo (dependency `"@dictation/grading": "*"`, linked by
  npm workspaces), not published to a registry. Docker builds for one app run
  `npm ci --workspace apps/<app> --include-workspace-root` from the repo root.
- **Contract compatibility rule**: because the worker and the api deploy at different times,
  the ingest API accepts the **current and previous** ingest contract version (header
  `X-Ingest-Contract: <major>`). A breaking change bumps the major version. The api is
  deployed first, then the worker.
- **Rationale**: the user's request; the worker cannot run in Docker on macOS with GPU access.
- **Alternatives considered**: one Compose stack for everything (worker cannot use Metal GPU in
  Docker on macOS); publishing packages to a private registry (overhead without benefit for
  one repo).

## R3. Shared libraries: what is shared and why — Chosen

- **Decision**: only two shared code packages, each with a clear reason:
  1. `packages/grading` (TypeScript, no runtime dependencies on frameworks): normalisation,
     word diff, hint-ladder logic, sentence score, error classification, vocabulary/answer
     matching, and default config values. Used by **web** (instant client-side grading,
     FR-034) and by **api** (it recomputes word errors and scores from the submitted text, so
     statistics never depend on numbers the client sent; Principle II).
  2. `packages/contracts`: the OpenAPI document for the public API, the JSON Schemas for the
     ingest API, and TypeScript types generated from them. Used by api, web and worker (the
     worker reads the JSON Schemas and generates/validates Pydantic models from them).
  - `packages/tsconfig` holds shared compiler and lint config only (no code).
- **Rationale**: grading logic must be identical on client and server; contracts must be
  identical across three deployables in two languages. Nothing else is shared yet (YAGNI).
- **Alternatives considered**: grading only on the server (breaks instant feedback, NFR-07);
  grading only on the client and trusting its numbers (breaks Principle II for statistics);
  a Python port of grading (not needed: the worker does not grade).

## R4. Backend — Fixed (NestJS monolith, Postgres) + Chosen details

- **Decision**: NestJS (TypeScript, Node.js LTS) modular monolith with modules: `auth`,
  `devices`, `videos`, `ingest`, `lessons`, `practice`, `notebook`, `stats`, `reports`,
  `streak`, `jobs`. ORM: **Prisma** with migrations. Postgres 16.
- **Rationale**: AD-04. Prisma gives typed queries, a clear migration history and JSONB support.
  Every query goes through a repository helper that requires `userId` (Principle III).
- **Alternatives considered**: TypeORM (weaker typing of results); Drizzle (lighter, good
  option, but smaller NestJS ecosystem); raw SQL (more code to maintain).
- **Verify**: current Prisma support for `FOR UPDATE SKIP LOCKED` is through raw SQL; the job
  claim query is written as one raw SQL statement (see R6).

## R5. Authentication — Chosen (within NFR-01)

- **Decision**:
  - Learner: email + password (Argon2id hash), short-lived JWT access token (15 min) plus a
    rotating refresh token in an httpOnly, Secure, SameSite=Strict cookie, stored hashed in
    `refresh_tokens`. No public sign-up: the owner account is created by a CLI seed command.
  - Worker: device authorization flow similar to OAuth 2.0 Device Authorization Grant
    (RFC 8628): `POST /auth/device/start` returns a `device_code` and a short `user_code`;
    the learner confirms the `user_code` in the web app (`POST /auth/device/confirm`); the
    worker polls `POST /auth/device/token` and receives an opaque random token (≥ 256 bits),
    stored only as SHA-256 hash in `devices.token_hash`. The token's scope is `ingest` only.
    Revocation sets `revoked_at`; every ingest call checks it.
- **Rationale**: NFR-01, AD-07, Principle III. The device flow avoids typing a password on the
  worker.
- **Alternatives considered**: long-lived static API key in an env file (no revocation per
  device, easy to leak); mTLS (too much setup for one user).
- **Note**: the PRD lists `start` and `confirm`; this plan adds `POST /auth/device/token` for
  the worker to collect the token after confirmation.

## R6. Job queue in Postgres — Fixed (AD-03) + Chosen details

- **Decision**:
  - Claim: one statement
    `UPDATE jobs SET status='processing', locked_at=now(), device_id=$d, attempts=attempts+1
     WHERE id = (SELECT id FROM jobs WHERE user_id=$u AND status='queued' AND type = ANY($types)
     ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *`.
  - Reaper: a scheduled task in the api every 10 minutes returns jobs in `processing` for more
    than 2 hours to `queued`, or marks them `failed` when `attempts >= 3`.
  - The daily limit N applies to `transcribe` jobs (the only job type for the worker after
    constitution 2.0.0; `type` stays an enum so new worker job types can be added).
  - Result write is an upsert keyed by `(user_id, youtube_id)`; segments and vocabulary of a
    video are replaced in one transaction, so a repeated result creates no duplicates.
- **Rationale**: PRD §7 fault tolerance; Principle VI.
- **Alternatives considered**: Redis/BullMQ, RabbitMQ (rejected by AD-03 and Principle V).

## R7. Frontend PWA — Chosen (within AD-05)

- **Decision**: React + TypeScript + Vite, with a PWA plugin for the manifest and service
  worker. TanStack Query for server state. Plain CSS modules (or a small utility CSS) — no
  component framework required. The service worker caches the app shell only; lesson data is
  fetched live (full offline practice is out of scope per spec Assumptions).
- **Device focus** (clarification 2026-12-05): desktop-first. Dictation screens are built and
  tested for desktop browsers only; a responsive mobile layout covers adding videos, video list,
  flashcards, notebook, stats, streak and reports. A `useIsDictationCapable()` check (viewport
  width + pointer type) shows the "use a computer" message on phones.
- **Rationale**: one codebase for desktop and phone (AD-05); fast first load; good tooling for
  Vitest and Playwright.
- **Alternatives considered**: Next.js (server rendering not needed; adds a Node server to
  deploy); Vue/Svelte (equally valid; React chosen for ecosystem and hiring fit — confirm if
  the owner prefers another).
- **Not needed now**: iOS on-screen keyboard handling for dictation (dictation is desktop-only;
  mobile dictation is a later phase).

## R8. Player control and time-range replay — Chosen

- **Decision**:
  - YouTube IFrame Player API, created with `cc_load_policy=0`, `rel=0`, `playsinline=1`.
  - Sentence play: `seekTo(start − pad)`, `playVideo()`, then a `requestAnimationFrame` loop
    reads `getCurrentTime()` and calls `pauseVideo()` when `t ≥ end + pad`. `pad` default
    200 ms (config, range 150–250 ms).
  - Time-range replay (clarification Q4): the learner drags two handles on the sentence time
    bar; the range is clamped to `[start, end]` with a minimum length (default 0.5 s, config);
    playback uses the same loop. No word timings are used on the client.
  - Speeds: offer the intersection of `{0.5, 0.75, 1}` and `getAvailablePlaybackRates()`.
  - Captions: an overlay band covers the lower part of the player while a sentence is open,
    plus a "hide video" toggle (H-10), because the app cannot force-disable YouTube captions.
- **Rationale**: F-04, F-05, F-08, F-10, H-10, R-08.
- **Verify**: actual stop accuracy on desktop Chrome, Safari and Firefox (target: ≥ 90% of
  sentences without words of the neighbour sentence, SC-002).

## R9. Worker pipeline — Fixed (PRD §7) + Chosen details

- **Decision**: Python 3.11, uv venv, steps exactly as PRD §7: `yt-dlp` (+ Deno runtime) →
  `ffmpeg` mono 16 kHz → `mlx-whisper` (`whisper-large-v3-turbo`, `language=en`) →
  `whisperx.align()` → rule-based segmentation (config) → vocabulary + **sentence translation**
  with `mlx-lm` → validation → `POST result` → delete audio in a `finally` block.
  Libraries: `httpx` (API client), `pydantic` (models generated from
  `packages/contracts/schemas`), `spacy` + `wordfreq` (pre-filter), `pytest`.
  - Translation (clarification Q1): batched prompts of ~10 sentences, JSON output
    `[{"idx": n, "vi": "..."}]`, validated by schema; a missing or empty translation is stored
    as null (spec FR-013a), never invented by code.
  - Vocabulary: each item's `wordRange` must match the sentence words; otherwise it is dropped
    (F-22).
- **Legal/copyright** (owner decision 2026-12-05): vocabulary and translation stay local
  because sending video sentences to a cloud provider adds copyright and provider-terms risk
  (PRD R-02). Revisit only after legal advice before phase B.
- **Verify (spike)**: `mlx-whisper` word output feeding `whisperx.align()` on M4; memory use
  of large-v3-turbo plus a 7–8B 4-bit model on the target RAM; the specific local model is
  chosen after testing 2–3 models (PRD §12). Vietnamese translation quality of the chosen
  model must be checked on sample videos.
- **Risk**: a 7–8B 4-bit model may translate idioms poorly. Mitigation: translation is shown
  only after completion and is clearly marked as machine translation.

## R10. Grading algorithms in `packages/grading` — Chosen

- **Normalisation (F-11)**: lowercase; strip punctuation except in-word apostrophes (curly
  apostrophes become `'`); contractions are **kept as one token** (`I'm` ≠ `I am`; owner decision
  2026-12-10 — hearing a contraction is part of the practice; this replaces the earlier
  expansion table); numbers to words
  with an in-house converter (0–999 999, ordinals, simple decimals) — no dependency, test-first;
  British→American spelling from a bundled word list (**Verify** licence of the list chosen).
- **Diff (F-12, H-05)**: token-level alignment that maximises in-order matches (LCS), with
  Levenshtein distance per token pair to detect near-misses (H-06: distance ≤ 1 for words of
  ≤ 5 letters, ≤ 2 for longer words; thresholds in config).
- **Any-position matches (H-07)**: after LCS, remaining typed tokens are matched to unmatched
  expected positions by earliest occurrence, limited to the number of times each token was
  typed.
- **Error classification (F-31, FR-061)** — simple rules only (owner decision 2026-12-05), no
  word list, phonetic library or stemmer. Applied per aligned token pair, first match wins:
  1. `word_boundary`: typed and expected are equal after removing spaces (`alot` / `a lot`).
  2. `missing_function_word`: an expected token is missing and is in a fixed list of ~50
     function words (a, an, the, of, to, in, on, at, for, is, are, …).
  3. `missing` / `extra`: any other missing or extra token.
  4. `inflection`: the two tokens differ only by a suffix from a fixed list
     (`s`, `es`, `ed`, `d`, `ing`, `'s`), e.g. `want` / `wanted`.
  5. `spelling`: edit distance 1–2 (e.g. `recieve` / `receive`, also `their` / `there`).
  6. `wrong_word`: everything else.
  - No `sound_alike` type in code. Repeated pairs (any type, mostly `spelling` and
    `wrong_word`) are selected by code and commented on by the AI report (R12). This also
    removes the PRD overlap between `spelling` and `sound_alike`.
  - Because `word_errors` stores `expected` and `typed`, a richer classifier can be added later
    and re-run on old data without losing history.
- **Score (H-11)**: `max(10, 100 − 3 × replays − 10 × revealedWords)`; 0 for reveal-all or
  skip; weights in config.
- **Vocabulary visibility after correction (FR-030a)**: an item stays visible only if its
  normalised tokens appear in order in the normalised corrected text.
- **Rationale**: Principle II, Principle IV; all rules are pure functions and easy to test.

## R11. Practice state, active time and streak — Chosen

- **Decision**:
  - One `segment_attempts` row per try; status `in_progress | completed | skipped | revealed`.
    Progress (replays, checks, hint level, revealed word indexes, replayed time ranges) is
    saved with debounced `PATCH /attempts/:id` calls (≤ 1 per 2 s, and on page hide). Typed
    text is never sent (clarification Q3).
  - On resume, the client loads the open attempt of the current sentence and restores counts,
    hint level and revealed words; the input starts empty.
  - Active time: the client counts seconds only while there was an interaction in the last
    2 minutes (config) and sends deltas with `POST /activity` every 60 s and on page hide.
    The server assigns the delta to the user's local date at receipt time (F-39).
  - Lesson completion: when the last open sentence becomes completed/skipped, the server
    inserts into `lesson_completions` only if no row exists for `(user_id, video_id)`; only
    that first insert increments `daily_activity.lessons_completed` (clarification Q2). It also
    creates the lesson report, `ready` with its rule insights (R12).
  - Streak is computed on read from `daily_activity.qualified` in the user's time zone.
- **Rationale**: FR-032a/b, FR-070–FR-074; server-side day boundaries (F-39).
- **Alternatives considered**: server-side heartbeats with interaction events (more traffic,
  same result for one user).

## R12. Reports: rule insights + AI semantic codes + localized rendering — Chosen

Owner decisions 2026-12-05: reports run in the api (not the worker); the AI returns only codes
as JSON; the backend renders the text (spec Clarifications, FR-066a–c).

- **Trigger**: lesson completed for the first time; weekly Monday 00:30; monthly on day 1 at
  00:30 (Asia/Ho_Chi_Minh).
- **Step 1 — input (code)**: period, counts, average score, first-check accuracy, error-type
  shares, comparison with the previous period, speech-rate buckets, hardest sentences (as
  **segment IDs only**), and the top 20 repeated error pairs `{ref, expected, typed, errorType,
  count}`. Stored in `reports.input`.
- **Step 2 — rule insights (code, synchronous)**: an insight catalogue in
  `apps/api/src/reports/insights/catalog.ts`. Each entry has a code, a source (`rule` or `ai`),
  a parameter schema and, for rules, a pure function with configurable thresholds. Examples:

  | Code | Source | Rule / meaning |
  |---|---|---|
  | `ACCURACY_IMPROVED` / `ACCURACY_DROPPED` | rule | first-check accuracy changed ≥ 5 points vs previous period |
  | `MISSES_FUNCTION_WORDS` | rule | `missing_function_word` share ≥ 20% |
  | `ENDING_ERRORS` | rule | `inflection` share ≥ 15% |
  | `WORD_BOUNDARY_ERRORS` | rule | `word_boundary` share ≥ 10% |
  | `FAST_SPEECH_HARDER` | rule | accuracy on fast sentences (> 3 words/s) ≥ 15 points lower |
  | `PRACTICE_SENTENCES` | rule | the 5 lowest-score sentences |
  | `CONSISTENT_STUDY` | rule | qualified days ≥ 5 in the week |
  | `CONFUSES_SOUND_ALIKE` | ai | pairs the AI marks as sound-alike (`pairRefs`) |
  | `LINKING_SOUND_ERRORS` | ai | pairs caused by connected speech, e.g. "gonna"/"going to" (`pairRefs`) |
  | `SUGGEST_VIDEO_TYPE` | ai | one of `slower_speech`, `clear_accent`, `conversation`, `lecture`, `news` |

  Added 2026-12-16 so that no section of FR-066 is empty: `SENTENCES_COMPLETED` and
  `NO_REPEATED_MISTAKES` (strengths), `REPEATED_MISTAKES` (top 5 repeated pairs) and
  `ACCURACY_STEADY` (change below the threshold). A lesson report covers all practice of the
  lesson up to its first completion.

  The report is `ready` as soon as rule insights exist (no waiting for the AI).
- **Pairs sent to the AI (decision 2026-12-16)**: only pairs repeated at least
  `reports.minPairCount` (2) times whose words are made of letters (with `'`, `-` or a space
  between them, at most 40 characters), so a password or a long number is not sent. An answer with an
  email address gives no word errors at all. Known limit: a name typed as a plain word, or a number
  below a million (stored as words), can be sent when the same mistake is repeated.
- **Step 3 — AI insights (async)**: if `AI_REPORTS_ENABLED`, a scheduled task (every minute)
  sends **only the aggregates and the error pairs** (no sentences, no IDs except local `ref`
  numbers) with a JSON Schema. The schema allows only `ai` codes, `pairRefs` that exist in the
  input, and enum values; no free-text or number fields. Validation: schema check, then each
  code and ref checked against the catalogue and input; invalid items are dropped. Up to 3
  attempts with backoff; then `ai_status = unavailable`.
- **Step 4 — rendering (code, on read)**: `GET /reports` renders text with templates in
  `apps/api/src/reports/i18n/{vi,en}.json` using the learner's `settings.locale` (default `vi`).
  Numbers and words come from `reports.input` (e.g. "their → there (5 lần)"). Changing the
  language re-renders without an AI call.
- **Rationale**: no AI-written numbers or text (Principle II, SC-009 by construction);
  multi-language for free; consistent across providers; cheaper (short output); only word pairs
  leave the server (lower copyright exposure than sentences); reports work with AI off.
- **Trade-off accepted**: text is template-based and less personal; a new kind of insight needs
  a new catalogue entry and templates (a code change).
- **Alternatives considered**: AI free-text reports (previous design; numbers could be
  invented, one call per language); AI choosing all codes (unnecessary: number-based insights are
  deterministic — TECHVIFY guidance prefers code where AI is not needed).

## R16. Provider-neutral AI client — Chosen (FR-068)

- **Decision**: a small interface in `apps/api/src/ai/`:
  ```ts
  interface AiStructuredProvider {
    readonly name: 'anthropic' | 'openai' | 'gemini';
    generateJson(req: { system: string; prompt: string; jsonSchema: object;
                           maxOutputTokens: number; timeoutMs: number })
      : Promise<{ data: unknown; model: string; inputTokens?: number; outputTokens?: number }>;
  }
  ```
  Each adapter uses the provider's native structured-output feature (JSON Schema) so the model
  can only return schema-valid JSON; the api still validates `data` itself (never trusts the
  adapter). One adapter per provider, each using that provider's **official SDK**: Anthropic
  (`@anthropic-ai/sdk`), OpenAI (`openai`), Google Gemini (`@google/genai`). Only the configured
  adapter is loaded. Configuration (environment, validated at startup):

  | Variable | Example | Notes |
  |---|---|---|
  | `AI_REPORTS_ENABLED` | `true` | `false` (default) → reports have only their rule insights, `ai_status = disabled` (FR-069; corrected 2026-12-16) |
  | `AI_PROVIDER` | `anthropic` \| `openai` \| `gemini` | |
  | `AI_MODEL` | free text, e.g. `claude-opus-5-5` | not validated against a list, so new models need no code change |
  | `AI_API_KEY` | (secret) | never logged; redacted from errors |
  | `AI_TIMEOUT_MS`, `AI_MAX_OUTPUT_TOKENS` | `60000`, `4000` | |

  Adding a provider = one new adapter file + one enum value. Provider-specific request options
  (for example thinking/effort settings) live inside each adapter.
- **Rationale**: owner wants to switch between Claude, Gemini and OpenAI. One JSON-in/JSON-out
  call is all the feature needs, so a thin interface is simpler than a framework. Official SDKs
  support new provider features first.
- **Alternatives considered**: a multi-provider library such as the Vercel AI SDK (one
  dependency for all providers, but another abstraction layer that can lag behind provider
  changes; can replace the adapters later without changing callers); an OpenAI-compatible
  endpoint for all providers (not all features map cleanly; rejected).
- **Cost (estimate)**: ~35 reports/month × ~3k input + ≤ 1k output tokens (JSON codes; less
  than the earlier free-text estimate below, which is kept as an upper bound). With the
  Anthropic price list cached on 2026-11-03: Claude Opus 5.5 ≈ 2.8 USD/month, Claude Sonnet 5.5
  ≈ 1.4 USD/month, Claude Haiku 5.5 < 0.1 USD/month. Check OpenAI/Gemini prices when chosen.
- **Testing**: each adapter has a contract test against a recorded fake HTTP response; the
  report service is tested with a fake provider; no test calls a paid API.

## R13. Hosting, security and operations — Fixed (NFR-03, NFR-11) + Chosen details

- **Decision** (updated 2026-12-07, owner decision): one VPS. The owner's **existing host nginx**
  is the only entry point: Cloudflare (SSL mode Full (strict)) → nginx with a **Cloudflare Origin
  Certificate** → containers. nginx serves one domain and routes `/api/` to `api` and `/` to
  `web` (same origin, so the `SameSite=Strict` refresh cookie works and no CORS is needed); it
  restores the client IP from `CF-Connecting-IP` (`real_ip` module limited to Cloudflare ranges)
  and adds the security headers. Docker Compose runs `api` and `web` with ports published on
  `127.0.0.1` only, `postgres` (internal network only, no published port) and `backup` (daily
  `pg_dump`, upload to off-VPS storage with retention 14 daily + 8 weekly copies). The api sets
  Express `trust proxy` from `TRUST_PROXY` (`loopback` on the VPS; refused value `true`), so the
  login rate limit counts per real client IP. The web image serves static files with `nginx:alpine`.
  *Previous decision: a `caddy` container with automatic HTTPS; dropped because nginx and the
  Cloudflare certificate already exist on the VPS, and two proxies would add work without benefit.* Secrets from
  environment files on the server, never in the repo. Ingest routes: JSON Schema validation,
  body limit (default 5 MB), rate limit per device token.
  Worker: launchd agent with `RunAtLoad` and `StartInterval=3600`, logs to a daily file.
- **Rationale**: NFR-01..NFR-03, NFR-10, NFR-11, Principle I.
- **Open item (deployment-time)**: the off-VPS backup provider is chosen when the VPS is set
  up; the backup container only needs an S3-compatible endpoint or an SSH target.

## R14. Testing strategy — Chosen (Principle IV)

- **Decision**:
  - `packages/grading`: Vitest unit tests written first; every PRD §4 acceptance criterion that
    is pure logic is a named test (for example `"I'm twenty" matches "I'm 20"` but not `"I am 20"`).
  - `apps/api`: Jest (NestJS default) unit tests + integration tests against a real Postgres
    started by Testcontainers; contract tests validate responses against the OpenAPI document
    and ingest payloads against the JSON Schemas.
  - `apps/web`: Vitest + Testing Library for components; Playwright for end-to-end flows
    (stubbed YouTube player for CI, real player for the manual SC-002 check).
  - `apps/worker`: pytest; segmentation, validation and cleanup are unit tested with fixture
    word lists; ASR/LLM calls are behind interfaces and replaced by fakes in tests.
- **Rationale**: Principle IV; the hint ladder and grading rules decide what the learner sees.

## R15. Performance budget for opening a lesson — Chosen

- **Decision**: `GET /videos/:id/lesson` returns segments (text, edited text, translation,
  times), vocabulary and progress in one response, gzip-compressed. For a 10-minute video
  (~150 sentences) the expected size is tens of KB (estimate, to be measured). Word timings are
  not sent to the client. Target: < 1 s on 4G (NFR-07, SC-004), measured with Playwright
  network throttling.
