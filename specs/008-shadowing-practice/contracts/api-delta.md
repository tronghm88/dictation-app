# Contract delta: api (`packages/contracts/openapi.yaml`)

| Item | Change |
|---|---|
| `LessonTab` | `[quiz, dictation]` → `[quiz, dictation, shadowing]` (`PUT /videos/{videoId}/tab`, `Quiz.lastTab`) |
| `POST /activity` `kind` | add `shadowing`; counted like the other kinds, not stored |
| `MySettings` | add required `shadowing: { maxMinutes: integer, minimum 1 }` |

No new endpoint. No endpoint takes audio.

Compatibility: an old web client still works with the new api. A new web client on an old api gets
400 for the new tab and kind, so deploy the api first.
