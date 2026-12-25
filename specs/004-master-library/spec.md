# Feature Specification: Master Library and Per-User Limits

**Feature Branch**: `004-master-library`  
**Created**: 2026-12-13  
**Status**: Draft  
**Input**: User description: "Master library and per-user limits (spec 004). A shared master
library of lessons (YouTube and audio) that a private group of learners can use, next to each
learner's own private lessons. The admin adds and removes library lessons, including by the
audio folder import command from spec 002 (no quota for admin import). Learners can suggest
one of their own lessons to the library; the admin approves or rejects the suggestion. Library
content is stored once; each learner's progress, notebook and stats on a library lesson stay
private. Access: the admin turns on library access per learner; off by default. Legal: private
test for a small group only; legal advice is required before the library is opened to
everyone. Limits, all set in configuration: worker cap of 50 jobs per day; YouTube maximum
30 minutes; audio maximum 50 MB and 30 minutes; per-user daily quota of new lessons, default 1,
that the admin can change per learner; a day starts at midnight Vietnam time (UTC+7). The
learner sees their queue position and clear quota messages." Extended in the same session:
"organize library in category, each youtube video and audio file will have 3 properties:
category, CEFR level, and tags" (library lessons only), and "the AI estimation [of the CEFR
level] not only apply for library, for personal's video and audio uploading too."

**Context**: Today every lesson belongs to one learner (spec 001), and audio lessons are
planned the same way (spec 002). The admin dashboard and the shared worker come from spec 003.
This feature adds:

1. A **master library**: lessons that the admin owns and that a chosen group of learners can
   practise. A learner still has their own private lessons ("Mine") next to the library.
2. **Suggestions**: a learner can propose one of their own lessons for the library; the admin
   approves or rejects it.
3. **Limits** that keep the single worker machine usable when more learners join: a daily
   quota of new lessons per learner, a global daily cap of jobs for the worker, and maximum
   lengths and sizes for YouTube videos and audio files.
4. **Organisation**: every library lesson has a category (from a list the admin manages), a
   CEFR level (A1–C2) and tags, and learners filter the library by them.
5. **Estimated CEFR level**: the AI model reads the whole transcript of every new lesson
   (library and the learner's own) and suggests a level with short reasons. For library
   lessons the admin confirms it; for a learner's own lesson it is shown as an estimate.

Learner upload of a single audio file from the web page is part of spec 002 (it will be added
there). It uses the quota and audio limits defined here.

## Clarifications

### Session 2026-12-13

- Q: Should learner jobs go before library jobs (folder import, admin links, re-estimates) in
  the worker queue? → A: No. One queue, strictly oldest first, for everyone; the admin runs
  large imports at a low-traffic time.
- Q: What happens to learners' practice history when a library lesson is removed? → A: It is
  kept: minutes, sentences done, error statistics and streak days stay; only the lesson and
  each learner's progress on it (current sentence) are removed.
- Q: Does deleting a lesson give the daily quota slot back? → A: Only when the lesson is still
  waiting (the worker has not started it); the job is cancelled. The learner sees the
  preparation progress on screen and has a "Cancel" action while the lesson is waiting.
- Q: (plan) Can learners correct the expected text of a library sentence (spec 001 FR-030)? →
  A: No. On library lessons the correction action is replaced by "report wrong answer"; the
  shared text is changed only by the admin (an admin text editor is a later feature).
- Q: How do the owner's (or any learner's) existing lessons get into the library? → A: The
  admin can move chosen lessons of a learner into the library (no copy); the learner keeps
  their progress and sees them labelled "Library". When the admin later removes a moved
  lesson, the choice is "Return to learner" (default: back to that learner's "Mine" with their
  progress) or "Delete completely"; only "Delete completely" if the learner's account no
  longer exists.
- Q: (implementation) A hard word in the level estimate is not found in the transcript: drop
  the whole estimate or only that word? → A: Remove only that word and keep the estimate
  (FR-040).
- Q: (implementation) Label of the report action on a sentence? → A: "Báo đáp án sai" on every
  lesson (library and own).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Practise lessons from the master library (Priority: P1)

The admin adds lessons to the library: a YouTube link from the admin dashboard, or a folder of
audio files with the import command (spec 002). The admin turns on library access for some
learners. Those learners see library lessons on the "Library" tab and their own
lessons on the "My files" tab *(changed 2026-12-17, #20261217-223000; was: "in their lesson list,
marked "Library", next to their own lessons, marked "Mine"")*, and practise them exactly like their own lessons. Each
learner's progress, notebook entries and statistics on a library lesson are their own and are
never shown to other learners.

**Why this priority**: this is the purpose of the feature: a set of good lessons that the
owner prepares once and many learners use.

**Independent Test**: with the library switch on, the admin adds one YouTube lesson to the
library and gives access to learner A but not learner B. A sees and practises the lesson; B
does not see it. A second learner C with access practises the same lesson; A and C each see
only their own progress.

**Acceptance Scenarios**:

1. **Given** the library switch is on and learner A has library access, **When** the admin
   adds a YouTube link to the library and it is prepared, **Then** A sees the lesson on the
   "Library" tab. *(changed 2026-12-17, #20261217-223000; was: "A's lesson list shows the lesson with
   the label "Library"")*
2. **Given** learner B has no library access, **When** B opens the lesson list or opens the
   address of a library lesson directly, **Then** B does not see the lesson and the direct
   address shows "Lesson not found".
3. **Given** learners A and C both have access, **When** A completes 5 sentences of a library
   lesson and C completes 2, **Then** A sees 5 sentences done, C sees 2, and neither sees the
   other's typed answers, notebook entries or statistics.
4. **Given** A saves a word from a library lesson to the notebook, **When** A opens the
   notebook entry's source, **Then** it opens the library sentence, and the entry is only in
   A's notebook.
5. **Given** the library switch is off, **When** any learner opens the lesson list, **Then** no
   library lesson is shown, and the admin can still add and prepare library lessons.
6. **Given** the admin runs the audio folder import for the library, **When** it finishes,
   **Then** the new audio lessons appear in the library and no learner's daily quota changes.

---

### User Story 2 - Fair limits for adding lessons (Priority: P1)

A learner adds a YouTube video (or, with spec 002, uploads an audio file). The system checks
the learner's daily quota and the length or size limit before any work starts. If the lesson
is accepted, the learner sees its place in the queue ("2 lessons before yours"). The worker
prepares lessons oldest first, up to a daily cap. The admin can change the daily quota of a
single learner on the user management page.

**Why this priority**: the worker is one home machine. Without limits, one learner or one long
video can block everyone else.

**Independent Test**: with default settings, a learner adds one short YouTube video (accepted,
queue position shown), then a second one the same day (refused with the quota message). A
31-minute video is refused at once. The admin sets this learner's quota to 3; the learner can
add two more videos that day.

**Acceptance Scenarios**:

1. **Given** the daily quota is 1 and the learner added no lesson today, **When** they add a
   20-minute YouTube video, **Then** it is accepted and they see their queue position, for
   example "Waiting: 2 lessons before yours."
2. **Given** the learner already added 1 lesson today, **When** they add another, **Then** it
   is refused with "You can add 1 new lesson per day. You can add another after 00:00
   (Vietnam time)." and nothing is queued.
3. **Given** the YouTube maximum is 30 minutes, **When** a learner adds a 45-minute video,
   **Then** the worker reads its length before downloading, the lesson fails with "This video
   is longer than 30 minutes.", and the quota slot is given back.
4. **Given** a lesson the learner added today fails during preparation, **When** they open the
   lesson list, **Then** the failed lesson shows its error and the learner can add a new
   lesson today (the slot is given back).
5. **Given** the admin opens a learner on the user management page, **When** the admin sets
   the daily quota to 3, or to "no limit", **Then** the new value applies at once and is saved
   in the audit log.
6. **Given** the worker already started 50 jobs today, **When** more lessons are waiting,
   **Then** they stay in the queue, are started after 00:00 (Vietnam time) in the order they
   were added, and the learner sees "Waiting: today's preparation limit is reached. Your
   lesson will start tomorrow."
7. **Given** a learner's lesson is waiting with 3 lessons before it, **When** the learner
   presses "Cancel" and confirms, **Then** the lesson and its job are removed, the learner's
   quota for today is given back, and they can add another lesson at once.
8. **Given** the worker has started preparing a learner's lesson, **When** the learner looks at
   it, **Then** they see "Preparing: transcribing" (or the current step) and there is no
   "Cancel" action; if they delete it after it is ready, the quota is not given back.
9. **Given** the time is 00:00 Vietnam time, **When** a learner who used their quota adds a
   lesson, **Then** it is accepted.

---

### User Story 3 - Admin manages library access (Priority: P2)

On the user management page the admin sees, for each learner, whether they have library access
and can turn it on or off. A new account has no library access.

**Why this priority**: the library is a private test for a small group; access must be
controlled one learner at a time. Story 1 can be tested with access set by setup data, so this
page is P2.

**Independent Test**: turn access on for one learner, check they see the library; turn it off,
check the library lessons disappear from their list and their own lessons stay.

**Acceptance Scenarios**:

1. **Given** a learner without access, **When** the admin turns access on, **Then** the next
   time the learner opens the lesson list they see the library lessons, and the change is in
   the audit log.
2. **Given** a learner with access who has progress on a library lesson, **When** the admin
   turns access off, **Then** the library lessons disappear from their list, and **When**
   access is turned on again, **Then** their earlier progress on those lessons is back.
3. **Given** a newly approved learner (spec 003), **When** they open the lesson list, **Then**
   they see only their own lessons.

---

### User Story 4 - Learner suggests a lesson for the library (Priority: P2)

A learner with library access has a good lesson of their own. They press "Suggest to library"
on it. The admin sees the suggestion in a list on the admin dashboard, opens it, and approves
or rejects it. When approved, a copy of the lesson's content goes into the library; the
learner's own lesson and their progress on it do not change.

**Why this priority**: it helps the library grow, but the library is useful without it.

**Independent Test**: a learner suggests one ready lesson; the admin approves it; another
learner with access sees it in the library. A second suggestion is rejected; the learner sees
it was not accepted.

**Acceptance Scenarios**:

1. **Given** a learner with library access and a ready lesson of their own, **When** they press
   "Suggest to library", **Then** the lesson shows "Suggested" and the admin's suggestion list
   shows it with its title, type (YouTube or audio), length and the date.
2. **Given** a pending suggestion, **When** the admin approves it, **Then** a library lesson
   with the same content is created, the learner's lesson shows "Added to library", and their
   own lesson and progress are unchanged.
3. **Given** a pending suggestion, **When** the admin rejects it, **Then** the learner's lesson
   shows "Not added to library" and nothing is added to the library.
4. **Given** a lesson that is not ready (waiting, preparing or failed), **When** the learner
   looks for "Suggest to library", **Then** the action is not available.
5. **Given** the same YouTube video is already in the library, **When** a learner suggests
   their lesson of that video, **Then** the suggestion is refused with "This video is already
   in the library."
6. **Given** the suggestion list, **When** the admin opens it, **Then** the list shows which
   learner suggested each lesson only as a masked email (for example `ne***@example.com`).

---

### User Story 5 - Admin removes a library lesson (Priority: P3)

The admin removes a library lesson that is no longer wanted. It disappears from every
learner's list.

**Why this priority**: needed for upkeep, but rare in a small private test.

**Independent Test**: remove a library lesson that one learner has practised; check it is gone
from all lists and that the learner's notebook entries from it still exist.

**Acceptance Scenarios**:

1. **Given** a library lesson, **When** the admin removes it and confirms, **Then** it
   disappears from every learner's lesson list, its stored audio is deleted, and the removal
   is in the audit log.
2. **Given** a learner saved notebook entries from that lesson, **When** the lesson is removed,
   **Then** the entries stay in the learner's notebook with their sentence text, and the link
   to the source says "This lesson was removed."
3. **Given** a learner has the library lesson open, **When** it is removed and they move to the
   next sentence, **Then** they see "This lesson was removed." and are sent to the lesson list.
4. **Given** a learner practised 20 minutes on the lesson yesterday, **When** it is removed,
   **Then** their statistics still show those 20 minutes and their streak does not change.
5. **Given** the owner has 10 YouTube lessons in "Mine", **When** the admin moves 6 of them into
   the library, **Then** they show as library lessons for learners with access, the owner still
   sees them with their progress, labelled "Library", and no copy is made.
6. **Given** a moved lesson that another learner also practised, **When** the admin removes it
   and keeps the default "Return to learner", **Then** it is back in the owner's "Mine" with
   their progress, disappears for the other learner, and the other learner's history stays.

---

### User Story 6 - Organise and filter the library (Priority: P2)

The admin manages a list of categories on a small admin page (add, rename, change the order,
remove an unused one). For each library lesson the admin sets one category, one CEFR level
(A1, A2, B1, B2, C1 or C2) and any number of tags. Learners with library access filter the
library by category, level and tag.

**Why this priority**: with more than a few dozen lessons, learners cannot find a lesson for
their level and interest without it. The library works without it, so it is P2.

**Independent Test**: create categories "Business" and "Travel"; give two library lessons
different categories, levels and tags; as a learner filter by "Business" + "B1" and see only
the matching lesson.

**Acceptance Scenarios**:

1. **Given** the category page, **When** the admin adds "Business", renames it to "Business
   English" and moves it to the top, **Then** the new name and order show in the lesson editor
   and on the learner's "Library" tab. *(changed 2026-12-17, #20261217-223000; was: "in the learner's filter")*
2. **Given** a category used by 3 library lessons, **When** the admin tries to remove it,
   **Then** it is refused with "3 lessons use this category. Move them first."
3. **Given** a library lesson, **When** the admin types a tag, **Then** existing tags that start
   with the typed text are offered, and a new tag can be added. Tags are compared without letter
   case and extra spaces ("Job Interview" and "job interview " are the same tag).
4. **Given** library lessons with categories, levels and tags, **When** a learner opens
   category "Business English" and selects level "B1", **Then** only lessons that match both are shown;
   **When** they also select tag "interview", **Then** only lessons with that tag stay.
5. **Given** a library lesson with no category or level yet, **When** a learner browses the
   library, **Then** it is shown under "Uncategorized", and a level filter does not include it.
   *(changed 2026-12-17, #20261217-223000; was: "under "Uncategorized" and "Level not set"")*
6. **Given** the admin approves a learner's suggestion (Story 4), **When** the approval form
   opens, **Then** the admin sets category, level and tags in the same step.
7. **Given** a learner's own lesson ("Mine"), **When** the learner views it, **Then** it has no
   category or tags (only library lessons have them). *(changed 2026-12-26, #20261226-062710: it
   has no library category or tags; it may have the learner's own category, FR-038i)*
8. **Given** categories "Business English" (2 ready lessons) and "Travel" (1 ready lesson) and 1
   ready lesson without a category, **When** a learner with library access opens "Luyện nghe"
   from the main navigation (changed 2026-12-17, #20261217-223000; was: "Thư viện"), **Then** they see "Business English — 2 bài", "Travel — 1 bài" and
   "Chưa phân loại — 1 bài", in the admin's order with "Chưa phân loại" last; a category whose
   lessons are all still being prepared is not shown. *(added 2026-12-14, #20261214-203557)*
9. **Given** the learner opens "Business English", **When** it has one ready YouTube lesson and one
   ready audio lesson, **Then** both are shown as tiles with thumbnail and name, and pressing
   one opens it for practice. *(added 2026-12-14, #20261214-203557; changed 2026-12-17,
   #20261217-223000; was: "listed with type, length, level and tags, and "Mở bài học" opens")*
10. **Given** a learner without library access, or the library switch is off, **When** they use
    the app, **Then** there is no "Thư viện" tab *(changed 2026-12-17, #20261217-223000; was: "navigation item")*, and opening `/library` directly
    shows "Thư viện chưa mở cho tài khoản của bạn." *(added 2026-12-14, #20261214-203557)*
11. **Given** the admin added a library lesson that is waiting, being prepared or failed, **When**
    a learner with access opens any lesson list, **Then** the lesson is not shown; it appears once
    it is ready. *(added 2026-12-14, #20261214-203557)*
12. **Given** there is no category "Business", **When** the operator runs the folder import with
    `--category "Business"` and two files are imported, **Then** "Business" exists once, last in
    the list, and both lessons have it; a file that was already in the library keeps its category.
    *(added 2026-12-16, #20261216-212457)*
13. **Given** a YouTube lesson and an audio lesson on the admin library page, **When** the admin
    selects both, chooses "Business" and presses "Đặt chủ đề cho 2 bài", **Then** both have this
    category and their level and tags are unchanged. *(added 2026-12-16, #20261216-212457)*
14. **Given** one of the selected lessons was removed meanwhile, **When** the admin sets the
    category, **Then** no lesson is changed and the admin is told. *(added 2026-12-16, #20261216-212457)*
15. **Given** a learner with a ready own lesson, **When** they create the category "Work" and
    choose it on the lesson, **Then** "My files" shows "Work (1)" and filtering on it shows only
    that lesson; no other learner sees "Work". *(added 2026-12-26, #20261226-062710)*
16. **Given** the category "Work" with 2 lessons, **When** the learner deletes it and confirms,
    **Then** both lessons stay, under "Chưa phân loại". *(added 2026-12-26, #20261226-062710)*

---

### User Story 7 - AI-estimated CEFR level for every new lesson (Priority: P3)

When a new lesson is prepared, YouTube or audio, library or a learner's own, the AI model reads
the whole transcript together with a few measured numbers (speaking speed, sentence length,
unclear-audio sentences) and suggests a CEFR level, with 2–3 short reasons and some example
hard words and phrases. For a library lesson the admin sees the suggestion and confirms or
changes the level; learners see only confirmed levels. For a learner's own lesson the learner
sees it as an estimate: "Estimated level: B1".

**Why this priority**: it saves the admin time and helps learners choose lessons, but levels can
be set by hand (Story 6), so it is P3.

**Independent Test**: prepare one library lesson and one learner lesson; check both get a
suggested level with reasons; the admin confirms the library level and the learner sees it;
the learner sees "Estimated level" on their own lesson.

**Acceptance Scenarios**:

1. **Given** the level estimate is turned on, **When** a library lesson finishes preparation,
   **Then** the admin sees "Suggested level: B1" with its reasons and example hard words, and
   the lesson's level stays "not set" for learners until the admin confirms or changes it.
2. **Given** a suggested level on a library lesson, **When** the admin confirms it or chooses
   another level, **Then** learners see the confirmed level, and the record keeps both the
   suggested and the confirmed level.
3. **Given** a learner adds their own YouTube video or audio file, **When** it finishes
   preparation, **Then** the lesson shows a badge "B1 · AI estimate" under its title, with the
   reasons on hover, clearly marked as an AI estimate. (changed 2026-12-23, #20261223-064848;
   was: "the lesson shows "Estimated level: B1" with the reasons, clearly marked as an AI
   estimate.")
4. **Given** the model answer is missing or invalid, **When** preparation finishes, **Then** the
   lesson is ready as usual without a level, the admin (library) sees "No suggestion", and the
   learner (own lesson) sees no level.
5. **Given** an existing library lesson without a suggestion, **When** the admin presses
   "Estimate level", **Then** a suggestion is made for it; this does not count toward any
   learner's quota.
6. **Given** the level estimate is turned off in configuration, **When** lessons are prepared,
   **Then** no estimate is made and the admin can still set library levels by hand.
7. **Given** a learner suggests their own lesson for the library, **When** the admin opens the
   suggestion, **Then** the estimated level of that lesson is shown as the suggestion.

---

### Edge Cases

- A learner adds a YouTube video that is already a library lesson: it is accepted as their own
  lesson (it uses their quota); the page shows a hint that it is also in the library. Library
  and private lessons are separate.
- The worker cannot read the length of a YouTube video before downloading (for example the
  metadata request fails): the job is retried like other temporary errors; the video is never
  downloaded without a length check.
- An audio file is larger than the size limit or longer than the length limit: refused with a
  clear message, and the quota is not used (the upload flow is defined in spec 002).
- The operator lowers the daily quota while some learners already added more lessons today:
  lessons already accepted stay; new ones are refused until the next day.
- The admin sets a learner's quota to 0: that learner cannot add lessons; library lessons and
  their own existing lessons still work.
- The daily worker cap is reached while a library import is running: library jobs wait in the
  same queue as learner jobs, in the order they were added.
- A learner is disabled (spec 003) while their lesson is waiting: it is not prepared (spec 003
  FR rule) and does not count toward the worker cap.
- A learner who suggested a lesson deletes their own lesson or account before the admin
  decides: the suggestion is removed. If already approved, the library lesson stays, because it
  is now the admin's copy.
- Two learners suggest the same YouTube video: the second is refused when the first is
  approved; while both are pending, the admin approving one rejects the other automatically.
- The day boundary: a lesson added at 23:59 Vietnam time counts for that day; one added at
  00:00 counts for the next day, whatever the server's own time zone.
- A very short lesson (under about 100 words) gives the model little to judge: the estimate is
  still made, but its confidence is shown as "low".
- A lesson is mostly music or has very little speech: the model may give no level; the lesson
  stays ready without one.
- The model gives a level outside A1–C2 or a broken answer: it is treated as no estimate.
- The prompt or model changes later: older estimates keep the prompt version and model name
  they were made with, so the admin can re-estimate library lessons if wanted.
- The admin renames a category: every lesson in it shows the new name at once.
- Settings in configuration are missing: the defaults of FR-030 are used. A setting is invalid
  (for example negative or not a number): the server does not start and names the setting.

## Requirements *(mandatory)*

### Functional Requirements

**Master library**

- **FR-001**: The system MUST support library lessons: lessons owned by the system (not by any
  learner), of type YouTube or audio, that learners with library access can practise.
- **FR-002**: The content of a library lesson (audio, sentences, timing, translations) MUST be
  stored once, however many learners practise it.
- **FR-003**: Each learner's progress, typed answers, notebook entries, statistics and any
  report data from a library lesson MUST belong to that learner only and MUST NOT be visible
  to other learners or appear in their statistics.
- **FR-004**: A learner MUST see library lessons only when the library switch is on AND the
  admin gave that learner library access. Otherwise library lessons MUST NOT appear in lists,
  and a direct request for one MUST be answered as "not found".
- **FR-005**: The main navigation MUST have one item "Luyện nghe" (Listening Practice) with the tabs
  "Library" ("Thư viện") and "My files" ("File của tôi"): library lessons are on the first, the
  learner's own lessons on the second. *(changed 2026-12-17, #20261217-223000; was: "The lesson list
  MUST show each lesson's label, "Library" or "Mine", and MUST let the learner filter the list by
  these labels.")*
- **FR-006**: The admin MUST be able to add a YouTube link to the library from the admin
  dashboard; it is prepared by the worker like other lessons, and it MUST NOT count toward any
  learner's quota.
- **FR-007**: The audio folder import command (spec 002) MUST add the imported lessons to the
  library, not to a learner's account, and MUST NOT count toward any learner's quota.
- **FR-008**: The admin MUST be able to see the list of library lessons with title, type,
  length, status and the number of learners who started each one.
- **FR-009**: The admin MUST be able to remove a library lesson. Removal MUST delete its stored
  audio and remove it from every learner's list; learners' notebook entries from it MUST stay
  with their sentence text and a "lesson removed" source note. Each learner's practice history
  from it (minutes, sentences done, error statistics, daily activity and streak) MUST stay
  unchanged; only the lesson and each learner's progress on it are removed.
- **FR-009a**: The admin MUST be able to move chosen ready lessons of a learner into the
  library, after a confirmation. A moved lesson becomes a library lesson (its content is not
  copied); the system MUST remember which learner it came from. The learner keeps all progress
  and history on it and sees it with the label "Library" (also when their library access is
  off, for these moved lessons only; without access they are on "My files" with that label). The move MUST be saved in the audit log.
- **FR-009b**: When the admin removes a moved lesson, the system MUST offer "Return to learner"
  (the default) and "Delete completely". Return MUST make it that learner's own lesson again
  with their progress, hide it from all other learners, and keep its stored audio; other
  learners' history from it stays as in FR-009. If the original learner's account no longer
  exists, only "Delete completely" MUST be offered.
- **FR-010**: The library switch MUST be off by default. While it is off, the admin MAY build
  the library, but no learner sees it.

**Library access**

- **FR-011**: Every learner account MUST have a library access setting, off by default for new
  and existing accounts.
- **FR-012**: The admin MUST be able to turn library access on and off for each learner on the
  user management page; each change MUST be saved in the audit log (spec 003) with the admin,
  the learner (masked email) and the time.
- **FR-013**: Turning access off MUST NOT delete the learner's data from library lessons;
  turning it on again MUST show that data again.

**Suggestions**

- **FR-014**: A learner with library access MUST be able to suggest one of their own ready
  lessons for the library. A lesson can have at most one pending suggestion.
- **FR-015**: The admin dashboard MUST show a list of pending suggestions with title, type,
  length, date and the learner's masked email, and MUST let the admin open the lesson to
  review its sentences.
- **FR-016**: When the admin approves a suggestion, the system MUST create a library lesson
  with a copy of the suggested lesson's content (not the learner's progress), and the
  learner's own lesson MUST stay unchanged.
- **FR-017**: When the admin rejects a suggestion, nothing is added to the library; the learner
  MUST see the result on their lesson ("Added to library" or "Not added to library").
- **FR-018**: A suggestion of a YouTube video that is already in the library MUST be refused.
  When the admin approves one of several pending suggestions of the same video, the others
  MUST be rejected automatically.
- **FR-019**: Approvals and rejections MUST be saved in the audit log.

**Limits**

- **FR-020**: Each learner MUST have a daily quota of new lessons (YouTube and audio counted
  together). The default quota MUST come from configuration (default 1).
- **FR-021**: The admin MUST be able to set a learner's own quota on the user management page,
  as a whole number from 0 upward or "no limit", or reset it to the default. Each change MUST
  be saved in the audit log.
- **FR-022**: A new lesson MUST be refused before any work starts when the learner reached their
  quota for the day, with a message that says the quota and when it resets.
- **FR-023**: A lesson that fails during preparation, or is refused for being too long or too
  large, MUST NOT count toward the learner's quota. A lesson that the learner cancels or
  deletes while it is still waiting (the worker has not started it) MUST be removed from the
  queue and MUST NOT count toward the quota; once the worker has started it, cancelling is no
  longer offered and deleting it later does not give the slot back.
- **FR-024**: The day for quotas and for the worker cap MUST start at 00:00 in the configured
  time zone (default Vietnam time, UTC+7), whatever the server's own time zone.
- **FR-025**: A YouTube lesson that a learner adds and that is longer than the configured
  learner maximum (default 30 minutes) MUST be refused. The length is not known when the link
  is added (the app reads no YouTube metadata then), so the worker MUST read the length before
  downloading any audio and fail the lesson with the length message; the quota slot is given
  back (FR-023).
- **FR-026**: An audio file a learner uploads that is larger than the configured maximum size
  (default 50 MB) or longer than the configured maximum length (default 30 minutes) MUST be
  refused with a message that
  names the limit. The real length MUST be checked from the audio itself, not only from what
  the browser reports.
- **FR-027**: The worker MUST start at most the configured number of jobs per day (default 50)
  across all learners and the library, and MUST take waiting jobs oldest first. When the cap
  is reached, waiting jobs MUST stay queued and start after the next day begins. When the
  operator sets `WORKER_DAILY_JOB_CAP` with an empty value there is no daily cap: every waiting
  job may be claimed, claims are still counted per day, and the playlist daily budget still
  applies; when it is not set the cap is 50. On a worker machine, a missing `dailyVideoLimit`
  or `"dailyVideoLimit": null` means no machine limit, so only the api cap applies; a number
  limits that machine and `0` pauses it (changed 2026-12-25, #20261225-220000,
  specs/fast/20261225-220000-worker-no-default-limit; was: "On a worker machine,
  `"dailyVideoLimit": null` means no machine limit (a missing key means 50)."). (changed 2026-12-25, #20261225-121500,
  specs/fast/20261225-121500-unlimited-worker-daily-cap; was: "The worker MUST start at most the
  configured number of jobs per day (default 50) across all learners and the library, and MUST
  take waiting jobs oldest first. When the cap is reached, waiting jobs MUST stay queued and
  start after the next day begins.") Library jobs and learner jobs share this one queue with no
  priority between them. This replaces the old per-machine daily video limit of 1.
- **FR-028**: For each of their lessons that is not ready yet, the learner MUST see its current
  stage on screen — waiting (with how many lessons are before theirs, and a note when the daily
  worker cap delays it), preparing (with the current step, for example "transcribing" or
  "translating"), ready, or failed (with the reason) — and the stage MUST update without the
  learner reloading the page.
- **FR-028a**: While a lesson is waiting, the learner MUST have a "Cancel" action. Cancelling
  asks for confirmation, removes the lesson and its job (and any uploaded audio), and gives the
  quota slot back. When the worker starts the lesson, the action disappears.
- **FR-029**: Library lessons MUST NOT count toward a learner's quota, and practising them
  MUST NOT be limited by any quota.
- **FR-030**: All limits and switches in this feature MUST be read from configuration so the
  operator can change them without a code change: library switch (default off), default daily
  quota (1), worker daily job cap (50), YouTube maximum length (30 minutes), audio maximum size
  (50 MB), audio maximum length (30 minutes), the quota time zone (Asia/Ho_Chi_Minh), the
  level estimate switch (default on), the number of estimate runs (default 1), and the library
  maximum length for admin YouTube links and folder imports (default 90 minutes, spec 002).
  An invalid value (not a number, or below its minimum) MUST stop the server at start-up with a
  message that names the setting (the existing configuration rule), so a wrong limit is never
  used silently.
- **FR-030a**: On a library lesson, learners MUST NOT be able to correct the expected sentence
  text; they MAY report a wrong answer (spec 001), which is stored as today. A page where the
  admin reads these reports and edits library text is a later feature.
- **FR-031**: The rule from spec 003 that a learner has at most 3 lessons waiting or in
  preparation at a time MUST stay in force together with the daily quota.

**Categories, levels and tags (library lessons only)**

- **FR-032**: The admin MUST be able to manage a list of categories: add, rename, change the
  order, and remove a category that no lesson uses. Removing a used category MUST be refused
  with the number of lessons that use it.
- **FR-033**: Each library lesson MUST have at most one category, at most one confirmed CEFR
  level (A1, A2, B1, B2, C1, C2) and zero or more tags, all set by the admin. *(changed
  2026-12-16, #20261216-212457: the operator can also set the category in the folder import, FR-038e)*
- **FR-034**: Tags MUST be free text of at most 40 characters, compared without letter case
  and leading or trailing spaces; a lesson MUST have at most 10 tags. When the admin types a
  tag, existing matching tags MUST be offered.
- **FR-035**: Learners with library access MUST be able to filter the library by category (by opening
  it), and the lessons of the open category by level and tags; several filters together MUST show
  only lessons that match all of them. *(changed 2026-12-17, #20261217-223000; was: "filter the library
  by category, level and tags", in one filter bar on the lesson list)*
- **FR-036**: Library lessons without a category MUST be gathered under "Uncategorized". *(changed
  2026-12-17, #20261217-223000; was: "Library lessons without a category or confirmed level MUST be
  shown as "Uncategorized" / "Level not set"."; tiles show only the name, so learners no longer see
  the level. The admin pages still show "Level not set".)*
- **FR-037**: Category, level and tag changes MUST be saved in the audit log.
- **FR-038**: Learners' own lessons MUST NOT have library categories or tags. They MAY have one of
  the learner's own categories (FR-038i). *(changed 2026-12-26, #20261226-062710; was: "Learners'
  own lessons MUST NOT have categories or tags.")*
- **FR-038a**: A learner who can see the library (FR-004) MUST have a "Thư viện" tab on
  "Luyện nghe" *(changed 2026-12-17, #20261217-223000; was: "a "Thư viện" page, reached from the main
  navigation")* that lists the library categories in the admin's order, each with
  its name and number of ready library lessons. Categories without a ready lesson MUST NOT be
  shown; when ready lessons without a category exist, a "Chưa phân loại" entry with their number
  MUST be shown last. An empty library shows "Thư viện chưa có bài nào." *(added 2026-12-14,
  #20261214-203557)*
- **FR-038b**: Opening a category (or "Chưa phân loại") MUST show its ready library lessons, newest
  first, YouTube and audio together, as tiles with a thumbnail and the name only, at most 4 in a row.
  A YouTube lesson shows its YouTube thumbnail, an audio lesson the shared placeholder. A tile opens
  the lesson, and the lesson's back link returns to the category. The page MUST link back to the
  category list, and an empty category shows "Chủ đề này chưa có bài nào." *(added 2026-12-14,
  #20261214-203557; changed 2026-12-17, #20261217-223000; was: "each with title, type, length, confirmed
  level (or "Level not set") and tags, and an action that opens the lesson for practice")*
- **FR-038c**: The "Thư viện" tab *(changed 2026-12-17, #20261217-223000; was: "navigation item")* MUST be shown only to a learner who can see the
  library; for any other learner the category list MUST answer "not found" and the page MUST show
  "Thư viện chưa mở cho tài khoản của bạn." *(added 2026-12-14, #20261214-203557)*
- **FR-038d**: In a learner's lesson lists, a library lesson MUST be shown only when it is ready;
  library lessons that are waiting, being prepared or failed, and their queue position or error,
  MUST NOT be shown to learners. A learner's own lessons are shown in every status.
  *(added 2026-12-14, #20261214-203557)*
- **FR-038e**: The folder import MUST accept a category for the lessons it adds, by id or by
  name. The name is 1 to 60 characters, compared without letter case and spaces at both ends. An
  unknown name MUST be refused before the first file unless the operator explicitly chose to
  create it; then it MUST be created at the end of the list together with the first stored lesson,
  and saved in the audit log; a run that adds no lesson MUST NOT create one. Lessons that are
  already in the library MUST NOT be changed. *(added 2026-12-16, #20261216-212457; changed
  2026-12-23 by spec 006 FR-004: was "an unknown category MUST be created"; the category list,
  the picker and the refusal of an unattended run with no category are in spec 006 Story 1)*
- **FR-038f**: The admin MUST be able to select several library lessons of the shown page (YouTube
  and audio together, or all of them) and set one existing category, or none, for all of them in
  one step. The change MUST be all or nothing, MUST NOT change levels or tags, and MUST be saved
  in the audit log per changed lesson. *(added 2026-12-16, #20261216-212457)*
- **FR-038g**: "My files" MUST show the learner's own lessons as the same tiles. A lesson that is not
  ready also shows its status, stage or queue position, and error (FR-028), and cannot be opened.
  Cancel and delete are on the tile and ask for confirmation in a modal. *(added 2026-12-17,
  #20261217-223000)*
- **FR-038h**: Adding a lesson MUST happen in a modal opened with "Thêm bài học" on "My files" (YouTube
  link or audio file, with the quota line and limits). It closes after a lesson is added, stays open
  with the reason when the lesson is refused, and cannot be closed while a file is being uploaded.
  *(added 2026-12-17, #20261217-223000)*
- **FR-038i**: A learner MUST be able to add, rename and delete their own categories on "My files".
  A name is 1 to 60 characters after trimming, unique for that learner without letter case; a
  learner has at most 50; they are listed in the order they were made. Deleting a category MUST
  keep its lessons, without a category. A category MUST be seen and used only by its learner:
  any other request is answered "not found". *(added 2026-12-26, #20261226-062710, specs/fast/20261226-062710-learner-lesson-categories)*
- **FR-038j**: A learner MUST be able to put an own lesson, in any status, into one of their
  categories or none. The add-lesson modal MUST offer the categories for a YouTube link and an
  audio file (optional; it starts on the shown category); a video the learner already has moves to
  the chosen category, with no new lesson. If the category cannot be saved, the lesson stays and
  the learner is told. Choosing a category does not change any quota or limit. Library lessons take
  no own category, and moving a lesson to the library (FR-009a) clears it. *(added 2026-12-26, #20261226-062710, specs/fast/20261226-062710-learner-lesson-categories)*
- **FR-038k**: With at least one category, "My files" MUST offer "Tất cả", each category and "Chưa
  phân loại", each with its number of lessons, and show only that entry's lessons; an empty entry
  shows "Chủ đề này chưa có bài nào.", and a lesson's back link returns to the chosen entry. *(added 2026-12-26, #20261226-062710, specs/fast/20261226-062710-learner-lesson-categories)*

**Estimated CEFR level (all new lessons)**

- **FR-039**: When the level estimate is turned on, every lesson that finishes preparation —
  YouTube or audio, library or a learner's own — MUST get an estimated CEFR level from the AI
  model, based on the whole transcript and on measured numbers given with it (speaking speed,
  average sentence length, share of unclear-audio sentences).
- **FR-040**: The estimate MUST include a level from A1 to C2, a confidence (low, medium, high),
  2–3 short reasons, and up to 10 example hard words or phrases that occur in the transcript.
  The system MUST check the answer: a hard word that does not occur in the transcript MUST be
  removed and the rest of the estimate kept; any other invalid answer MUST be treated as "no
  estimate"; a missing estimate MUST NOT make the lesson fail.
- **FR-041**: Each estimate MUST be stored with the prompt version and model name used, and
  the same transcript with the same prompt version and model MUST give a stable result (if
  single runs disagree in testing, the system makes several runs and keeps the middle level;
  the number of runs is set in configuration).
- **FR-042**: For a library lesson, the estimate MUST be shown to the admin only as a
  suggestion; learners MUST see only a level the admin confirmed or set. The record MUST keep
  both the suggested and the confirmed level.
- **FR-043**: For a learner's own lesson, the estimate MUST be shown to that learner as a small
  badge under the lesson title, labelled as an AI estimate ("B1 · AI ước lượng"); the full label
  ("Estimated level: B1 (AI estimate)") MUST be the badge's accessible name and its reasons MUST
  be shown on hover. There MUST NOT be a separate level estimate card. (changed 2026-12-23,
  #20261223-064848; was: "For a learner's own lesson, the estimate MUST be shown to that learner
  labelled as an AI estimate ("Estimated level"), with its reasons.")
- **FR-044**: The admin MUST be able to request a new estimate for any library lesson. This
  MUST NOT count toward any learner's quota; it counts as one job toward the worker's daily cap.
  The estimate made during normal lesson preparation is part of that lesson's job and does not
  count as an extra job.
- **FR-045**: The level estimate MUST run on the same local model the worker already uses for
  translation; transcripts MUST NOT be sent to a cloud AI provider for this purpose unless the
  owner decides so in a later change (Principle I).
- **FR-046**: The level estimate MUST be turned on or off in configuration (default on), and
  the number of runs per estimate MUST be set in configuration (default 1).
- **FR-047**: When a learner suggests their own lesson (Story 4), the admin MUST see that
  lesson's estimated level as the suggested level.

### Key Entities *(include if feature involves data)*

- **Library Lesson**: a lesson owned by the system, not a learner. Type (YouTube or audio),
  title, length, status, its sentences and stored audio (audio type), how it was added (admin
  link, folder import, approved suggestion, or moved from a learner), the learner it was moved
  from (moved lessons only), and the date added.
- **Learner Lesson Progress**: one learner's progress on one lesson (library or own): current
  sentence, answers, scores. Belongs to the learner only.
- **Library Access**: a setting on each learner account: on or off. Off by default.
- **Library Suggestion**: a request by a learner to copy one of their own lessons into the
  library. Learner, lesson, status (pending, approved, rejected), dates, the admin who decided.
- **Learner Quota**: a setting on each learner account: "use default", a whole number, or "no
  limit". With the count of lessons the learner added today, it decides if a new lesson is
  allowed.
- **Daily Worker Count**: the number of jobs the worker started in the current day; compared
  with the worker cap.
- **Category**: a name in the admin's list, with a display order. A library lesson has at most
  one.
- **Tag**: a short free-text label; a library lesson has up to 10.
- **Learner Category**: a private name a learner gives to a group of their own lessons; an own
  lesson has at most one. (added 2026-12-26, #20261226-062710)
- **Level Estimate**: the AI's suggestion for one lesson (library or own): level, confidence,
  reasons, example hard words, the measured numbers given to the model, prompt version, model
  name and date. A library lesson also has a confirmed level set by the admin.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A library lesson that is prepared once can be practised by 10 learners with access
  without being prepared again, and the stored content exists once.
- **SC-002**: In a test with 3 learners practising the same library lesson, 0 progress values,
  notebook entries or statistics of one learner appear for another.
- **SC-003**: A learner without library access cannot open any library lesson: 100% of direct
  requests in tests return "not found".
- **SC-004**: A learner who has used their quota gets the refusal message within 2 seconds of
  adding a lesson, and no work is queued.
- **SC-005**: A YouTube video longer than the limit is refused before any audio is downloaded,
  in 100% of test cases, and the learner's quota slot is given back.
- **SC-006**: In a test day with 60 waiting jobs and a cap of 50, exactly 50 start that day, in
  the order they were added, and the other 10 start after 00:00 Vietnam time.
- **SC-007**: The admin can change a learner's quota or library access in under 30 seconds from
  the user management page, and the change takes effect on the learner's next request.
- **SC-008**: Every change to library content, access, quotas and suggestions appears in the
  audit log with the admin and the time.
- **SC-009**: An operator can change every limit in FR-030 by changing configuration and
  restarting, with no code change.
- **SC-010**: A learner can find a library lesson of a chosen category and level with at most
  2 filter selections, and the filtered list shows only matching lessons.
- **SC-011**: On a check set of 20–30 lessons whose level the owner set by hand, the AI estimate
  is within one level of the owner's level for at least 80% of lessons (for example B1 vs B2
  counts as within one level). The exact-match rate is also recorded.
- **SC-012**: Running the estimate twice on the same lesson with the same prompt version and
  model gives the same level in at least 90% of the check-set lessons.
- **SC-013**: At least 95% of prepared lessons get a valid estimate (not "no estimate") when the
  level estimate is turned on.
- **SC-014**: The level estimate adds at most 2 minutes to the preparation of a 30-minute
  lesson on the worker machine.

## Assumptions

- **Private test only**: the library is used by a small private group chosen by the admin. The
  owner has not yet checked if the audio and videos may be shared with other people. Legal
  advice is required before the library is opened to everyone; until then the library switch
  stays off in any public setting, like the sign-up switch from spec 003.
- The admin is the only person who adds library content directly. Learners can only suggest.
- Library YouTube lessons store only the video link and the prepared content, as YouTube
  lessons do today; the video itself plays from YouTube.
- Library audio is kept in the same private file storage as spec 002 audio lessons.
- Approving a suggestion copies the content into the library; the learner's own lesson is not
  moved, so the learner keeps it even if the library lesson is later removed.
- The daily quota counts lessons when they are accepted (added), not when they finish.
- The worker cap counts jobs when the worker starts them. A job that is retried after a
  failure counts again.
- The admin's own folder import and library links are not limited by learner quotas, but they
  use the same worker queue and the same daily worker cap. A large import can make learners
  wait; the admin is expected to run large imports at a low-traffic time (for example at
  night), and learners see their queue position.
- Learner single audio upload from the web page will be specified in spec 002 and follows the
  quota (FR-020 to FR-024) and the audio limits (FR-026) of this spec.
- CEFR describes what a learner can do, not a fixed property of a text, so any level for a
  lesson is an estimate. The AI reads the whole transcript because word and phrase difficulty
  matters most; it gets measured speed and sentence numbers because it cannot hear the audio.
  It does not judge accent or audio quality beyond the unclear-audio share.
- The level estimate uses a prompt for the existing local model; no model is trained or
  fine-tuned. The worker code notes that this model's per-word CEFR labels were unreliable, so
  the whole-lesson estimate is accepted only after it meets SC-011 and SC-012 on the owner's
  check set. If it does not, the owner may decide to try a cloud model for library lessons in a
  later change (library content is not personal data; learners' own transcripts are, and
  sending them to a cloud provider needs a separate privacy decision).
- The owner labels the 20–30 check-set lessons by hand before the estimate is trusted.
- Categories and tags are only for library lessons now; learners' own lessons may get them in a
  later feature.
- AI evaluation reports (spec 001 User Story 6) are not built yet. When they are, library
  lessons are included in a learner's report like their own lessons, using only that learner's
  data.
- Spec 001 says each lesson belongs to one learner, and constitution Principle III requires
  per-user isolation. Shared library *content* with private learner data needs a constitution
  amendment, to be handled in the plan.
- Depends on spec 003 (admin dashboard, user management page, audit log, shared worker) and on
  spec 002 (audio lessons and folder import) for the audio part. The YouTube part works without
  spec 002.
