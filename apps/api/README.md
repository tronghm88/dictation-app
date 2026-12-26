# @dictation/api

NestJS modular monolith: learner API (`/api/...`) and ingest API for the worker (`/api/ingest/...`).

## Environment variables

Create `apps/api/.env` for local development (never commit it). Required variables fail the
start-up when missing (`src/common/config`). Secrets are never logged.

| Variable | Required | Default | Notes |
|---|---|---|---|
| `DATABASE_URL` | yes | — | e.g. local Postgres from `infra/compose/docker-compose.dev.yml` |
| `JWT_ACCESS_SECRET` | yes | — | ≥ 32 characters, random (`openssl rand -base64 48`); HS256 |
| `PORT` | no | `3000` | |
| `ACCESS_TOKEN_TTL_S` | no | `900` | 15-minute access token (research R5) |
| `REFRESH_TOKEN_TTL_DAYS` | no | `30` | |
| `WEB_PUBLIC_URL` | no | `http://localhost:5173` | device flow `verificationUrl` = `<WEB_PUBLIC_URL>/settings/workers` |
| `COOKIE_SECURE` | no | `true` | set `false` only for local http |
| `TRUST_PROXY` | no | off | reverse proxy allowed to set `X-Forwarded-For`: `loopback` (nginx on the same VPS), IPs/CIDRs, or a hop count. Off locally. `true` is refused (clients could fake their IP). With Cloudflare in front, see [docs/trust-proxy.md](../../docs/trust-proxy.md) |
| `LOGIN_RATE_LIMIT_MAX` | no | `5` | failed logins allowed per email + IP in one window, then `429` |
| `LOGIN_RATE_LIMIT_WINDOW_S` | no | `900` | rate-limit window (15 minutes) |
| `INGEST_RATE_LIMIT_MAX` | no | `60` | ingest requests (`/api/ingest/jobs/*`) allowed per worker device in one window, then `429` |
| `INGEST_RATE_LIMIT_WINDOW_S` | no | `60` | ingest rate-limit window |
| `SIGNUP_ENABLED` | no | `false` | spec 003: public sign-up page and `POST /api/auth/signup`. Keep `false` until legal advice (constitution 4.0.0) |
| `SIGNUP_RATE_LIMIT_MAX` | no | `5` | sign-up attempts allowed per IP in one window, then `429` |
| `SIGNUP_RATE_LIMIT_WINDOW_S` | no | `900` | sign-up rate-limit window |
| `SIGNUP_DATA_NOTE_VERSION` | no | `2026-12-2` | version of the data-handling note saved with each sign-up; change it when the note text changes |
| `SHARED_WORKER_ENABLED` | no | `false` | spec 003: a device marked with `device:share` prepares lessons for every active learner. Keep `false` until legal advice |
| `ADMIN_IDLE_TIMEOUT_MIN` | no | `30` | admin session ends after this many minutes without a request |
| `ADMIN_MAX_SESSION_H` | no | `8` | admin session ends this many hours after sign-in |
| `GOOGLE_CLIENT_ID` | no | off | OAuth client id of "Sign in with Google" (public, not a secret). See [Sign-in](#sign-in-google-and-admin) |
| `ADMIN_EMAIL` | no | — | the api makes this account an admin at start-up (creates it when needed); an account that is already admin is never changed |
| `AI_REPORTS_ENABLED` | no | `false` | research R16 |
| `AI_PROVIDER` | when AI on | — | `anthropic` \| `openai` \| `gemini` |
| `AI_MODEL` | when AI on | — | free text model id |
| `AI_API_KEY` | when AI on | — | secret; redacted from logs and errors |
| `AI_TIMEOUT_MS` | no | `60000` | |
| `AI_MAX_OUTPUT_TOKENS` | no | `4000` | |

### Master library, limits and level estimate (spec 004, research R15)

An invalid value (not a whole number, below the minimum, above the maximum, or an unknown time
zone) stops the start-up with the variable name.

| Variable | Required | Default | Notes |
|---|---|---|---|
| `LIBRARY_ENABLED` | no | `false` | spec 004: the master library for learners. Keep `false` until it is opened to a private group |
| `LESSON_DAILY_QUOTA_DEFAULT` | no | `1` | new lessons one learner may add per quota day (YouTube link or audio file); min `0`. The admin can set another value per learner |
| `QUOTA_TIME_ZONE` | no | `Asia/Ho_Chi_Minh` | IANA time zone name; the quota day and the worker cap day start at 00:00 in this zone |
| `WORKER_DAILY_JOB_CAP` | no | `50` | jobs all workers together may claim per quota day (every claim counts, also a retry); then `GET /api/ingest/jobs/next` answers `204` with `X-Daily-Cap-Reached: 1`. min `1`. Set but empty (`WORKER_DAILY_JOB_CAP=`) = **no cap**, for development only: claims are still counted, `PLAYLIST_DAILY_BUDGET` still applies. Not set = `50` |
| `PLAYLIST_DAILY_BUDGET` | no | `10` | playlist videos all imports together may start per quota day (spec 006 FR-026); only slots no single job needs are used; at most `WORKER_DAILY_JOB_CAP` when there is a cap (start-up fails otherwise). min `0` (`0` pauses every import) |
| `PLAYLIST_MAX_ITEMS` | no | `200` | videos read from one playlist or channel (a channel: the newest; a playlist: the first in its own order). `1`–`500` |
| `YOUTUBE_COOLDOWN_HOURS` | no | `24` | first cool-down of a device after YouTube limits it; doubled for each earlier cool-down in 7 days. `1`–`168` |
| `YOUTUBE_COOLDOWN_MAX_DAYS` | no | `7` | longest cool-down. `1`–`30` |
| `WORKER_OFFLINE_WARN_MIN` | no | `30` | Dashboard banner "Worker mất liên lạc" when no library worker called the api for this many minutes. `5`–`1440` |
| `YOUTUBE_MAX_DURATION_MIN` | no | `30` | longest YouTube video for a learner lesson (minutes); sent to the worker in the job payload; min `1` |
| `LEARNER_AUDIO_MAX_MB` | no | `50` | largest audio file a learner may upload (`POST /api/videos/audio`); bigger → `413 file_too_large`. Set nginx `client_max_body_size` to this + 1 MB (see [docs/trust-proxy.md](../../docs/trust-proxy.md)); min `1` |
| `LEARNER_UPLOAD_MAX_CONCURRENT` | no | `4` | uploads in progress at the same time, for all learners together; more → `503 upload_busy` with `Retry-After: 60`. One learner can always have only 1 (`409 upload_in_progress`). The counter is in memory, so the api must run as one process; min `1` |
| `LEARNER_AUDIO_MAX_DURATION_MIN` | no | `30` | longest uploaded audio (minutes); checked by the worker; min `1` |
| `LIBRARY_MAX_DURATION_MIN` | no | `90` | longest library lesson (admin YouTube link or folder import, minutes); min `1` |
| `LEVEL_ESTIMATE_ENABLED` | no | `true` | the worker estimates the CEFR level of new lessons with the local model (research R12) |
| `LEVEL_ESTIMATE_RUNS` | no | `1` | times the level prompt runs per lesson; the middle answer is kept; `1`–`5` |
| `LEVEL_ESTIMATE_MAX_WORDS` | no | `6000` | longer transcripts are sampled down to this many words for the level prompt; min `500` |

### Lesson editor (spec 005, data-model §9, research R12)

Thresholds and steps of the moderator/admin lesson editor; sent to the editor as `config` in
`GET /api/moderation/lessons/{videoId}` and `GET /api/admin/library/{videoId}/editor`. Seconds and the score may have decimals. An invalid value (not a number, `0` or
below where a minimum is `> 0`, a score outside `0`–`1`) stops the start-up with the variable name.

| Variable | Required | Default | Notes |
|---|---|---|---|
| `EDITOR_LONG_SENTENCE_S` | no | `15` | a sentence longer than this many seconds gets the "too long" flag; `> 0` |
| `EDITOR_LONG_SENTENCE_WORDS` | no | `25` | a sentence with more words than this gets the "too long" flag; whole number, min `1` |
| `EDITOR_SILENCE_S` | no | `2` | silence longer than this inside or at the edges of a sentence gets the "silence" flag; `> 0` |
| `EDITOR_GAP_S` | no | `3` | a gap longer than this between two sentences gets the "gap" flag; `> 0` |
| `EDITOR_NUDGE_S` | no | `0.1` | step of the ± buttons and the `[` `]` `{` `}` keys (seconds); `> 0` |
| `EDITOR_MIN_WORD_S` | no | `0.05` | shortest time given to a word the editor adds (seconds); `> 0` |
| `EDITOR_LOW_CONFIDENCE_SCORE` | no | `0.3` | a saved word with a lower ASR score is marked low-confidence; keep equal to the worker's `lowConfidenceScore`; `0`–`1` |

### Shadowing (spec 008)

Recordings stay in the learner's browser; the api stores no audio for them.

| Variable | Required | Default | Meaning |
|---|---|---|---|
| `SHADOWING_MAX_MINUTES` | no | `30` | longest shadowing recording, without pauses; min `1`. Sent to the web in `GET /me/settings` |

### Home page, study days and fire (spec 010)

A study day is 10 active minutes or a finished lesson. The rule is applied when the data is read,
so a lower value also counts earlier days; a day that once counted stays counted. These are design
choices, not proven values.

| Variable | Required | Default | Meaning |
|---|---|---|---|
| `STREAK_MIN_ACTIVE_MINUTES` | no | `10` | active minutes that make a study day; min `1` |
| `FIRE_RISE_PERCENT` | no | `10` | part of the empty fire that one study day fills; `1`–`100` |
| `FIRE_FADE_DAYS` | no | `7` | missed days in a row after which the fire is out; min `1` |
| `FIRE_FADE_POWER` | no | `2` | missed days cost `(missed / FIRE_FADE_DAYS) ^ FIRE_FADE_POWER` of the fire; min `1` |
| `DAILY_GOAL_MINUTES` | no | `15,30,45` | daily goals a learner may choose |
| `DAILY_GOAL_DEFAULT_MINUTES` | no | `30` | goal of a learner who never chose; one of the choices |

Home page visits are counted as daily totals in `home_daily_totals`, without accounts. The queries
for the product measures are in `specs/010-learner-home-page/quickstart.md`.

### Listening quiz (spec 007, research R12)

Off by default. Switch it on only after the quality review of the questions has passed
(`specs/007-listening-comprehension/quickstart.md` §3). Deploy the api before the worker: an old
api answers `422` to the new job type. An invalid value stops the start-up with the variable name.

With `QUIZ_ENABLED=false` no `create_quiz` job is queued or claimed, the worker is told not to
write quizzes, the quiz read answers `off`, every try and result route answers
`409 quiz_unavailable`, and `GET /api/videos` has no `practice` field. Stored quizzes and tries are
kept, so switching it off is the rollback. Staff can still read and fix questions.

| Variable | Required | Default | Notes |
|---|---|---|---|
| `QUIZ_ENABLED` | no | `false` | `true` \| `false`. When on, the api queues one quiz job for every ready lesson that has none. These jobs count toward `WORKER_DAILY_JOB_CAP` and share the one queue, so new lessons wait behind the backlog |
| `QUIZ_MAX_LISTENS` | no | `2` | listens of the whole lesson before submitting; `1`–`10` |
| `QUIZ_MAX_SHORT_PLAYS` | no | `3` | short replays after the last listen, for one try; `0`–`20` |
| `QUIZ_SHORT_PART_MIN_S` / `QUIZ_SHORT_PART_MAX_S` | no | `20` / `40` | length of a short part (seconds), cut between sentences; min `1`; the minimum must not be above the maximum |
| `QUIZ_LATER_SPEEDS` | no | `0.75,1` | speeds of the second listen and the short parts; different numbers `0.25`–`2`. The first listen is always 1x |
| `QUIZ_COUNT_BY_DURATION` | no | `180:4,420:6,900:8,*:10` | `seconds:count` pairs with rising seconds; the last one is `*:count`. A lesson gets the count of the first row it is shorter than; count `1`–`20` |
| `QUIZ_LEVEL_DELTA` | no | `A1:-1,A2:-1,B1:0,B2:0,C1:1,C2:1` | change of that count by lesson level; each level once, `-10`–`10` |
| `QUIZ_MIN_QUESTIONS` / `QUIZ_MAX_QUESTIONS` | no | `3` / `10` | a lesson with fewer good questions has no quiz; `1`–`20`, minimum not above maximum |
| `QUIZ_MIN_DURATION_S` | no | `45` | a shorter lesson gets no quiz; min `0` |
| `QUIZ_MAX_RECREATE` | no | `2` | times a learner may ask for a new quiz of an own lesson; min `0` |
| `QUIZ_MAX_WORDS` | no | `6000` | longer transcripts are sampled down to this many words for the model; min `500` |
| `QUIZ_GUESS_RUNS` | no | `2` | the model answers each question without the lesson this many times; a question it always gets right is dropped. `0`–`5`; `0` turns the check off (spec FR-012 is then not met) |
| `QUIZ_SWEEP_INTERVAL_MIN` | no | `10` | how often the api queues quizzes for ready lessons that have none; min `1` |

Block to add to `.env.example`. Deployment files that list variables one by one need these added
too.

```bash
# Listening quiz (spec 007). Keep false until the quality review of the questions has passed.
QUIZ_ENABLED=false
QUIZ_MAX_LISTENS=2
QUIZ_MAX_SHORT_PLAYS=3
QUIZ_SHORT_PART_MIN_S=20
QUIZ_SHORT_PART_MAX_S=40
QUIZ_LATER_SPEEDS=0.75,1
QUIZ_COUNT_BY_DURATION=180:4,420:6,900:8,*:10
QUIZ_LEVEL_DELTA=A1:-1,A2:-1,B1:0,B2:0,C1:1,C2:1
QUIZ_MIN_QUESTIONS=3
QUIZ_MAX_QUESTIONS=10
QUIZ_MIN_DURATION_S=45
QUIZ_MAX_RECREATE=2
QUIZ_MAX_WORDS=6000
QUIZ_GUESS_RUNS=2
QUIZ_SWEEP_INTERVAL_MIN=10
```

### Audio store (spec 002, research R3)

One private S3-compatible bucket (for example Supabase Storage) keeps the playback files of
audio lessons and the learners' uploaded files. All five required values must be set to turn
the store on. When any of them is missing, the api still starts: audio endpoints answer
`503 audio_store_not_configured` and YouTube lessons keep working. The credentials are never
logged.

| Variable | Required | Default | Notes |
|---|---|---|---|
| `AUDIO_STORE_ENDPOINT` | for audio | — | http or https URL of the S3 API, e.g. `https://<project-ref>.supabase.co/storage/v1/s3` |
| `AUDIO_STORE_REGION` | for audio | — | e.g. `<region>` from the storage provider |
| `AUDIO_STORE_BUCKET` | for audio | — | private bucket name, e.g. `dictation-audio` |
| `AUDIO_STORE_ACCESS_KEY_ID` | for audio | — | secret; S3 access key id from the provider |
| `AUDIO_STORE_SECRET_ACCESS_KEY` | for audio | — | secret; never logged |
| `AUDIO_STORE_FORCE_PATH_STYLE` | no | `true` | `true` \| `false`; Supabase needs `true` |
| `AUDIO_SWEEP_INTERVAL_MIN` | no | `60` | orphan sweep: every this many minutes the api deletes objects under `audio/` and `uploads/` that no lesson row (`videos.audio_key`, `videos.upload_key`, also removed library lessons) and no queued or processing job (`audio/{jobId}.m4a`) references; `0` = off. Logs counts only |
| `AUDIO_SWEEP_GRACE_H` | no | `24` | objects younger than this many hours are never deleted (uploads and imports in flight); min `1` |
| `AUDIO_SWEEP_MAX_DELETES` | no | `100` | most objects deleted in one run; the next run goes on; `1`–`1000` |
| `AUDIO_SWEEP_DRY_RUN` | no | `false` | `true` = only count and log the orphans, delete nothing (use it for the first run) |

Server-side defaults that are not environment variables (job retry limits, stuck-job reaper
interval, segmentation, device-flow expiry, waiting videos per learner, admin page size,
largest stored playback file and presigned link lifetimes for audio) live in `SERVER_DEFAULTS`
in `src/common/config/config.ts` (data-model.md §7).

Local Postgres values from the dev compose file:
`DATABASE_URL=postgresql://dictation:dictation_dev_only@localhost:5432/dictation`.

## Sign-in (Google and admin)

There is one account table (`users`) with one `role` per account: `learner`, `moderator` or
`admin`. Everyone signs in on one page, `/login`. Signing in to an admin account (Google or its
password) also starts an admin session, and the "Quản trị" button is shown.

**Google sign-in** (off until `GOOGLE_CLIENT_ID` is set):

1. In the Google Cloud console create an OAuth client of type **Web application**. No client
   secret is used.
2. Add the web app's address to **Authorized JavaScript origins** (for local work:
   `http://localhost` and `http://localhost:5173`).
3. Set `GOOGLE_CLIENT_ID` for the api. New people get an account only while `SIGNUP_ENABLED=true`.
4. If the reverse proxy sends a `Content-Security-Policy`, allow `https://accounts.google.com/gsi/`
   in `script-src`, `frame-src`, `connect-src` and `style-src`. If it sends
   `Cross-Origin-Opener-Policy`, use `same-origin-allow-popups`.

**Admin account at deployment:** set `ADMIN_EMAIL` and start the api. A new account has no
password, so the admin signs in with Google (a `@gmail.com` or Google Workspace address). If the
address already has an account, it keeps its learning data but loses its password, Google link,
sessions and paired workers (except workers marked shared or library). To sign in with a password, set one with `seed:admin`, which works for a new or an
existing account. In the production image, which has no `ts-node`, run
`node dist/admin/seed-admin.js --email <admin email>`.

Check `ADMIN_EMAIL` carefully: whoever owns that Google address becomes an admin, and changing the
variable later does not take the role away. To take it away, set `role` to `learner` in the
database; the admin session stops at once.

**Upgrading a database that has the `admins` table** (migration
`20261225090000_one_account_table`, **not reversible: back up first**): each admin becomes an
account with role `admin`. When that email already has an account, the account stays with its
learning data and gets the **admin password**; its earlier sessions end, and so do its workers
that are not marked shared or library (pair them again). Before setting
`GOOGLE_CLIENT_ID`, check that every admin is an address you own:
`SELECT email FROM users WHERE role = 'admin';`

## Commands

```bash
npm run prisma:migrate -w apps/api          # dev migrations (production: human-approved `prisma migrate deploy`)
npm run seed:user -w apps/api -- --email you@example.com   # creates an active learner, or sets a new password (hidden prompt); needs DATABASE_URL
npm run seed:admin -w apps/api -- --email admin@example.com # makes the account admin (creates it when needed), sets a new password, ends its sessions
npm run device:share -w apps/api -- --list                  # devices with masked owner email; then:
npm run device:share -w apps/api -- --id <device-uuid> [--off]  # mark (or unmark) the shared worker
npm run device:library -w apps/api -- --list                # devices with masked owner email, shared and library flags
npm run device:library -w apps/api -- --id <device-uuid> [--off]  # let (or stop) a worker serve the master library
npm run level:eval -w apps/api              # read-only check of the AI level estimate against admin-confirmed levels
npm run quiz:export -w apps/api -- --out /absolute/path/lessons.json [--id <lessonId>]... [--limit <n>]  # library lessons for the quiz review
npm run seed:fixture -w apps/api            # one ready fixture lesson (dev / tests)
npm run dev -w apps/api
npm test -w apps/api                        # unit + contract
npm run test:integration -w apps/api        # Testcontainers Postgres (Docker required)
```

`device:library` and `level:eval` need `DATABASE_URL` only (spec 004 `contracts/setup-cli.md`):

- `device:library --id` marks a device that may add lessons to the master library (folder
  import with `worker import-audio`) and claim library jobs (admin YouTube links), besides its
  own account's jobs. It prints `library on <id>` or `library off <id>` and writes one audit row
  (actor `cli`). An unknown or revoked device ends with exit code `1`.
- `level:eval` compares the latest AI level estimate of library lessons with the level the admin
  confirmed, and checks whether two estimates of the same prompt version and model agree. It
  prints counts and rates only (no titles, text or ids):

  ```text
  checked <n>, exact <x>%, within one level <y>%
  repeat agreement <z>% (<m> lessons)
  ```

`quiz:export` also needs `DATABASE_URL` only and reads only. It writes the id, level, duration and
active sentences of ready **library** lessons (oldest first) for the quiz quality review. A
learner's own lesson content is visible only to its owner, so no option exports it. The file holds
lesson text: it must be outside the repository (use an absolute path), it is never overwritten and
only the operator can read it. Delete it after the review. The command prints counts only. The
next step, `quiz_eval`, is described in `apps/worker/README.md`.

## Moderators and the lesson editor (spec 005)

Roles (`specs/005-moderator-lesson-editor/contracts/editor-api.md`):

- **Moderator**: an account with `users.role = 'moderator'`. The admin turns it on or off in
  the Users page (`PUT /api/admin/users/{id}/moderator`, audit `moderator_on` /
  `moderator_off`); only an active account can get it (`409 not_active`). The role is read from
  the database on every request, never from the token. It includes library access.
- **Admin**: an account with `users.role = 'admin'`. It has every moderator right through the
  admin dashboard (not on the learner pages), and cannot also be a moderator.

Moderators can edit **library lessons only** (ready, not removed). Learners' own lessons, their
progress, notebooks and statistics stay private (`404 not_found`).

| Routes | Who | Notes |
|---|---|---|
| `GET /api/me/role` | learner | `{ isModerator }`; `false` while `LIBRARY_ENABLED=false` |
| `GET/PUT /api/moderation/lessons/{videoId}[/info\|/timeline\|/history]` | moderator | lesson editor; `403 not_moderator` without the role, `404` while `LIBRARY_ENABLED=false` |
| `GET /api/moderation/reports[/count]`, `PUT /api/moderation/reports/{reportId}/status` | moderator | wrong-answer reports on library lessons; the reporter is shown by name, or masked email (`a***@gmail.com`) when the learner has no name |
| `/api/admin/library/{videoId}/editor/*`, `/api/admin/reports/*` | admin | same bodies; the admin also sees the reporter's name and full email, and can restore an old timeline version. Works while the library is off |

A timeline save is checked against the version the editor loaded (`409 timeline_conflict`) and
against the timeline rules (`422 invalid_timeline`). Changed or deleted sentences are retired,
never deleted, so learners' attempts stay. Clients that send an old `timelineVersion` with
attempt or progress calls get `409 lesson_updated` and reload the lesson. New sentences get
their translation and vocabulary from an `enrich_sentences` job on the worker.

Web pages: `/videos/{id}/edit` (editor) and `/moderation/reports` for moderators;
`/admin/library/{id}/edit` and `/admin/reports` for the admin. The editor thresholds are the `EDITOR_*` variables above.
