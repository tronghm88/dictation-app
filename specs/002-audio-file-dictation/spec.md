# Feature Specification: Audio File Dictation Lessons

**Feature Branch**: `002-audio-file-dictation`
**Created**: 2026-12-12
**Status**: Draft
**Input**: User description: "now i want to enhance the feature instead of inputing a youtube
video id, i want the system also support audio, for now i have a folder of many audio files, i
want i can use command to transcribe all of file in the folder to build exercise data. For audio
dication exercise, we only need a thumbnail placeholder instead of playing youtube video."
**Updated 2026-12-13** with spec 004 (master library): the folder import now fills the shared
library (run by the admin), and learners can upload one audio file at a time from the web page
(User Story 5). Quotas, size and length limits for learners come from spec 004.
**Builds on**: `specs/001-youtube-dictation-system/spec.md` (Phase A). Everything that spec says
about a lesson (sentences, word timings, hint ladder, grading, vocabulary, notebook,
statistics, streak, reports) applies to audio lessons unless this spec says otherwise.

## Clarifications

### Session 2026-12-12

- Q: Where is the audio kept so the browser can play it? → A: The worker uploads each audio file
  to private online file storage, kept outside the VPS (the owner plans a free-tier,
  S3-compatible service such as Supabase Storage). Only the account that owns the lesson can play
  it. The constitution must be amended: the YouTube rules stay as they are (YouTube audio stays
  on the worker and is deleted; YouTube lessons play only through the YouTube player), and a new
  rule covers the owner's own audio files.

### Session 2026-12-13

- Q: Whose account do folder imports go to? → A: The folder import command stays, but it adds
  lessons to the master library (spec 004), run by the admin; it uses no learner quota.
- Q: Can learners add audio lessons? → A: Yes, one audio file at a time from the web page, with
  the daily quota and audio limits of spec 004 (default 1 new lesson per day, 50 MB, 30 minutes).
- Q: Who can play the stored audio? → A: Library audio: learners with library access. A
  learner's own uploaded audio: only that learner.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Import a folder of audio files into the library with one command (Priority: P1)

The admin (today: the owner) has a folder with many audio files (for example podcast episodes
or listening-test
tracks). On the worker machine, they run one command and point it at the folder. The command
finds every supported audio file, prepares each one the same way a YouTube video is prepared
(transcript, word timings, sentence split, translation, vocabulary), and adds each file as a
lesson to the master library (spec 004). At the end it prints a summary: how many files were imported,
skipped and failed, and why each failure happened.

**Why this priority**: without imported lessons there is nothing to practise. This is the entry
point of the feature.

**Independent Test**: put three short English audio files and one non-audio file in a folder,
run the command, and check that three lessons appear in the admin's library list as "ready",
the non-audio file is reported as skipped, and the summary counts are correct.

**Acceptance Scenarios**:

1. **Given** a folder with 3 supported audio files, **When** the owner runs the import command on
   it, **Then** 3 lessons are added to the library and the summary shows 3 imported,
   0 skipped, 0 failed.
2. **Given** a file was already imported, **When** the owner runs the command on the same folder
   again, **Then** that file is skipped as "already imported", no duplicate lesson is created,
   and the existing lesson and its practice history are not changed.
3. **Given** the folder contains a non-audio file (for example a `.txt` or `.jpg`), **When** the
   command runs, **Then** that file is skipped with the reason "not a supported audio file" and
   the other files are still processed.
4. **Given** one audio file is damaged or has no speech, **When** the command runs, **Then** that
   file is reported as failed with a reason, and the command continues with the next file.
5. **Given** the command is stopped in the middle (for example the machine sleeps), **When** the
   owner runs it again, **Then** files that were finished are skipped and the remaining files are
   processed.
6. **Given** the folder path does not exist or contains no supported audio file, **When** the
   owner runs the command, **Then** it stops with a clear message and changes nothing.
7. **Given** the command is running, **When** each file starts and ends, **Then** the owner sees
   its progress (for example "file 4 of 25: name — done").

---

### User Story 2 - Practise dictation on an audio lesson (Priority: P1)

The learner opens a ready audio lesson. In the place where a YouTube lesson shows the video
player, the audio lesson shows a placeholder thumbnail with the lesson title. Everything else
works the same as a video lesson: one sentence plays at a time and stops at its end, the learner
can replay, replay a time range, change speed, use keyboard shortcuts, type and check the answer,
use the hint ladder, skip, correct the expected answer, and continue on another computer.

**Why this priority**: practising is the reason to import audio; the import alone gives no value.

**Independent Test**: open an imported audio lesson, complete three sentences (one correct, one
skipped, one with a corrected answer), close it, and reopen it in another browser at the right
sentence.

**Acceptance Scenarios**:

1. **Given** a ready audio lesson, **When** the learner opens it, **Then** a placeholder thumbnail
   is shown where the video player is for a YouTube lesson, and no YouTube player is loaded.
2. **Given** a sentence is active, **When** the learner presses play, **Then** only that
   sentence's audio plays and stops at its end, with the same padding as a video lesson.
3. **Given** a sentence is being practised, **When** the learner selects a time range on the
   sentence's time bar, **Then** only that range of the audio plays.
4. **Given** the learner changes to the secondary speed, **When** they replay, **Then** the audio
   plays at that speed, and the replay counts for the hint ladder exactly as in a video lesson.
5. **Given** the learner uses the keyboard shortcuts of a video lesson, **When** they press them
   in an audio lesson, **Then** they do the same thing.
6. **Given** a completed sentence, **When** it is shown, **Then** translation, subtitles and
   low-confidence words show the same way as in a video lesson.
7. **Given** the learner stopped at sentence 8 in one browser, **When** they open the lesson in
   another browser or computer, **Then** it continues at sentence 8 with the same saved hint
   state.
8. **Given** the playback controls include "hide video", **When** the lesson is an audio lesson,
   **Then** that control hides or shows the placeholder in the same way.

---

### User Story 3 - See audio lessons in the lesson list (Priority: P2)

Audio lessons appear in the same lesson list as YouTube lessons. Each one shows the placeholder
thumbnail and its title (changed 2026-12-17, #20261217-223000; was: "its title, duration and status"),
and is clearly marked as audio so the learner can tell
it apart from a video.

**Why this priority**: the learner needs to find imported lessons, but practice can be tested by
opening a lesson directly, so this comes second.

**Independent Test**: with one YouTube lesson and two audio lessons in the account, open the
lesson list and check that all three appear, the audio ones with the placeholder and the audio
marker, each with its title.

**Acceptance Scenarios**:

1. **Given** the account has YouTube and audio lessons, **When** the learner opens the lesson
   list, **Then** both kinds are shown in one list, audio lessons with the placeholder thumbnail
   and an "audio" marker.
2. **Given** an audio file named `Episode 12 - Daily Routines.mp3`, **When** it is imported,
   **Then** the lesson title is "Episode 12 - Daily Routines" (the file name without extension).
3. **Given** an audio lesson failed during import, **When** the learner opens the list, **Then**
   it is not shown as a ready lesson; the failure is visible in the command's summary. 
4. **Given** the learner is on a phone, **When** they open an audio lesson, **Then** they see the
   same "practise dictation on a computer" message as for a video lesson.

---

### User Story 4 - Learning features work on audio lessons (Priority: P3)

Vocabulary, the flashcard notebook, practice statistics, the streak and AI reports count audio
lessons the same way they count video lessons.

**Why this priority**: these features already exist; this story only confirms that audio lessons
are included.

**Independent Test**: complete one audio lesson, save one word from it to the notebook, and check
that the notebook entry links back to its sentence, the day counts for the streak, and the
statistics include the lesson.

**Acceptance Scenarios**:

1. **Given** a completed audio lesson, **When** the learner opens statistics, **Then** its
   sentences, minutes and errors are included.
2. **Given** a notebook entry saved from an audio sentence, **When** the learner opens the source,
   **Then** the audio lesson opens at that sentence.
3. **Given** a lesson report is generated for an audio lesson, **When** the AI input is built,
   **Then** it follows the same anonymisation rules as for a video lesson (no audio, no full
   transcript, no account data).

---

### User Story 5 - Learner uploads one audio file (Priority: P2)

A learner has an English audio file of their own (for example a recording from class). On the
web page where they add a YouTube link, they choose one audio file and upload it. The system
checks the file type, size and the learner's daily quota at once, uploads the file with a
progress bar, and queues it. The file is prepared like an imported file and becomes the
learner's own lesson ("Mine"), visible only to them.

**Why this priority**: it lets every learner practise on their own material, not only YouTube
and the library. The library import (Story 1) and practice (Story 2) come first.

**Independent Test**: as a learner with the default quota, upload one 5-minute MP3; check the
progress, the queue position, and that it becomes a ready lesson only this learner sees; then
try a second upload the same day and check the quota message.

**Acceptance Scenarios**:

1. **Given** a learner who added no lesson today, **When** they choose a 5-minute MP3 and
   upload it, **Then** they see upload progress, then "Waiting: N lessons before yours", and
   later the lesson is ready in their list with the label "Mine" and the audio marker.
2. **Given** the learner already added a lesson today (YouTube or audio), **When** they try to
   upload a file, **Then** it is refused before the upload starts, with the quota message of
   spec 004.
3. **Given** a file larger than the size limit (default 50 MB), **When** the learner chooses
   it, **Then** it is refused before the upload starts with "This file is larger than 50 MB."
4. **Given** a file longer than the length limit (default 30 minutes), **When** it is checked,
   **Then** it is refused with "This audio is longer than 30 minutes." and the quota is not
   used. (The length is checked from the audio itself, also after upload.)
5. **Given** a file that is not a supported audio file (for example a renamed `.exe` or `.pdf`
   called `.mp3`), **When** the learner uploads it, **Then** it is refused with "This is not a
   supported audio file." and the quota is not used.
6. **Given** the learner chose one file, **When** they try to choose several files at once,
   **Then** only one file can be chosen.
7. **Given** the upload breaks (for example the network drops), **When** the learner tries
   again, **Then** they can upload again and the quota is not used by the broken upload.
8. **Given** the learner already has a lesson from the same audio content, **When** they upload
   it again, **Then** it is refused with "You already have this audio as a lesson." and the
   quota is not used.
9. **Given** another learner, **When** they open the address of this lesson or its audio,
   **Then** they get "not found".
10. **Given** the learner deletes this lesson, **When** the deletion is done, **Then** its stored
    audio and lesson data are removed.

---

### Edge Cases

- Two files in the folder have the same content but different names: only one lesson is created;
  the second is skipped as "already imported" (identity is the file's content, not its name).
- The same file is renamed after import and imported again: it is skipped as "already imported";
  the lesson keeps its first title.
- A file name has non-ASCII characters (for example Vietnamese letters) or spaces: it is
  imported and the title keeps these characters.
- A very long file in the folder import (longer than the library maximum length): it is skipped
  with the reason "too long", and the maximum is shown in the message. Learner uploads use the
  shorter learner limit of spec 004.
- A file in the folder import that is already in the library: skipped as "already imported".
  A learner uploading audio that is also in the library: allowed, as their own lesson (it uses
  their quota); library and own lessons are separate.
- A learner closes the page during upload: the upload stops, nothing is queued, the quota is
  not used.
- The storage is full when a learner uploads: the upload is refused with "Uploads are not
  possible right now. Try again later." and the quota is not used.
- A very short file or a file with no speech: it fails with the reason "no speech found".
- A file in a language other than English: it is imported only if speech is recognised as
  English; otherwise it fails with the reason "not English".
- Sub-folders inside the chosen folder: they are not scanned (see Assumptions).
- The server or the audio storage cannot be reached during import: the files prepared so far
  are not lost; the command reports the error, and a later run continues where it stopped.
- The audio storage is full: the remaining files fail with the reason "storage full"; lessons
  already imported keep working.
- The admin removes an audio lesson from the library (spec 004 Story 5), or a learner deletes
  their own audio lesson: its audio and lesson data are removed, and importing or uploading the
  same file again creates a new lesson.

## Requirements *(mandatory)*

### Functional Requirements

**Import command**

- **FR-001**: The system MUST provide a command, run on the worker machine, that takes a folder
  path and imports every supported audio file in that folder as a lesson.
- **FR-002**: The command MUST add the lessons to the master library (spec 004), not to a
  learner's account. Only the admin (operator of the worker machine) may run it; the command
  MUST refuse to import when it cannot prove admin authority.
- **FR-003**: The command MUST support at least these audio formats: MP3, M4A, WAV, AAC, OGG and
  FLAC. Other files MUST be skipped with a reason.
- **FR-004**: The command MUST prepare each audio file with the same steps and the same quality
  rules as a YouTube video (transcript, word timings, sentence split, low-confidence marks,
  Vietnamese translation, vocabulary).
- **FR-005**: Preparing lesson data from audio files MUST run locally on the worker machine; the
  audio and full transcript MUST NOT be sent to any external AI service.
- **FR-006**: The command MUST identify a file by its content, not its name, so that importing the
  same audio again (even renamed or in another folder) creates no duplicate and does not change
  the existing lesson or its practice history.
- **FR-007**: One failed file MUST NOT stop the command; it MUST continue with the next file.
- **FR-008**: The command MUST show progress per file and, at the end, a summary with the number
  of imported, skipped and failed files and the reason for each skipped or failed file.
- **FR-009**: Running the command again after it was stopped MUST finish the remaining files
  without re-importing files that were completed.
- **FR-010**: The command MUST refuse to start, with a clear message, when the folder does not
  exist, cannot be read, or has no supported audio file.
- **FR-011**: Files longer than the configurable library maximum length (default 90 minutes)
  MUST be skipped with the reason "too long".
- **FR-012**: Imports by command MUST NOT count toward any learner's daily quota (spec 004
  FR-007). They use the same worker queue and daily worker cap as other jobs.

**Learner upload**

- **FR-013**: A learner MUST be able to upload one audio file at a time from the web page where
  they add a lesson; choosing several files at once MUST NOT be possible.
- **FR-014**: Before the upload starts, the system MUST check the learner's daily quota (spec
  004 FR-020..FR-024), the file size against the learner size limit (spec 004, default 50 MB)
  and the file type; a refused file MUST NOT be uploaded and MUST NOT use the quota.
- **FR-015**: After the upload, the system MUST check the real content: that it is a supported
  audio format (not only by file name) and that its length is within the learner length limit
  (spec 004, default 30 minutes). A file that fails MUST be removed from storage, refused with
  a clear message, and MUST NOT use the quota.
- **FR-016**: An uploaded file MUST be prepared like an imported file (FR-004, FR-005) and MUST
  become a lesson of that learner only.
- **FR-017**: A learner MUST NOT get two own lessons from the same audio content; a second
  upload of the same content MUST be refused without using the quota.
- **FR-018**: The learner MUST see upload progress and, after the upload, the queue position of
  their lesson (spec 004 FR-028).
- **FR-019**: A broken or cancelled upload MUST leave no lesson, no queued job and no stored
  file behind, and MUST NOT use the quota.

**Audio lesson**

- **FR-020**: An audio lesson MUST have a title taken from the file name without its extension,
  a duration, a status, and a type that marks it as audio.
- **FR-021**: The lesson page of an audio lesson MUST show a placeholder thumbnail in the place of
  the video player, and MUST NOT load a YouTube player.
- **FR-022**: All placeholder thumbnails MUST use one shared image for all audio lessons, with
  the lesson title shown on or next to it.
- **FR-023**: The audio lesson MUST play the audio of the file (a smaller playback copy made from
  the original, see Assumptions), one sentence at a time,
  with the same padding, speeds, time-range replay, keyboard shortcuts, replay counting and
  auto-play of the next sentence as a video lesson (spec 001 FR-020..FR-025a, FR-045a).
- **FR-024**: The audio of each imported or uploaded file MUST be kept in private online file
  storage outside the VPS. The audio of a learner's own lesson MUST be playable only by that
  learner; the audio of a library lesson MUST be playable only by learners who can see the
  library (spec 004 FR-004). The storage MUST NOT be public, and a link to the audio MUST stop working after a
  short time, so a copied link cannot be used later by someone else. (clarification 2026-12-12)
- **FR-024a**: A lesson MUST become "ready" only after both its lesson data and its audio are
  stored. If the audio upload fails, the file MUST be reported as failed, and the next run MUST
  retry it.
- **FR-024b**: When the storage is full or refuses the upload, the command MUST report the
  reason (for example "storage full") for that file and continue with the next file.
- **FR-024c**: The original audio file in the owner's folder MUST NOT be changed, moved or
  deleted by the command.
- **FR-025**: Grading, the hint ladder, scoring, answer correction, resume on another device,
  restart and redo MUST behave exactly as in a video lesson.
- **FR-026**: Audio lessons MUST be shown together with video lessons, as tiles with the placeholder
  thumbnail and the title; the placeholder is the "audio" marker (also for screen readers). A lesson
  that is not ready also shows its status. *(changed 2026-12-17, #20261217-223000; was: "in the same
  lesson list as video lessons, with the placeholder thumbnail, title, duration, status and an
  "audio" marker.")*
- **FR-027**: A learner MAY delete their own lessons (YouTube or audio) when they are ready or
  failed. Deleting an audio lesson MUST delete its stored audio and lesson data.
- **FR-028**: The sign-up data note (spec 003) MUST say that audio a learner uploads is stored
  with a third-party storage provider, and is prepared on the owner's machine without any
  external AI service.

**Learning features**

- **FR-030**: Vocabulary, notebook, flashcards, statistics, streak, daily activity and AI reports
  MUST include audio lessons in the same way as video lessons.
- **FR-031**: A notebook entry from an audio lesson MUST open the audio lesson at its source
  sentence.

### Key Entities *(include if feature involves data)*

- **Lesson Source**: what a lesson is built from. A lesson is either a YouTube video (existing) or
  an audio file (new). Practice, notebook, statistics and reports refer to the lesson, whatever
  its source.
- **Audio Lesson**: a lesson built from one audio file; belongs either to the library (folder
  import) or to one learner (upload); has a title (from the file name), duration, content
  fingerprint (used to detect duplicates within the library and within each learner's lessons),
  status, preparation version and its playable audio.
- **Audio Upload**: one learner's upload of one file: learner, file size, state (uploading,
  checking, queued, refused, done) and refusal reason. A refused or broken upload leaves no
  stored file.
- **Import Run**: one run of the import command on a folder; has the folder, start and end time,
  and per-file results (imported, skipped, failed, with reason). It may exist only on the worker
  machine.
- Existing entities from spec 001 (Sentence, Word Timing, Vocabulary Item, Practice Session,
  Sentence Attempt, Notebook Entry, Daily Activity, Report) MUST work for both lesson sources.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: The owner can import a folder of 25 audio files with one command and no other manual
  step.
- **SC-002**: Running the import twice on the same folder creates 0 duplicate lessons.
- **SC-003**: For a folder with one damaged file among 10, the other 9 files become ready lessons.
- **SC-004**: An audio lesson of 10 minutes opens in under 1 second on 4G, the same target as a
  video lesson, and the first sentence can play in under 2 seconds after opening.
- **SC-005**: Every acceptance scenario of spec 001 User Stories 2 and 3 (dictation and hint
  ladder) passes on an audio lesson without change in expected result.
- **SC-006**: A different account, or a person without an account, cannot play or download
  another account's lesson audio, including with a copied audio link after it expires (0
  successful attempts in testing).
- **SC-007**: Sentence timing quality on audio lessons is the same as on video lessons: in a
  check of 50 sentences, at least 95% play without cutting off the first or last word.
- **SC-008**: A learner can upload a 5-minute audio file and see it queued in under 1 minute on
  a normal home connection, with no step other than choosing the file.
- **SC-009**: 100% of refused uploads (quota, size, length, type, duplicate) leave no stored file
  and do not use the learner's quota.

## Assumptions

- The admin (today: the owner) runs the import on the same machine as the worker, which already
  has the transcription tools. How the command proves admin authority is decided in the plan.
- All audio is in English, like the YouTube lessons. Lessons in other languages are out of scope.
- Only the top level of the chosen folder is scanned; sub-folders are not scanned. The owner can
  run the command once per folder.
- Library audio is shared only with a small private group (spec 004); legal advice is required
  before the library is opened to everyone. Learner uploads are the learner's own material for
  personal study; the system does not check rights to the content.
- Two length limits exist: the library maximum for the folder import (90 minutes by default,
  plan research R7) and the learner limit for uploads (30 minutes, spec 004). Both are
  configurable.
- Learners upload one file at a time from the web page (Story 5). Bulk upload from the web is
  out of scope; bulk import is only the admin's folder command.
- Existing transcripts that come with some audio files (for example a `.txt` beside the `.mp3`)
  are not used in this feature; every file is transcribed.
- Speeds offered for audio lessons are the same configured primary and secondary speeds as for
  video lessons.
- The placeholder thumbnail is one generic image; no artwork is read from the audio file.
- The audio storage is a free-tier online service. Its space and monthly download limits are
  small, so the plan must check them against the size of the owner's folder. To fit these limits
  and to stop exactly at sentence ends, the stored audio is a smaller playback copy of the file
  (plan research R4); the original file stays unchanged in the owner's folder (FR-024c).
- Keeping the owner's and library audio with a third-party storage provider is accepted by the
  owner (clarification 2026-12-12). For learner uploads, the learner is told in the data note
  (FR-028). The provider is a storage service only; it
  does not process the audio with AI.
- Credentials for the storage service come from configuration and are never committed or logged
  (constitution, Principle I).
