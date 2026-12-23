# Research: Worker — category on import, always-on mode, YouTube playlist and channel import

**Feature**: [spec.md](./spec.md) | **Plan**: [plan.md](./plan.md) | **Date**: 2026-12-23

Each item: Decision, Rationale, Alternatives considered, Existing code. "Verify" marks a fact to
check in the first tasks.

---

## R1 — Category list and category choice in the folder import (Story 1)

**Decision**

- New ingest call `GET /ingest/library/categories` (device token, `serves_library` devices only,
  like the audio-lesson calls) → `{ items: [{ id, name, position, lessonCount }] }` in `position`
  order. `lessonCount` counts library rows that are not removed. Read only.
- New worker command `worker categories` prints the list (number, id, name, lessons).
- `worker import-audio` takes **one** of `--category-id <uuid>` or `--category <name>`, plus
  `--create-category` (only with `--category`). argparse makes the two mutually exclusive.
- Before the first file the worker reads the list once and resolves the choice:
  - id not in the list → exit 2 "No category with this id. Run `worker categories` to see the ids."
  - name (NFC, trimmed, compared case-insensitively, like the api's `citext`) not in the list and
    no `--create-category` → exit 2 with up to 3 close names (`difflib.get_close_matches`,
    cutoff 0.6, case-folded).
  - name not in the list with `--create-category` → sent as today; the api creates it.
  - nothing given and stdin **and** stdout are a TTY → numbered list + "0. Không có chủ đề" (no
    category); the operator types a number; an empty or wrong answer asks again; Ctrl-C → 130.
  - nothing given and no TTY → exit 2 "Choose a category for this import (--category-id or
    --category)." (spec FR-006).
- The resolved category goes to the api as `categoryId` (new optional field of `AudioLessonIn`).
  `category` (name) stays for `--create-category`; the api now creates a category from a name
  only when `createCategory: true` is also sent, otherwise `404 category_not_found` → the file
  fails "rejected by the api: category not found". `categoryId` of an unknown category → the same
  404. Both together → 422.
- The dry run does the same resolution and prints `Category: "Travel" (id …)` or the error.

**Rationale**: spec FR-001 to FR-007. A raw id is safe to send but hard to type; the list plus the
picker removes typing, and the explicit create flag stops typo categories (SC-002). Resolving
in the worker before the first file gives one clear stop with nothing changed; the api check is
the safety net (data from the worker is untrusted, Principle III).

**Alternatives considered**

- Only ids (the user's first idea): error-prone, ids differ between test and live.
- Fetch categories through the admin api: the worker has only a device token, limited to
  `/ingest/*` (Principle III).
- Keep "a new name creates the category": the typo problem the spec removes (FR-004 changes
  spec 004 FR-038e).

**Existing code**: `apps/worker/src/worker/cli.py` `category_name`, `build_parser`;
`importer.py` `ImportSummary.category`, `_RunContext`, `AudioLessonIn` build (`importer.py:469`);
api `ingest/audio-ingest.service.ts` `putLesson` → `categoryId()` → `library/categories.ts`
`findOrCreateCategory`; `admin/admin-library.service.ts` `categoryExists`, `categoryNotFound`.

---

## R2 — Always-on worker: `worker serve` under launchd `KeepAlive` (Story 2)

**Decision**

- New command `worker serve`: a loop that runs until it gets `SIGTERM`/`SIGINT`.
  - Each cycle takes the existing run lock **only while it claims and runs one job**, then lets
    it go. When the lock is held by a manual `import-audio` or `run-once`, the cycle is skipped
    and "waiting for another worker run" is logged once (spec Story 2 #8).
  - It keeps every existing rule: `dailyVideoLimit` (local `state.json`), the api cap
    (`204 + X-Daily-Cap-Reached`), the random wait before a YouTube download, stage reports,
    the work folder deleted in `finally`.
  - Idle wait: `serve.pollMinS` (60) after a job or at start; doubled after each empty answer up to
    `serve.pollMaxS` (120); back to the minimum after a job. A reached limit waits `pollMaxS` and
    logs "daily limit reached" once per local day. An unreachable api waits with the same
    doubling, never ends the process (FR-011 to FR-013).
  - `401 invalid_device_token` → logs "device token rejected — run `worker register` again" once,
    then checks again only every `pollMaxS` (FR-017).
  - Stop: the signal handler sets a flag and raises `WorkerStopping` inside the job; the job's
    subprocesses (yt-dlp, ffmpeg, ffprobe) are killed, `POST fail` is sent with
    `retryable: true, code: "worker_stopped"`, and the work folder is deleted. The api treats
    `worker_stopped` like `youtube_limited` for attempts (the attempt is not counted, R6).
    Idle → exits at once (FR-015).
  - Crash loop: at start `serve` appends the start time to `starts.json` in the state folder and
    clears it after 10 minutes of clean running. More than 5 starts in 10 minutes → it sleeps
    `min(60 × 2^(n−5), 1800)` s before its first cycle and logs why (Story 2 #6).
  - `status.json` (atomic write, state folder): `pid`, `state` (`idle` | `processing` |
    `waiting_lock` | `limit_reached` | `cooldown` | `api_unreachable` | `not_registered`),
    `jobId`, `jobType`, `stage`, `doneToday`, `limitLeftToday`, `cooldownUntil`, `lastError`,
    `updatedAt`.
- New command `worker status`: "running" when `status.json.pid` is alive and the serve lock
  file (`serve.lock`, held for the whole life of `serve`) is held, else "stopped"; prints the
  rest of `status.json`. A second `serve` exits 5 when `serve.lock` is held.
- launchd template `infra/launchd/com.dictation.worker.plist` changes: `ProgramArguments` → `serve`;
  `StartInterval` removed; `KeepAlive` → `true`; `ThrottleInterval` → 60 (relaunch at most once a
  minute); `ExitTimeOut` → 120 (time to give the job back on stop). `RunAtLoad` stays. Still a
  LaunchAgent (Keychain access, FR-014).
- `run-once` stays for manual tests (spec Assumptions).

**Rationale**: launchd is already the scheduler on the Mac mini; `KeepAlive` restarts after a
crash and starts at login, which meets FR-014 with no new tool. A loop inside the worker (not a
1-minute `StartInterval`) keeps the backoff state, the log-once rules and a cheap idle poll.
Taking the run lock per job keeps the "never two runs at once" rule and still lets the operator
run a folder import without stopping the service.

**Alternatives considered**

- `StartInterval=60` with `run-once`: a process start (Python + imports) every minute, no backoff
  memory, log noise. Rejected.
- A separate supervisor (supervisord, pm2, Docker on the Mac): a new tool for one process
  (Principle V).
- Long-poll / push from the api: needs a held connection or an inbound port (Principle VI).

**Existing code**: `runner.py` `Runner.run_once`, `_run`, `hold_run_lock`, `DailyCounter`,
`_process`; `cli.py` `run_once`, `_load_run_settings`; `api_client.py` `DailyCapReached`,
`Unauthorized`; `infra/launchd/com.dictation.worker.plist`.

**Verify**: that `SIGTERM` during an `mlx` call reaches Python within `ExitTimeOut` (Python
handles signals between bytecodes; a long native call delays it). If not, the job is given back
by the api reaper (`stuckAfterH`) — no data loss, only a delay.

**Not yet verified**: needs a long `mlx` run on the Mac mini (owner, during T084). The stop
handler is written so that a late signal only delays the give-back; the reaper covers the rest.

---

## R3 — Who lists a playlist or channel: a new worker job `list_youtube_source` (Story 3)

**Decision**

- The admin creates the import in the api; the api stores it as `listing` and queues one job of
  the new type `list_youtube_source` for the library account (`ref_id` = import id). It is a
  normal single job: it is claimed before playlist videos and counts toward the daily caps.
- Payload: `{ sourceKind: "playlist" | "channel", sourceId, maxItems }`. The worker builds the
  URL itself from these validated values only — `https://www.youtube.com/playlist?list=<id>` or
  `https://www.youtube.com/<channel path>/videos` — never from free text, and passes it after
  `--` to yt-dlp.
- Worker call: `yt-dlp --flat-playlist --dump-single-json --playlist-end <maxItems>
  --sleep-requests <listSleepS> --no-warnings -- <url>` (one process, paced page requests). No
  video page is opened while listing.
- Result `POST /ingest/jobs/{id}/result`: `{ title, items: [{ youtubeId, title, durationS,
  liveStatus, availability }], truncated }`, at most `maxItems` items, fields nullable when yt-dlp
  does not give them. Items with an invalid id are dropped by the worker.
- The api checks each item (R5) and moves the import to `awaiting_confirmation`. A final listing
  failure (not found, private list) → import `list_failed` with the reason; the admin can only
  delete it.

**Channel scope**: the `/videos` tab lists normal uploads only; shorts (`/shorts`) and streams
(`/streams`) are other tabs, so they are left out by the URL (FR-022). Items with
`liveStatus` in (`is_live`, `is_upcoming`, `was_live`) are also left out as "live".

**Order and the 200 limit**: a channel's `/videos` tab is newest first, so `--playlist-end 200`
takes the newest 200. A playlist is taken in the playlist's own order (the flat list has no
reliable upload date). Recorded as a change from spec scenario 13 in the plan.

**Rationale**: the worker is the only part that may contact YouTube from the home IP and it must
pull work (Principle VI); a listing job reuses claim, retry, stage and cool-down handling. One
flat request per page is the lightest way to list.

**Alternatives considered**

- The api lists through the YouTube Data API: needs an API key and quota, and moves YouTube
  traffic to the VPS — but it is the cleanest legally; kept as a later option for the open legal
  item.
- The worker lists from a CLI command and pushes items: the spec puts the import in the admin
  area (Clarifications 2026-12-21).

**Existing code**: `pipeline/download.py` `YtDlpDownloader` (subprocess runner, stderr scrub,
`NON_RETRYABLE_MESSAGES`); `runner.py` `_build_result` dispatch; api `ingest.service.ts`
`envelope`, `result` dispatch per job type.

**Verify**: yt-dlp flat output fields for a channel `/videos` tab and a playlist (`duration`,
`live_status`, `availability`) on the installed yt-dlp version.

**Verified (2026-12-23, yt-dlp 2026.11.23, read from the installed source
`yt_dlp/extractor/youtube/_tab.py` `_extract_video`; no request sent to YouTube)**: each flat
entry is `_type: url` with `id`, `title`, `duration` (seconds, may be null), `availability`
(`public`, `unlisted`, `private`, `premium_only`, `subscriber_only`, or null) and `live_status`
(may be null). The top-level JSON has `title` for playlists and channel tabs. All are parsed as
nullable. Confirm once with a real 5-item listing on the Mac mini during T084.

---

## R4 — Scheduling playlist videos: made at claim time, single jobs first (Story 3, FR-026)

**Decision**

- Confirming an import does **not** create jobs. Items stay `waiting`.
- `JobsService.claim` (library device, `transcribe` in the requested types, no cool-down): when
  the normal query finds no queued job, the same transaction
  1. checks the playlist budget: `worker_day_counts.playlist_claimed < PLAYLIST_DAILY_BUDGET`;
  2. takes the **head import**: state `running`, else the oldest `queued` one (moved to
     `running`); a `paused` import at the head blocks the queue (Clarifications 2026-12-22);
  3. locks its first `waiting` item (`position` order, `FOR UPDATE SKIP LOCKED`), creates the
     library `videos` row (`origin = admin_playlist`, the import's category, `queued`) and a
     `transcribe` job with `playlist_item_id`, and claims that job in place;
  4. counts it in both `claimed` (api cap) and `playlist_claimed`.
  When the head import has no waiting item left, it becomes `done` once none of its items is
  `processing`, and the next queued import becomes `running`.
- Claim order of the normal query becomes `ORDER BY (j.playlist_item_id IS NOT NULL), j.created_at`,
  so a playlist job that went back to `queued` for a retry still waits behind single jobs.
- Each claim of a job with `playlist_item_id` (retries too) counts in `playlist_claimed`, because
  each one contacts YouTube.
- A video already in the library at claim time (added by hand after listing) → item `left_out`
  ("already in the library"), next item.

**Rationale**: making jobs only when nothing else is waiting gives "single jobs first" and the
one shared budget with no new queue and no scheduler (Principle V: `jobs` table as the queue).
The budget is read and counted in the same transaction that claims, like the api cap (spec 004
R7), so two devices cannot overshoot it.

**Alternatives considered**

- Create all jobs at confirm with a priority column: hundreds of queued rows; learner-visible
  queue counts and the reaper would see them; harder pause and cancel.
- A timer in the api that releases N jobs per day: a second scheduler; does not know about
  single jobs that arrive later.

**Existing code**: `jobs/jobs.service.ts` `claim` (device row lock, held-job return, cap upsert on
`worker_day_counts`), `JobStatusService.syncVideo`; `admin-library.service.ts` `addYoutube`
(library row + job in one transaction; `P2002` on `(user_id, youtube_id)`).

---

## R5 — Item checks and the "left out" reasons (FR-023, FR-032)

**Decision**: after listing, per item, in this order (first match wins):

| Reason code | Rule |
|---|---|
| `duplicate` | same `youtubeId` earlier in the list (kept once, not stored as an item) |
| `already_in_library` | a library row with this `youtube_id` exists that is not `failed`, or is `failed` with a lasting code (`too_long`, `video_unavailable`, `not_embeddable`) |
| `live` | `liveStatus` in `is_live`, `is_upcoming`, `was_live` |
| `unavailable` | `availability` in `private`, `premium_only`, `subscriber_only`, `needs_auth` |
| `too_long` | `durationS` known and > `LIBRARY_MAX_DURATION_MIN` × 60 |

A library row that is `failed` with any other code is **retried**: the item is `waiting` and,
when its turn comes, a new job is made on the same row (no second row; unique `(user_id,
youtube_id)`).

During processing, final failures map to item states: `too_long`, `video_unavailable`,
`not_embeddable`, `age_restricted`, `members_only` → `left_out` with that code; other final
failures → `failed` with the job's code and message. A `left_out` item's library row is deleted
in the same transaction (it never had content, so no learner data is touched); a `failed` row is
kept as a failed library lesson, like an admin single link.

**Worker**: `download.py` gives codes to the non-retryable messages it already knows
(`video_unavailable`, `members_only`, `age_restricted`, `not_embeddable`, `geo_blocked`); they are
added to the api's final codes.

**Rationale**: spec Story 3 #3, #4, #10 and FR-032. Lasting reasons are not retried; network-type
failures are.

**Existing code**: `pipeline/download.py` `NON_RETRYABLE_AVAILABILITY`, `NON_RETRYABLE_MESSAGES`,
`check_length`; api `ingest.service.ts` `FINAL_FAIL_CODES`, `recordFailure`.

---

## R6 — YouTube limiting and the cool-down (FR-028, FR-029)

**Decision**

- Worker detection (`pipeline/youtube_limit.py`, one place): yt-dlp stderr matching `HTTP Error
  429`, `Too Many Requests`, `Sign in to confirm you('|’)re not a bot`, `confirm you’re not a
  bot`, `This content isn't available, try again later` → `PipelineError(code="youtube_limited",
  retryable=True)`. (Today "Sign in to confirm…" is already treated as retryable; it now gets the
  code.)
- On `youtube_limited` the worker `POST fail`s with that code, writes `cooldownUntil` into
  `state.json` from the api answer (R6 below), and asks only for non-YouTube types
  (`transcribe_audio`, `estimate_level`, `enrich_sentences`) until it ends.
- Api on `fail` with `youtube_limited` (or `worker_stopped`): job back to `queued`, `attempts − 1`
  (the attempt is not counted), `stage` cleared; for `youtube_limited` it also sets the device
  cool-down: `duration = YOUTUBE_COOLDOWN_HOURS × 2^k` where `k` = cool-downs of this device that
  started in the last 7 days, capped at `YOUTUBE_COOLDOWN_MAX_DAYS`; stores `youtube_cooldown_until`
  and appends the start to `youtube_cooldown_starts` (only the last 7 days kept). `fail` answers
  `200 { cooldownUntil }` for this code (other codes keep `204`).
- Claim: while `youtube_cooldown_until > now()` the api removes `transcribe` and
  `list_youtube_source` from the requested types for that device (the api enforces it even if
  an old worker asks).
- Never: proxies, other IPs, cookies of a signed-in account, changing the user agent to get around
  a limit (FR-029). The worker has no option for any of these; review checks it.

**Rationale**: stop at the first sign and wait, doubling, is the polite pattern that makes a long
block less likely (spec policy section). The limit is per home IP, so the cool-down is per
device (one device = the Mac mini). Not counting the attempt keeps a video from failing for good
because of a cool-down.

**Alternatives considered**: worker-only cool-down (lost on reinstall; the admin banner needs
it on the api); a global cool-down for all devices (only one library device exists; per device
is more exact if a second machine on another network is ever added).

**Existing code**: `download.py` (comment: "Sign in to confirm you're not a bot" is temporary);
`devices` table (`last_seen_at`, `serves_library`); `ingest.service.ts` `fail`.

**Verify**: the exact current yt-dlp texts for 429 and the bot check on the installed version.

**Verified (2026-12-23, yt-dlp 2026.11.23 source)**: `networking/exceptions.py` builds
`HTTP Error 429: Too Many Requests`; `extractor/youtube/_video.py` passes YouTube's reason
"Sign in to confirm you’re not a bot" (curly or straight apostrophe) and adds "has been
rate-limited by YouTube" to "This content isn't available, try again later", and
"YouTube is requiring a captcha challenge" for the captcha screen. The detection table uses
these five patterns, case-insensitive.

---

## R7 — Admin API for imports and the Dashboard warnings

**Decision**: new admin controller `admin/playlist-imports` (admin session guard, like the other
admin routes; not behind `LIBRARY_ENABLED`, because the admin builds the library while it is
off — same as `POST /admin/library/youtube`):

- `POST /admin/playlist-imports` `{ url, categoryId } | { url, newCategoryName }` → `201` import
  (`listing`). URL parsing (R8). A new category is created here with its `category_add` audit row.
- `GET /admin/playlist-imports` → list, newest first, with counts, queue position, expected start
  and end dates, and `playlistDailyBudget` (read-only).
- `GET /admin/playlist-imports/{id}` (+ `?state=&page=` for items).
- `POST …/{id}/confirm` (only `awaiting_confirmation` → `queued`), `…/pause`, `…/resume`,
  `…/cancel` (waiting items → `dropped`; lessons made stay), `…/failures-seen` (sets
  `failures_seen_at = now()`; the page calls it when the admin opens an import with failures).
- `DELETE …/{id}` only for `list_failed` or `awaiting_confirmation` (nothing was added).
- `GET /admin/dashboard/warnings` → `{ items: [{ kind, … }] }` with kinds `worker_offline`
  (no `serves_library`, non-revoked device has `last_seen_at` within `WORKER_OFFLINE_WARN_MIN`, and
  none holds a `processing` job locked within `jobs.stuckAfterH`), `youtube_cooldown` (a library
  device with `youtube_cooldown_until > now()`), `import_failures` (an import with an item that
  failed after its `failures_seen_at`).
- Audit kinds: `playlist_import_create`, `playlist_import_confirm`, `playlist_import_pause`,
  `playlist_import_resume`, `playlist_import_cancel`, `playlist_import_delete`.
- Category removal (`admin-categories.service.ts`) is also refused while an import that is not
  `done`/`cancelled`/`list_failed` uses the category: `409 category_in_use_by_import`.

**Expected dates**: computed by the api from the waiting items of the imports ahead in the queue
and `PLAYLIST_DAILY_BUDGET` (days = ceil(items ahead + own items) / budget, starting today if
today's budget is not used up). Shown as an estimate.

**Rationale**: spec FR-019 to FR-021, FR-030, FR-036, FR-037. Learner and moderator accounts can
never reach `/admin/*` (separate admin accounts and session guard, Principle III), which meets
spec FR-019 and Story 3 #19 with no new check. The offline rule uses the `last_seen_at` that
`IngestDeviceGuard` already updates on every ingest call; the always-on worker calls at least
every `pollMaxS` (2 min), so 30 minutes means really down; a long job still holding a fresh
lock is not "offline".

**Existing code**: `admin/admin-library.controller.ts` (guard, `Actor`), `admin-categories.service.ts`
(remove refused when used), `audit/audit.service.ts` `auditDetail`, `devices/ingest-device.guard.ts`
(`lastSeenAt` update).

---

## R8 — Accepted links and canonical source

**Decision**: the api parses the admin's link (only `https`, hosts `youtube.com`, `www.youtube.com`,
`m.youtube.com`, `music.youtube.com` is refused):

| Input | Stored as |
|---|---|
| `…/playlist?list=<id>` | `playlist`, `<id>` (`^[A-Za-z0-9_-]{10,64}$`) |
| `…/watch?v=…&list=<id>` | the same playlist (the `v` is ignored) |
| `…/@<handle>[/videos|/featured|…]` | `channel`, `@<handle>` (`^@[A-Za-z0-9._-]{3,30}$`) |
| `…/channel/<UC…>[/…]` | `channel`, `channel/<id>` (`^UC[A-Za-z0-9_-]{22}$`) |
| `…/c/<name>`, `…/user/<name>` | `channel`, `c/<name>` / `user/<name>` |
| `youtu.be/…`, `…/watch?v=…` without `list`, `…/shorts/…`, other hosts | `422 not_a_list` |

Mix lists (`list=RD…`), "watch later" (`WL`) and "liked" (`LL`) → `422 not_a_list` (they are
personal or endless). One active import per `(source_kind, source_id)` (partial unique index) →
`409 import_already_active`.

**Rationale**: spec Story 3 #12, edge case "two imports of the same list"; the worker never gets
a free-text URL (R3).

---

## R9 — Dashboard page and banners (FR-036, FR-037)

**Decision**

- New route `/admin/dashboard` (`DashboardPage.tsx`), first item of `LINKS` ("Tổng quan", icon
  `home`); `/admin` index and the login redirect go to it instead of `/admin/users`.
- The page: `PageHeader` "Tổng quan", the warning list from `GET /admin/dashboard/warnings`
  (TanStack Query, `refetchInterval` 60 s), and an empty state "Không có cảnh báo." when the list
  is empty. Nothing else (Clarifications 2026-12-22).
- Each banner: icon + text, `role="status"`; `worker_offline` and `import_failures` use the
  error style, `youtube_cooldown` the warning style; `import_failures` links to the import page.
- A warning alert style (`alert-warning`) is added to `design-system/dictation-admin/MASTER.md`
  §5 (approved by the owner, spec Clarifications 2026-12-23). It uses the existing "Warning /
  pending" status colours of MASTER §2.3 (`#B45309` / `#FDF3E4` light, `#FBBF24` / `#3A2C10`
  dark) and the alert icon, and is styled next to the other alerts in
  `apps/web/src/admin/ui/admin-theme.css`.
- Import pages: `/admin/imports` (list + "Nhập playlist / kênh" form with the required category
  select and an explicit "Tạo chủ đề mới" option) and `/admin/imports/:id` (counts, queue position,
  dates, items table with state filter, pause/resume/cancel, confirm step).

**Rationale**: owner's answer (banners on a new Dashboard page); MASTER Alert rules; existing
admin page patterns (`LibraryPage`, `CategoriesPage`).

**Existing code**: `apps/web/src/admin/AdminLayout.tsx` `LINKS`; `app/routes.tsx` admin index
`Navigate`; `AdminLoginPage.tsx` redirect; `admin/ui/PageHeader.tsx`, `Icon.tsx`, `StatusBadge.tsx`;
`adminClient.ts`.

---

## R10 — Configuration (Principle VII)

**Decision**

| Where | Name | Default | Notes |
|---|---|---|---|
| api env | `PLAYLIST_DAILY_BUDGET` | `10` | 0 … `WORKER_DAILY_JOB_CAP`; read-only in the UI (Clarifications) |
| api env | `PLAYLIST_MAX_ITEMS` | `200` | 1 … 500 |
| api env | `YOUTUBE_COOLDOWN_HOURS` | `24` | 1 … 168 |
| api env | `YOUTUBE_COOLDOWN_MAX_DAYS` | `7` | 1 … 30 |
| api env | `WORKER_OFFLINE_WARN_MIN` | `30` | 5 … 1440 |
| worker `config.json` | `serve.pollMinS` / `serve.pollMaxS` | `60` / `120` | 10 … 3600; `pollMaxS` ≤ 120 keeps SC-003 (95% of jobs start within 2 min) at all hours |
| worker `config.json` | `listSleepRequestsS` | `2` | 0.5 … 30; yt-dlp `--sleep-requests` while listing |

Recommended operator values for the first weeks (spec policy): `WORKER_DAILY_JOB_CAP` and the
worker's `dailyVideoLimit` at 20, `PLAYLIST_DAILY_BUDGET` at 10; raise slowly.

---

## R11 — Tests (Principle IV and the existing suites)

- **Worker (pytest, fakes)**: category resolution (id, name, close names, create flag, TTY picker,
  no-TTY refusal, dry run); `serve` loop with a fake clock (backoff, limit log-once, lock skip,
  `401` handling, stop during a job gives it back, crash-loop delay); `status` output;
  `list_youtube_source` (URL built from payload only, flat JSON parsing, invalid ids dropped,
  `truncated`); `youtube_limited` detection table; new failure codes.
- **Api (Jest + Testcontainers)**: categories ingest call (library device only, counts);
  `putLesson` with `categoryId` / name without create → 404; URL parser table; create →
  listing job; listing result → reasons; confirm/pause/resume/cancel transitions; claim-time
  materialisation (single first, budget, head import blocks while paused, retry ordering,
  cool-down filter, two parallel claims never overshoot the budget); fail `youtube_limited` /
  `worker_stopped` (attempt not counted, doubling, cap); left-out row deleted; re-import retries
  only retryable failures; warnings (offline rule with a fresh lock, cool-down, failures seen);
  category removal refused while used by an import; audit rows.
- **Web (Vitest)**: Dashboard page (empty state, three banners, link), imports list/form (category
  required, create option), detail actions; admin index redirect.
- **E2E (Playwright)**: admin creates an import with a fake worker answer → confirm → progress.

---

## R12 — Legal item and constitution

**Decision**: no principle forbids the feature; it stays inside "library private-group only"
(constitution workflow). The content-rights / YouTube-terms question is **deferred by the owner**
(spec Clarifications 2026-12-21) and recorded as an open risk in the plan. The plan adds no
switch of its own: the import pages exist for the admin whether or not the library is on, like
the single-link add.

**Rationale**: the owner decided to look into it later; the constitution already blocks opening
the library to everyone before legal advice.
