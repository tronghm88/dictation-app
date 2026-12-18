# Spec Delta: my-files

Owning specs: `specs/004-master-library/spec.md` (US2, US6) and `specs/002-audio-file-dictation/spec.md` (US3).

## MODIFIED Requirements

### Requirement: Own lessons as tiles
"File của tôi" SHALL show the learner's own lessons, YouTube and audio together, newest first, as
tiles with a thumbnail and the name, at most 4 in a row. Audio lessons SHALL use the shared audio
placeholder. Only a ready lesson's tile SHALL open the lesson. A lesson that is not ready SHALL also
show its status, its stage or queue position, and its error (spec 001 FR-012, spec 004 FR-028).
Replaces: "Audio lessons MUST be shown in the same lesson list as video lessons, with the placeholder thumbnail, title, duration, status and an "audio" marker." (specs/002-audio-file-dictation/spec.md, FR-026)

#### Scenario: Ready lessons
- **WHEN** the learner has one ready YouTube lesson and one ready audio lesson
- **THEN** each tile shows the thumbnail and the name, without length, date, or status

#### Scenario: Lesson in preparation or failed
- **WHEN** one own lesson is waiting and one has failed
- **THEN** the first tile shows the queue position and the second the reason, and neither can be opened

#### Scenario: Cancel and delete
- **WHEN** the learner uses the cancel action of a waiting lesson or the delete action of a ready or
  failed own lesson
- **THEN** a modal asks for confirmation before anything is removed

## ADDED Requirements

### Requirement: Add a lesson in a modal
"File của tôi" SHALL have a button "Thêm bài học" that opens a modal with the tabs "Từ link YouTube"
and "Từ file audio", the quota line and the limits. The form SHALL NOT be on the page itself. After a
lesson is added the modal SHALL close, and the page SHALL show the confirmation and the new tile. When
it is refused, the modal SHALL stay open with the reason. Escape and the close button SHALL close the
modal, but not while a file is being uploaded; the learner first cancels the upload.

#### Scenario: Import a YouTube link
- **WHEN** the learner opens the modal and adds a new YouTube link
- **THEN** the modal closes and the lesson is in the list with its queue position

#### Scenario: Refused
- **WHEN** today's quota is used and the learner adds a link
- **THEN** the modal stays open and shows the quota message

#### Scenario: Upload running
- **WHEN** an audio file is being uploaded and the learner presses Escape
- **THEN** the modal stays open and the upload goes on
