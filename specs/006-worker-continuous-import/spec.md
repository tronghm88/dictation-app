# Feature Specification: Worker — category on import, always-on mode, YouTube playlist and channel import

**Feature Branch**: `006-worker-continuous-import`
**Created**: 2026-12-20
**Status**: Draft (clarified 2026-12-21)
**Input**: User description: "tôi muốn update lại worker để thực hiện các chức năng mới sau:
1. Khi import audio file sẽ nhận thêm tham số id của topic (category) để phân loại luôn các file
audio đó sẽ đi về đâu. Nếu id của topic không được chỉ định hãy gọi api hoặc làm cách nào đó để có
danh sách category và id trước để người import có thể điền. Hoặc suggest cho tôi 1 solution khác tốt
hơn. 2. Tôi muốn tìm 1 solution để worker luôn chạy ngầm để xử lý job liên tục. 3. Tôi muốn worker
cho phép nhập 1 link youtube playlist hoặc channel để crawl youtube videos về import dần dần. Hãy
đánh giá vấn đề policy để tránh bị youtube block ip."

## Context

This is a delta on the worker described in specs 001, 002 and 004. What exists today:

- The folder import (`import-audio`) already takes an optional category **name** (spec 004
  FR-038e). A new name creates the category. There is no way to see the category list from the
  worker, and a typo creates an unwanted category.
- The worker runs one batch of jobs (`run-once`) and stops. The machine scheduler starts it once
  an hour, so a new job can wait up to one hour before it starts.
- The admin adds YouTube lessons to the library one link at a time (spec 004 FR-006). Every
  YouTube job already follows the pacing rules: one job at a time, a random wait before each
  download, a daily limit per machine and a daily cap for all workers (spec 001 FR-016, spec 004
  R7). The lower limit applies.

The three parts below are independent and can ship one by one.

## Clarifications

### Session 2026-12-21

- Q: What happens when no category is given in a run with nobody at the keyboard? → A: Imports
  run in the background on a schedule, but they are started from the admin UI, so the category
  MUST be chosen when the import is started. An import with no category and nobody at the
  keyboard is refused before the first file.
- Q: How are the daily slots shared between a playlist import and single jobs? → A: Single jobs
  from learners and the admin always go first; a playlist import uses only the slots left that
  day, up to the playlist daily budget.
- Q: Which YouTube content may be imported into the shared library? → A: Deferred. The project is
  private for now; the owner will study the legal side and update this spec later. The legal
  risk is recorded as an open item (see "YouTube policy and IP-block risk").
- Extra information from the owner: the playlist and channel import is for the **admin only**, to
  build the library. Learners keep adding single files and single links as today.

### Session 2026-12-22

- Q: Does the audio folder import move to the admin UI? → A: No. It stays a command on the worker
  machine: at a keyboard the operator picks the category from the list; with nobody at the
  keyboard a category must be given or the import is refused. Uploading many audio files from the
  admin area is out of scope (a possible later feature).
- Q: How do several playlist imports running at the same time share the daily slots? → A: One
  playlist daily budget for the whole system (default 10 videos per local day; see the next
  answer for where it is set). Imports wait in a queue: the oldest confirmed import runs first; the next one
  starts only when it is done or cancelled.
- Q: How does the admin learn about problems (worker offline, cool-down, import errors)? → A:
  Warning banners on a new **Dashboard** page of the admin area. The admin area has no dashboard
  page yet: add an empty placeholder Dashboard page (no other content for now) that shows the
  banners. Finished imports show in the import list. No email or chat messages.
  (Terminology: "admin area" is the whole admin UI, formerly referred to as "admin dashboard" in
  this spec; "Dashboard page" is the new page.)
- Q: Where is the playlist daily budget set? → A: An api environment variable, like
  `WORKER_DAILY_JOB_CAP`, changed by the operator on the server. The import pages only show the
  current value; the admin cannot edit it in the UI.

### Session 2026-12-23

- Q: Which videos are taken when a list has more than the maximum? → A: A channel: the newest
  videos up to the maximum. A playlist: the first videos in the playlist's own order up to the
  maximum (finding upload dates would cost one more YouTube request per video).
- Q: What happens when the admin removes a category that an unfinished import uses? → A: The
  removal is refused with a message that names the import and links to it; the admin cancels the
  import or waits until it is done.
- Q: What happens to a running import when the device token is revoked? → A: The import keeps
  its state and no video starts; the Dashboard page shows the general "worker offline" banner
  (the api cannot tell a revoked token from a machine that is off). After the worker is
  registered again, the import goes on by itself. There is no "paused by the system" state.
- Q: Which style does the cool-down banner use? → A: A new warning style (amber, with a warning
  icon and text), added to the admin design system with the owner's approval. The worker-offline
  and failed-videos banners use the error style.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Choose the library category safely when importing audio (Priority: P1)

The operator imports a folder of audio files and wants every new lesson to land in the right
library category at once. They can see the list of categories from the worker, pick one by its
number or name, and the import never creates a category by accident.

**Recommended approach (answer to "id or something better")**: a raw category id is hard to type
and easy to get wrong. The worker shows the category list with a short number, the name and the
lesson count. The operator can give the category by its id **or** by its exact name. When no
category is given and the operator is at a keyboard, the worker shows the list and asks. Creating
a new category from the import needs an explicit choice.

**Why this priority**: it is the smallest change, it builds on the existing category option, and
it saves the admin from sorting every imported lesson by hand on the library page.

**Independent Test**: with categories "Business" and "Travel" in the library, list them from the
worker, then import a folder of two new files into "Travel" by its id; both lessons are in
"Travel" and no category was created.

**Acceptance Scenarios**:

1. **Given** the library has categories "Business" (12 lessons) and "Travel" (0 lessons), **When**
   the operator asks the worker for the category list, **Then** it shows each category's id,
   name and lesson count, in the admin's order, and changes nothing.
2. **Given** the category "Travel" exists, **When** the operator imports a folder with the id of
   "Travel", **Then** every newly imported lesson is in "Travel".
3. **Given** the category "Travel" exists, **When** the operator gives the name "  travel " instead
   of the id, **Then** the lessons go into "Travel" (case and spaces at both ends are ignored, as
   in spec 004 FR-038e).
4. **Given** no category has the id the operator typed, **When** the import starts, **Then** it
   stops before the first file with "No category with this id. Run the category list to see the
   ids." and nothing is changed.
5. **Given** no category is named "Bussiness", **When** the operator gives that name without the
   explicit "create a new category" choice, **Then** the import stops before the first file, shows
   the closest existing names, and nothing is changed.
6. **Given** no category is named "Podcasts", **When** the operator gives that name **with** the
   explicit "create a new category" choice and two files are imported, **Then** "Podcasts" exists
   once, last in the list, and both lessons have it.
7. **Given** no category is given and the operator runs the import at a keyboard, **When** the
   import starts, **Then** the worker shows the numbered category list plus "No category" and
   waits for a choice before the first file.
8. **Given** no category is given and the import runs without a keyboard (scheduled or as part of
   the always-on worker), **When** it starts, **Then** it is refused before the first file with
   "Choose a category for this import." and nothing is changed.
9. **Given** a file of the folder is already a library lesson, **When** the import runs with a
   category, **Then** that lesson keeps its current category (unchanged from spec 004).
10. **Given** a dry run, **When** the operator gives a category, **Then** the dry run shows the
    category that would be used, or the same error as a real run, and changes nothing.

---

### User Story 2 - Worker always runs in the background (Priority: P1)

The operator wants the worker on the home machine to wait for jobs all the time and start a new
job soon after it arrives, without anyone starting it by hand, and to come back by itself after a
crash, a restart or a power cut.

**Why this priority**: today a job can wait up to one hour. The playlist import (Story 3) also
needs a worker that keeps going for days. It changes how the worker is started, not what a job
does.

**Independent Test**: install the always-on worker, add one YouTube link from the admin area,
and see the job start within the check interval; stop the worker process by force and see it
come back by itself; restart the machine and see it come back after sign-in.

**Acceptance Scenarios**:

1. **Given** the always-on worker is installed and idle, **When** a new job is added, **Then** the
   worker claims it within 2 minutes (plus the existing random wait for YouTube jobs).
2. **Given** the queue is empty, **When** the worker checks for jobs, **Then** it waits longer
   between checks, up to a maximum interval, and goes back to the short interval after it gets a
   job.
3. **Given** the machine's daily limit or the api's daily cap is reached, **When** the worker
   checks, **Then** it stops claiming jobs until the next local day and says so once in the log,
   not on every check.
4. **Given** the api cannot be reached, **When** the worker checks, **Then** it waits longer and
   longer between tries, up to a maximum, and never stops for good because of it.
5. **Given** a job is running, **When** the operator asks the worker to stop, **Then** it finishes
   or cleanly gives up the current job (work folder deleted, the job left for a retry by the
   existing rules) and stops within 1 minute of the job's end or give-up.
6. **Given** the worker process ends by a crash, **When** that happens, **Then** it is started
   again within 1 minute, and a crash loop (more than 5 crashes in 10 minutes) slows the restarts
   down instead of restarting at full speed.
7. **Given** the machine restarts, **When** the operator's session starts again, **Then** the
   worker starts by itself.
8. **Given** the always-on worker is running, **When** the operator runs a folder import or a
   one-time run by hand, **Then** the two never process jobs at the same time (the existing run
   lock), and the operator sees "another worker run is active" or the manual task waits.
9. **Given** the always-on worker is running, **When** the operator asks for its status, **Then**
   they see: running or stopped, the current job (id and stage) or idle, jobs done today, and
   the limit left today.
10. **Given** the worker loses its registration (device token rejected), **When** it checks,
    **Then** it stops claiming, logs one clear message telling the operator to register again,
    and does not retry in a fast loop.

---

### User Story 3 - Admin imports a YouTube playlist or channel into the library, slowly (Priority: P2)

The admin pastes one YouTube playlist link or channel link in the admin area and must pick a
library category. The worker lists the videos, leaves out the ones that are already in the
library or that break the rules, and adds the rest to the library little by little, inside the
daily limits, until the list is done. The admin can see the progress, pause it and cancel it in
the admin area. Learners cannot start a playlist or channel import; they keep adding single
files and single links.

**Why this priority**: it gives the most value for filling the library, but it has the highest
risk (YouTube blocking the home IP address, content rights), so it comes after the two safer
parts.

**Independent Test**: as the admin, start an import of a playlist with 5 short videos into
"Travel" with the playlist daily budget set to 2; on day 1 two lessons are ready in "Travel", on day 3 all five are, and the
progress view shows 5 of 5 done.

**Acceptance Scenarios**:

1. **Given** a valid public playlist link with 40 videos and a category, **When** the admin
   starts the import, **Then** the worker reads the list once and the admin area shows how
   many videos it found, how many will be added, how many are left out and why, and the expected
   number of days at the playlist daily budget (counting the imports queued before it); nothing
   is added until the admin confirms.
1a. **Given** the import form in the admin area, **When** the admin has not picked a
   category, **Then** the import cannot be started ("Choose a category"). The category is picked
   from the existing list; the admin may also create a new category from the form with an
   explicit choice.
1b. **Given** a learner (or a moderator), **When** they try to start a playlist or channel import,
   **Then** they have no such option, and a direct request is refused as not allowed.
2. **Given** a channel link, **When** the admin starts the import, **Then** the worker reads the
   channel's uploaded videos (not its live streams, upcoming streams or short clips) and continues
   as for a playlist.
3. **Given** a video of the list is already a library lesson (same video), **When** the list is
   read, **Then** it is left out as "already in the library" and its category is not changed.
4. **Given** a video is longer than the library maximum length, private, removed, members-only,
   age-restricted or a live stream, **When** the list is read or the video is processed, **Then**
   it is left out with that reason and the import goes on.
5. **Given** an import with 40 videos to add and a playlist daily budget of 10, **When** the days
   pass, **Then** at most 10 of its videos are processed per local day, never two at the same time, each
   with the existing random wait, and never above the machine's daily limit or the api's daily
   cap (playlist videos share those limits with all other jobs).
6. **Given** learners and the admin also add single files and links, **When** an import is
   running, **Then** those single jobs always go first; the import only uses the daily slots that
   are left, up to the playlist daily budget. Example: daily cap 20, playlist budget 10, 15 single
   jobs that day → the import gets 5 videos that day.
6a. **Given** import P1 is running and the admin confirms import P2, **When** the days pass,
   **Then** P2 shows "queued (position 1)" and no video of P2 starts until P1 is done or
   cancelled; then P2 starts on the same day with the slots left. Pausing P1 does **not** let P2
   start (the queue keeps its order; the admin cancels P1 or moves on by finishing it).
6b. **Given** the operator changes the playlist daily budget on the server from 10 to 5 and
   restarts the api, **When** the next video is due, **Then** the new budget applies from that
   moment (videos already processed today count),
   and the expected end dates of all queued imports are updated.
7. **Given** an import is running, **When** the admin opens it in the admin area, **Then** they see:
   source link, category, found, added, ready, failed (with reasons), left out, waiting, and the
   expected end date.
8. **Given** an import is running, **When** the admin pauses it, **Then** no new video of it
   starts (a video already running finishes), and resuming continues from where it stopped.
9. **Given** an import is running, **When** the admin cancels it, **Then** no new video of it
   starts, lessons already made stay in the library, and the waiting videos are dropped.
10. **Given** the same playlist was imported a month ago, **When** the admin starts it again,
    **Then** only videos that are new since then (or that failed before for a reason that may
    pass now) are added.
11. **Given** YouTube shows signs of limiting this machine (for example "too many requests" or a
    request to sign in to prove it is not a robot), **When** the worker sees that answer, **Then**
    it stops **all** YouTube work of this machine (single links too) for a cool-down period, logs
    one clear message, shows a cool-down banner on the Dashboard page (FR-037), does not count the video as failed, and doubles the cool-down if it happens
    again after it resumes. It never tries to get around the limit.
12. **Given** a link that is neither a playlist nor a channel (for example a single video link or
    a link to another site), **When** the admin starts an import, **Then** it is refused with a
    clear message and nothing is added.
13. **Given** a list with more than the maximum number of videos per import, **When** it is read,
    **Then** the admin is told and only the maximum number is taken: for a channel the newest
    videos, for a playlist the first videos in the playlist's own order.
14. **Given** the worker restarts in the middle of an import, **When** it comes back, **Then** the
    import goes on from where it stopped; no video is added twice.
15. **Given** the admin signs in to the admin area, **When** it opens, **Then** the Dashboard page
    is shown first and is the first item of the admin navigation; with no problem it shows only
    its title and an empty state (no other content in this version).
16. **Given** no library worker has contacted the api for more than 30 minutes, **When** the admin
    opens the Dashboard page, **Then** a warning banner says "Worker chưa liên lạc từ <time>" with
    the last contact time. The banner goes away by itself once a worker contacts the api again.
17. **Given** a YouTube cool-down is active, **When** the admin opens the Dashboard page, **Then** a
    warning banner shows that YouTube work is paused and until when.
18. **Given** an import has at least one failed video, **When** the admin opens the Dashboard
    page, **Then** a banner names the import and the number of failed videos and links to that
    import. The banner stays until the admin opens the import.
19. **Given** a moderator, **When** they use the admin area, **Then** they do not see the
    Dashboard page or its banners and keep their current first page.

---

### Edge Cases

- A category is renamed or removed by the admin while an import (audio or playlist) is waiting:
  a rename keeps the lessons in it (the category is held by id); a removal is refused by the
  existing rule while lessons use it, and also while a playlist import that is not finished
  (listing, waiting for confirmation, queued, running or paused) uses it; the message names the
  import and links to it. A folder import checks the category before its first file, so a removal
  during the run makes the remaining files fail with "category not found".
- The operator uses an id from another environment (test versus live): the import stops before the
  first file (Story 1 scenario 4).
- Two imports of the same playlist at once: the second is refused with "an import of this list is
  already running".
- A playlist that holds the same video twice: the video is added once.
- A video that is removed from YouTube between listing and processing: it fails as "video not
  available" and the import goes on.
- The machine is asleep or off for several days: the import does not catch up by processing more
  than the playlist daily budget on the next day.
- The playlist daily budget is set to 0: no playlist video starts until it is raised; single jobs
  are not affected.
- Listing a very large channel takes many requests: the listing itself is paced and counts as
  YouTube activity for the cool-down rule.
- The device token is revoked while a playlist import is running: the import keeps its state and
  no video starts; after 30 minutes the Dashboard page shows the "worker offline" banner (FR-037
  a). When the worker is registered again, the import goes on by itself.

## Requirements *(mandatory)*

### Functional Requirements

**Category on import (Story 1)**

- **FR-001**: The worker MUST be able to show the library categories with their id, name and
  lesson count, in the admin's order, to a registered library device. It MUST NOT change anything.
- **FR-002**: The folder import MUST accept a category by its id or by its name (one of the two).
  The name rules of spec 004 FR-038e still apply.
- **FR-003**: An unknown id MUST stop the import before the first file, with nothing changed.
- **FR-004**: An unknown name MUST stop the import before the first file and show up to 3 close
  existing names, unless the operator made the explicit "create a new category" choice; then the
  category is created with the first lesson that is stored (as in spec 004 FR-038e).
  *(changes spec 004 FR-038e: a new name no longer creates a category without that choice)*
- **FR-005**: When no category is given and the import runs at a keyboard, the worker MUST show
  the numbered category list with "No category" and wait for a choice before the first file.
- **FR-006**: When no category is given and nobody is at the keyboard, the import MUST be refused
  before the first file with nothing changed. Imports started from the admin UI MUST always carry
  a category (FR-020).
- **FR-007**: The dry run MUST check the category in the same way and show the result.

**Always-on worker (Story 2)**

- **FR-010**: The worker MUST offer a long-running mode that keeps checking for jobs and runs them
  one at a time, following every existing rule of a single run (daily limit, api daily cap,
  random wait, run lock, stage reports, clean-up).
- **FR-011**: When idle, it MUST check for jobs at a short interval (default 60 seconds) and
  increase the interval when the queue stays empty, up to a maximum (default 10 minutes).
- **FR-012**: When a daily limit is reached, it MUST stop claiming until the next local day,
  without checking the api more than once per maximum interval.
- **FR-013**: When the api cannot be reached, it MUST retry with growing waits up to the maximum
  interval and MUST never end because of it.
- **FR-014**: The machine MUST start the worker after sign-in and start it again after a crash,
  with slower restarts during a crash loop. It MUST run in the operator's session so the stored
  device token stays readable.
- **FR-015**: A stop request MUST let the current job finish or give up cleanly; it MUST NOT leave
  a work folder or a claimed job without a result or failure report beyond the existing retry
  rules.
- **FR-016**: The operator MUST be able to see the status: running or stopped, current job and
  stage or idle, jobs done today, limit left today, and the state of each playlist import.
- **FR-017**: A rejected device token MUST stop job claiming with one clear log message; the
  worker MUST NOT retry it faster than the maximum interval.
- **FR-018**: The hourly one-time schedule MUST be replaced by the always-on mode; running two
  schedules at once MUST be prevented by the run lock.

**Playlist and channel import (Story 3)**

- **FR-019**: Only the admin MUST be able to start, confirm, pause, resume and cancel a playlist or
  channel import. Learners and moderators MUST NOT have this option, and a direct request from
  them MUST be refused. Learners keep the single-file upload and single-link features unchanged.
- **FR-020**: The admin MUST be able to start an import from the admin area with one public
  YouTube playlist link or one channel link. Choosing a library category from the existing list
  MUST be required to start; creating a new category from the form MUST need an explicit choice.
  A category used by an import that is not finished MUST NOT be removable. Removing a category
  MUST keep the finished imports that used it, shown without a category, so their history stays.
- **FR-021**: Before anything is added, the admin area MUST show the number of videos found,
  to add, and left out (with reasons), and the expected number of days, and the admin MUST
  confirm.
- **FR-022**: For a channel, only normal uploaded videos MUST be taken: no live or upcoming
  streams, no short clips.
- **FR-023**: Videos that are already library lessons, longer than the library maximum length,
  private, removed, members-only, age-restricted or live MUST be left out with their reason.
- **FR-024**: One import MUST take at most a maximum number of videos (default 200): for a
  channel the newest first, for a playlist the first ones in the playlist's own order.
- **FR-025**: Videos of an import MUST be prepared as normal library YouTube lessons (spec 004
  FR-006): same pipeline, same rules, no learner quota, in the chosen category.
- **FR-026**: There MUST be one playlist daily budget for the whole system (default 10 videos per
  local day; an api server setting changed by the operator, like `WORKER_DAILY_JOB_CAP`, from 0 to
  the api daily cap, with no upper bound when the api has no daily cap (changed 2026-12-25,
  #20261225-121500; was: "from 0 to the api daily cap"); the import pages show the current value read-only, and the admin cannot edit
  it in the UI). Playlist videos MUST
  also count toward the machine's daily limit and the api's daily cap. Single jobs (learner files
  and links, admin single links, re-estimates, moderator enrichments) MUST always be claimed
  before playlist videos; playlist videos MUST use only the daily slots left, up to the playlist
  daily budget.
- **FR-026a**: Confirmed imports MUST run one at a time, oldest confirmation first. A queued import
  MUST show its position and its expected start and end dates. A paused import keeps its place
  and blocks the queue; cancelling or finishing it starts the next one.
- **FR-027**: All YouTube contact of the machine, including reading a list, MUST be one at a time,
  with a random wait before each video download (existing rule) and a paced listing.
- **FR-028**: When YouTube answers with a sign of limiting (too many requests, sign-in or robot
  check, repeated refusals), the worker MUST stop all YouTube work of the machine for a cool-down
  (default 24 hours), double it each time it happens again within 7 days (maximum 7 days), log
  one clear message and show it in the worker status and as a banner on the Dashboard page (FR-037). The video MUST
  go back to waiting, not failed.
- **FR-029**: The worker MUST NOT use proxies, other IP addresses, rotating identities, browser
  cookies of a signed-in account or any other way to get around a YouTube limit.
- **FR-030**: The admin MUST be able to see the list of imports and the progress of each in the
  admin area, and pause, resume and cancel it. Cancel MUST keep the lessons already made.
- **FR-031**: An import MUST survive worker and machine restarts and MUST never add the same video
  twice.
- **FR-032**: Starting the same list again MUST add only new videos and videos that failed for a
  reason that may pass now (for example a network error), not videos left out for a lasting
  reason (too long, private).
- **FR-033**: Only one active import per list MUST be allowed at a time.
- **FR-034**: Content scope of an import: no restriction in this version beyond FR-023, because
  the project is private. The legal question is an open item owned by the project owner
  (deferred, see "YouTube policy and IP-block risk"); it MUST be decided before the library is
  opened to people outside the private group.
- **FR-036**: The admin area MUST have a Dashboard page, first in the admin navigation and shown
  first after the admin signs in or opens the admin area. In this version it MUST hold only the
  warning banners and an empty state; it is visible to the admin only.
- **FR-037**: The Dashboard page MUST show a warning banner for each active problem: (a) no library
  worker has contacted the api for more than 30 minutes (with the last contact time); (b) a
  YouTube cool-down is active (with its end time); (c) an import has failed videos (with a link to
  the import). The cool-down banner MUST use the warning style (amber); the other two the error
  style; each with an icon and text. A banner MUST go away by itself when its problem is
  gone, and the failed-videos banner MUST go away once the admin has opened that import.
- **FR-038**: The worker MUST NOT send email or chat messages for these problems in this version.
- **FR-039**: The admin area MUST have a read-only page "Hàng đợi xử lý", right after "Tổng quan"
  in the navigation, that shows the jobs being processed now (type, stage, worker device, start
  time, attempt), then the queued jobs in the order the worker will receive them (single jobs
  before playlist videos, then oldest first; at most 100, with the total), and today's claimed
  jobs against `WORKER_DAILY_JOB_CAP` ("Hôm nay: N job (không giới hạn)" when there is no cap;
  changed 2026-12-25, #20261225-121500). It refreshes every 30 seconds. A learner's job shows only
  "Bài của người dùng" with its type, state and times: no lesson title, error text or account.
  (added 2026-12-25, #20261225-073446, specs/fast/20261225-073446-admin-job-queue-page)
- **FR-035**: Logs MUST contain the import id, counts, video ids and reasons; never the device
  token or transcript text (existing rule).

### Key Entities

- **Category**: an existing library category (spec 004) — id, name, order, lesson count. Now also
  seen by the worker.
- **Playlist import**: one request from the admin to import a YouTube list — source link, kind
  (playlist or channel), category (required), state (reading, waiting for confirmation, queued,
  running, paused, cooling down, done, cancelled), queue position, created by, dates, counts.
- **Playlist daily budget**: one system setting — the most playlist videos processed per local
  day across all imports.
- **Import item**: one video of an import — video id, title, length, order, state (waiting,
  processing, ready, failed, left out), reason, the library lesson it made.
- **YouTube cool-down**: a machine-wide pause of all YouTube work — start, end, reason, how many
  times in the last 7 days.
- **Admin warning**: a problem shown as a banner on the Dashboard page — kind (worker offline,
  cool-down, import problem), since when, link target, cleared when.
- **Worker status**: what the always-on worker is doing now — running or stopped, current job and
  stage, jobs done today, limit left today, last error.

## YouTube policy and IP-block risk — evaluation

This section answers part 3 of the request. It states facts, risks and recommendations.

> **Open item (deferred, 2026-12-21)**: the content-rights and YouTube-terms question is not
> decided. The project is private; the owner will study it and update this spec later. It MUST
> be decided before the library is opened outside the private group.

**Facts**

- YouTube's Terms of Service do not allow downloading content or accessing the service by
  automated means (robots, scrapers) except where YouTube allows it. The existing single-link
  feature already depends on downloading; a playlist or channel import makes the volume and the
  automation larger and more visible. This is a terms and legal question, not only a technical
  one.
- Video content belongs to its creators. Putting it in a library that a group of learners uses is
  a copyright question, even when the group is private and nothing is published.
- YouTube limits by IP address and by behaviour: many requests in a short time, many downloads in
  a row at full speed, and machine-like patterns lead to "too many requests" answers, a sign-in or
  robot check, and then a block that can last hours to weeks. A home IP address is shared by every
  device in the house, so a block also hits normal YouTube use at home.

**Risks**

| Risk | Likelihood | Impact |
|---|---|---|
| Home IP address limited or blocked by YouTube | Medium at 10–50 videos per day, high above that or with fast listing | YouTube stops working for the worker and for the household for hours to weeks |
| Breach of YouTube terms | Certain for automated download | Account or access loss; legal exposure grows with volume |
| Copyright claim from a creator | Low for a private group, higher with whole channels | Lessons must be removed |
| The download tool stops working after a YouTube change | High over months | Imports stall until the tool is updated (existing weekly update rule) |

**Recommendations (built into the requirements above)**

1. Keep volume low and human-like: one video at a time, random waits, one small playlist daily
   budget for all imports (default 10) under the existing daily limits; start with a lower machine limit (for
   example 10–20 per day) and raise it slowly only if no limiting is seen for some weeks.
2. Read a list once, paced, and keep the result; do not read the same list again and again.
3. Stop at the first sign of limiting and wait (FR-028). Never try to get around a limit (FR-029):
   no proxies, no IP rotation, no signed-in cookies. Getting around a block is itself a breach of
   the terms and makes a longer block more likely.
4. Prefer content the owner has the right to use (own channels, creators who gave permission,
   Creative Commons licences) — see the open item above.
5. Keep the download tool updated weekly (existing rule) and watch the cool-down count in the
   status as the early warning.
6. Consider asking creators for their audio files and using the folder import instead; it has no
   YouTube risk.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: The operator can find the right category and start an audio import into it in under
  1 minute, without opening the admin website.
- **SC-002**: No category is created by a typing mistake during import (0 accidental categories
  after the change).
- **SC-003**: With the always-on worker, 95% of new jobs start within 2 minutes of being added
  (not counting the deliberate random wait), compared with up to 60 minutes today.
- **SC-004**: The worker comes back by itself after a crash within 1 minute and after a machine
  restart without the operator doing anything, in 100% of tests.
- **SC-005**: A playlist of 50 videos is fully imported, with no video added twice and none
  above the daily limits, in about 50 ÷ playlist daily budget days (when no import is queued
  before it and single jobs leave room), without the admin touching it after the start.
- **SC-006**: In the first month of playlist imports at the default budget, the home IP address
  gets no YouTube block longer than one cool-down period; every limiting sign leads to a full
  YouTube stop within one minute.
- **SC-008**: When the worker stops contacting the api, the admin sees a warning on the Dashboard
  page within 35 minutes, without opening any other page.
- **SC-007**: The admin can see an import's progress and pause or cancel it in under 30
  seconds from the admin area.

## Assumptions

- The audio folder import stays a command on the worker machine (the files are on that machine);
  Story 1 applies to it. Uploading audio files from the admin area is out of scope. The playlist and channel import is started and watched by the admin in
  the admin area; the worker does the listing and the processing in the background.
- The always-on worker status (Story 2) is seen on the worker machine; the admin area shows
  only import progress (import pages) and the Dashboard page warning banners (worker offline,
  cool-down, import problems). Moderators keep their current first page; today the admin area
  opens on the users page, and the Dashboard page replaces that for the admin.
- The worker machine stays the home Mac mini with one public IP address; no second machine or
  network is added.
- Only a registered library device (spec 004, `device:library`) may list categories, run folder
  imports and process playlist imports.
- The api stays the only place that writes data; the worker never writes to the database and needs
  no open inbound port (constitution). Imports and their items are kept where the api can track
  them, so progress and "no duplicate" survive a worker reinstall.
- Defaults (60-second check, 10-minute maximum, playlist daily budget 10 videos, 200 videos per
  import, 24-hour cool-down) are starting values and are settings the operator can
  change.
- Public playlists and channels only; private or unlisted lists that need sign-in are out of
  scope.
- The existing rules for length, language, level estimate, stage reports and clean-up apply to
  every playlist video unchanged.
- The always-on mode replaces the hourly start; the one-time run stays for manual tests.
