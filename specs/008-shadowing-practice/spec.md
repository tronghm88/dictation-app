# Feature Specification: Shadowing Practice (recording only)

**Feature Branch**: `008-shadowing-practice`
**Created**: 2026-12-25
**Status**: Draft
**Input**: Owner requirement "Shadowing (bản đơn giản)", SH-01..SH-14, scoring rules, 6 acceptance criteria and build notes (2026-12-25). Tags like [SH-02] point back to it.
The PRD has no ID for shadowing (it lists it as out of scope). PRD IDs are cited where they apply.

Shadowing is a second exercise on the same lesson, independent of dictation. The learner plays
the lesson, speaks along and records in one take. The recording stays on the learner's device.

**This version has no scoring.** Scoring is postponed (see "Postponed: scoring").

**Scope change**: the PRD lists "speaking, shadowing, pronunciation scoring" as out of scope.
This feature brings shadowing practice into scope. Scoring of any kind stays out for now.

## Clarifications

### Session 2026-12-25

- Q: Where should scoring run and where are recordings kept? → A: Scoring is postponed; it will
  later be tried on the learner's own device. This version only records and saves the recording on
  the learner's device; nothing is uploaded.
- Q: Where does Shadowing live in the app? → A: A tab on the lesson page next to "Nghe chép". The
  practice area "Luyện nghe" is renamed to "Luyện tập".

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Shadow a lesson and keep the recording (Priority: P1)

A learner opens Shadowing on any ready lesson, picks where to start, presses record, and speaks
while the lesson plays. They pause or stop when they want, then listen back, delete or record again.

**Why this priority**: this is the exercise itself.

**Independent Test**: on a lesson with no dictation progress, record 2 minutes, pause once, stop,
play the recording back, then record again.

**Acceptance Scenarios**:

1. **Given** a ready lesson with no dictation progress, **When** the learner opens it, **Then**
   both Dictation and Shadowing can be opened. [SH-01, AC-1]
2. **Given** the Shadowing screen, **When** the learner presses record without choosing a start
   position, **Then** the lesson plays from the beginning and the microphone records at the same
   time. [SH-02]
3. **Given** a recording in progress, **When** the learner pauses, **Then** playback and recording
   both stop, and both continue together on resume. Seeking is not possible while recording. [SH-03]
4. **Given** a recording of 30 minutes, **When** the limit is reached, **Then** recording stops by
   itself and the recording is kept. [SH-04, AC-4]
5. **Given** a recording in progress, **When** the tab is closed by accident and the learner opens
   the lesson again, **Then** the part recorded so far is still there and can be played.
6. **Given** a finished recording, **When** the learner reloads the lesson on the same device,
   **Then** they can play it, delete it or record again. [SH-07]
7. **Given** any recording, **When** the learner practises, **Then** no recorded audio is sent off
   the device. [SH-07]
8. **Given** the learner is on a phone, **When** they open Shadowing, **Then** they see a message to
   use a computer and no recording starts.
9. **Given** any ready lesson, **When** the learner opens its page, **Then** they see the tab
   "Shadowing" after "Nghe chép", also when the lesson has no quiz or the quiz is switched off.
10. **Given** the learner last used the Shadowing tab of a lesson, **When** they open the lesson
    again, **Then** the page opens on that tab.
11. **Given** any screen of the app, **When** the learner looks at the menu and the heading of the
    practice area, **Then** both say "Luyện tập".

---

### User Story 2 - Shadowing time counts for the streak (Priority: P2)

Time spent recording counts as active study time.

**Why this priority**: supports the daily habit; the exercise works without it.

**Independent Test**: record for a known time and check the day's active minutes.

**Acceptance Scenarios**:

1. **Given** a day with 20 minutes of active dictation, **When** the learner records 10 minutes of
   shadowing without touching the screen, **Then** the day has 30 active minutes and counts as a
   study day. [SH-14]
2. **Given** a paused recording, **When** time passes, **Then** that time is not counted.

### Edge Cases

- Microphone permission refused, no microphone, or a browser that cannot record: recording does not
  start, the video does not play on as if recording, and the message says what to do.
- The video buffers, shows an advertisement, or is paused from the player itself: recording pauses
  until the lesson content plays again, so recording time and video time stay in step.
- The YouTube video was removed or cannot be embedded: recording cannot start.
- The lesson ends while recording: recording stops after a short tail (a few seconds) so the
  learner can finish the last words.
- Device storage is full during recording: recording stops, the part already saved is kept, and
  the learner is told.
- The learner leaves the Shadowing tab while recording: the recording pauses together with the
  lesson and can be continued when they come back to the tab.
- The learner pauses, then starts the video again by clicking it: recording resumes too.
- The learner switches to another window or browser tab, or minimises the browser, while
  recording: recording goes on as long as the lesson plays.
- The lesson's quiz information cannot be read, or takes too long: the page shows dictation only,
  as it does today, and Shadowing is offered again after a reload.
- On a phone with the quiz switched off, the page shows the existing "use a computer" message
  without tabs.
- A second account uses the same device: it cannot see or play the first account's recordings.
- The browser removed the stored recording: the screen shows that there is no recording.

## Requirements *(mandatory)*

### Functional Requirements

**Exercise**

- **FR-001**: Every ready lesson MUST offer two exercises, Dictation and Shadowing. Neither MUST
  require the other, and progress in one MUST NOT change the other. [SH-01]
- **FR-002**: The learner MUST be able to choose the start position before recording; the default
  is the beginning. [SH-02]
- **FR-003**: Pressing record MUST start playback and microphone recording together. Recording MUST
  only run while the lesson content is playing. [SH-02]
- **FR-004**: Pause MUST pause both, resume MUST continue both, and seeking MUST be blocked while a
  recording is open. [SH-03]
- **FR-005**: The learner MUST be able to stop at any time. A recording MUST stop by itself at 30
  minutes of recorded time and be kept. [SH-04]
- **FR-006**: The learner MUST be able to show or hide the transcript (hidden by default) and to
  set the playback speed before recording or while paused. [SH-05]
- **FR-007**: The screen MUST show "Nên đeo tai nghe để kết quả chính xác hơn". The system MUST
  NOT check for headphones or block recording. [SH-06]

**Placement and naming**

- **FR-015**: The lesson page MUST offer Shadowing as a tab after "Nghe chép", on every ready
  lesson. Tabs are numbered in the order shown: "3 · Shadowing" with the quiz on, and
  "1 · Nghe chép", "2 · Shadowing" with the quiz switched off. Switching tabs MUST NOT lose progress in any tab. The
  page MUST reopen on the tab used last on that lesson. Dictation and quiz shortcuts MUST NOT act
  while the Shadowing tab is open. Two exceptions are listed in Edge Cases. [extends spec 007
  FR-031, FR-032]
- **FR-016**: The practice area named "Luyện nghe" (menu item and page heading) MUST be renamed to
  "Luyện tập". The names of the exercise tabs do not change.

**Recording storage**

- **FR-008**: The learner MUST be able to play back, delete and record again. One recording is kept
  per lesson for each account on a device; replacing or deleting it MUST ask for confirmation. [SH-07]
- **FR-009**: The recording MUST be saved on the learner's device in parts while recording, so that
  a closed tab or a crash loses at most the last 10 seconds.
- **FR-010**: The system MUST keep, with each recording, the start and end video positions of the
  practised part and the playback speed, so that scoring can be added later.
- **FR-011**: Recorded audio MUST NOT be uploaded or sent off the device. [SH-07]
- **FR-012**: Only the account that made a recording MUST be able to see or play it. A recording of
  a lesson the learner can no longer open MUST NOT be playable. [NFR-04]

**Streak and devices**

- **FR-013**: Recorded time (not paused time) MUST count toward active study time for the streak,
  also if the recording is later deleted. The rule that drops time without interaction MUST NOT
  apply while recording. Two tabs of the same browser MUST NOT count the same minutes twice; across
  devices the existing server limit applies. A shadowing recording does not count as a completed
  lesson. [SH-14; extends PRD F-38 and spec 001 FR-071]
- **FR-014**: Shadowing MUST be available on desktop browsers only. On a phone, opening it MUST show
  a message to use a computer.

### Key Entities

- **Shadowing recording** (on the device only): owner, lesson, audio, start and end video position,
  playback speed, recorded length, date.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: From a ready lesson, a learner can start recording in 3 actions or fewer.
- **SC-002**: 0 recorded audio is sent off the device.
- **SC-003**: After an accidental tab close, at most the last 10 seconds of a recording are lost.
- **SC-004**: A 30-minute recording is kept complete and can be played back.

## Assumptions

TECHVIFY assumptions (defaults chosen where the requirement is silent; please confirm):

- "Video" means any ready lesson: YouTube and audio lessons, own and library.
- "Local" means the storage of the learner's browser. The recording is not a visible file in a
  folder, and there is no download button in this version.
- The 30-minute limit is per recording. Library lessons can be up to 90 minutes; the learner covers
  them in several recordings.
- One recording per lesson and account on a device. Recordings do not move between devices.
- The tab keeps the step number style of the other tabs, although Shadowing does not depend on them.
- The lesson list shows no shadowing status in this version.
- The headphones hint is kept as written, although there is no score yet.

## Postponed: scoring

Kept here so the owner requirement is not lost. Nothing in this section is built in this version.

- **Owner requirement**: SH-08..SH-13 and acceptance criteria 2, 3, 5 and 6. Score = words said
  correctly and in order ÷ words of the practised part × 100; only the practised part; words
  normalised as in spec 001 FR-026 [F-11]; extra words cost nothing; speed and pauses are not scored;
  labels below 60 "Luyện lại", 60–79 "Khá", 80 and above "Tốt"; no speech gives "Không chấm được",
  never 0; result shows score, marked transcript and the 5 sentences with most missed words; score
  history per lesson.
- **Direction chosen**: try scoring on the learner's own device first. If it works, consent,
  upload, the waiting queue and server file deletion (SH-08, SH-09, SH-10, SH-13) may not be needed.
- **Trial before deciding (proposed pass criteria)**: a 10-minute recording is scored in 5 minutes
  or less on a computer without a separate graphics card, and the score differs by 5 points or less
  from the large speech model used today, on recordings of Vietnamese speakers.
- **Known risk accepted by the owner**: without headphones the score can be falsely high.

## Dependencies

- The PRD scope list must be updated (see "Scope change").

## Risks

- A browser may remove device storage when space is low, so recordings are not a backup.
- A learner can gain streak time by recording without speaking. Accepted, because recordings stay
  on the device.
- Showing the transcript in Shadowing reveals dictation and quiz answers for the same lesson. This
  follows from the exercises being independent; hidden by default reduces it.
