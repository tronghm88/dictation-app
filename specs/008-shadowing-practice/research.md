# Research: Shadowing Practice (recording only)

Source read on 2026-12-25. The knowledge graph was not used; files were read directly.
"Not verified" marks behaviour that the spike must check.

## R1. Where the audio is kept

- **Decision**: IndexedDB, one record per recording and one per 5-second part. Ask
  `navigator.storage.persist()` once.
- **Rationale**: works in all target browsers, holds binary data, needs no package.
- **Alternatives**: File System Access API (real files, but not in Safari or Firefox); OPFS (no
  gain here); server storage (not wanted by the owner).

## R2. Recording

- **Decision**: `MediaRecorder` with a 5 s timeslice and 32 kbit/s. Type: the first supported of
  `audio/webm;codecs=opus`, `audio/mp4`. Store the type with the recording.
- **Rationale**: a 5 s slice keeps the loss under the 10 s of FR-009.
- **Not verified**: that the joined parts of a cut-off recording play in all three browsers; some
  WebM recordings report no duration and then cannot be moved in (show the stored length).

- **Automated pre-check (2026-12-25)**, generated tone instead of a microphone, first 3 parts of a
  take that was never stopped:

  | Engine (Playwright) | Type | Plays | Duration reported | Seek |
  |---|---|---|---|---|
  | Chromium 159 | webm/opus | yes | `Infinity` | yes |
  | WebKit 27.2 | webm/opus | yes, after a click | 5.98 s | yes |
  | Firefox | not installed | not tested | not tested | not tested |

  **T002 is still open**: real Chrome, Safari and Firefox with a real microphone.

## R3. Keeping video and microphone together

- **Decision**: reuse the listening mode of `PlayerController` (`playFull`, `pause`, `resume`,
  `setRate`, `setGuard`, `onProgress`, `onEnded`). It already undoes seeks and follows a pause made
  on the video. The recorder runs only while the position is advancing: no advance for 1.5 s
  pauses it; the next advance resumes it. The recorder starts at the first advance, not at the click.
- **Rationale**: `playing` becomes true at the call, before the video moves, and the YouTube
  wrapper reports no buffering event.
- **Not verified**: what the position does during a YouTube advertisement.
- **End of lesson**: keep recording 3 s after `onEnded`, then stop. Stall detection is off during
  this tail, else it would cut it at 1.5 s.
- **Click on the video**: the controller then reports `playing` again (`player-controller.ts`,
  `onPlaybackEvent`), so the recorder must follow it.
- **Hidden page**: no stall is declared while the page is hidden. **Not verified**: that the player
  position and the recorder parts keep coming in a minimised or background window.

## R4. Active time

- **Decision**: do not use `useActiveTime`: it stops counting when the window loses focus. Drive
  an `ActivityCounter` from the recorder: `interact()` for each part, `pause()` on pause, flush as
  usual, kind `shadowing`.
- **No double counting**: while recording, write a heartbeat in `localStorage`; the other counters
  skip while it is fresh. One recording at a time is held with a Web Lock. The lock also stops
  recovery from closing a recording that another tab is still making.
- **Rationale**: the server limit (`ActivityBudget`) follows real time but allows saved-up slack,
  so it does not rule out double counting alone. Across devices only this limit applies (FR-013).

## R5. Tabs when the quiz is off

- **Fact**: `QUIZ_ENABLED` is off by default, and today a quiz state `off` shows no tabs.
- **Decision**: show the tab bar whenever the quiz read answers. With `off`, leave out the quiz tab
  and number the shown tabs from 1. When the read fails or is slow, keep today's page (dictation
  alone). On a phone with `off`, keep today's "use a computer" page.
- **Rationale**: the read already returns the title, level and last tab when the quiz is off.
- **Alternative**: a separate read for the tabs (more api work for a rare case).

## R6. Account of a recording

- **Decision**: the `sub` claim of the access token the client already holds. No api change.

## R7. The 30-minute limit

- **Decision**: `SHADOWING_MAX_MINUTES` (default 30), sent in `GET /me/settings`. The client uses
  30 when the settings cannot be read.
- **Rationale**: constitution VII; same way as the active-time settings.

## R8. Transcript

- **Decision**: reuse `lessonQuery`, loaded only when the learner shows the transcript. Show
  `expectedText` (with the learner's corrections). Reading a lesson creates no progress.
- **Recommendation, not in the requirement**: highlight the current sentence and keep it in view.

## R9. Deleting a lesson

- **Decision**: after a successful delete of an own lesson, delete its recording on this device.
  A lesson the learner can no longer open shows no page, so its recording cannot be played.
