# Data Model: Shadowing Practice (recording only)

## Server

- `LessonTab` enum (`lesson_tab`): add `shadowing`. New migration; existing rows do not change.
- No new table. Active seconds use `daily_activity` as today.
- Config: `shadowing.maxMinutes` from `SHADOWING_MAX_MINUTES` (integer, at least 1, default 30).

## Device (IndexedDB `dictation-shadowing`, version 1)

### `recordings`, key `[userId, videoId, recordingId]`

| Field | Type | Note |
|---|---|---|
| userId, videoId | string | owner and lesson |
| recordingId | string | new for each take |
| status | `recording` \| `done` | |
| mimeType | string | |
| startS | number | chosen start position in the video |
| endS | number | last video position recorded |
| recordedMs | number | without pauses |
| marks | `{ recordedMs, videoS, rate }[]` | one at each start and resume; maps audio time to video time |
| createdAt | ISO date | |

### `parts`, key `[userId, videoId, recordingId, seq]`

`{ blob }`. A part and the update of `endS` and `recordedMs` are written in one transaction.

## Rules

- One `done` recording per account and lesson.
- Record again: confirm first. The old recording is deleted only after the first part of the new
  one is saved.
- A `recording` entry found while no tab holds the lock was cut off: set it to `done`. If it has no
  part, delete it.
- Full storage: stop, keep the saved parts, set `done`, tell the learner.
- Every read filters on `userId`.

## Session states

`idle` → `starting` (ask microphone, seek) → `recording` ⇄ `paused` → `done`

| From | Event | To |
|---|---|---|
| idle, done | record | starting |
| starting | refused, no microphone, player error | idle or done, as before, with a message |
| starting | position advances | recording |
| recording | pause button, video click, no advance for 1.5 s (before the video ends), lesson tab change | paused |
| paused | resume button or a click on the video, or position advances again after a stall | recording |
| recording, paused | stop, limit reached, 3 s after the end, full storage, page left | done |

A pause by the learner is resumed only by the learner: the button, or a click on the video that
starts it again. A pause by a stall resumes by itself.

Stall detection is off after the video has ended (the 3 s tail must be recorded) and while the page
is hidden, where slowed timers would report false stalls. Its timer restarts when the page is shown
again.
