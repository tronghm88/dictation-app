# Contract: ingest API delta (`packages/contracts/schemas/ingest.schema.json`)

Additive. Deploy the **api before the worker**: an old api answers 422 to the new job type.

## Settings sent to the worker

`QuizSettings` (optional field `quiz` in `TranscribePayload`, `TranscribeAudioPayload` and
`AudioLookupResponse`; required in the `create_quiz` payload):

```jsonc
{ "enabled": true, "minQuestions": 3, "maxQuestions": 10, "minDurationS": 45,
  "countByDuration": [ { "underS": 180, "count": 4 }, { "underS": 420, "count": 6 },
                       { "underS": 900, "count": 8 }, { "underS": null, "count": 10 } ],
  "levelDelta": { "A1": -1, "A2": -1, "B1": 0, "B2": 0, "C1": 1, "C2": 1 },
  "maxWords": 6000, "guessRuns": 2 }
```

Missing or invalid settings mean **off** (as `levelEstimate` for job payloads).

## New job type `create_quiz`

Added to `JobsNextRequest.types` and `JobEnvelope.type`.

Payload: `{ "level": "B1"|null, "durationS", "sentences": [ { "idx", "start", "end", "text" } ],
"quiz": QuizSettings }`. `text` is `editedText ?? text` of active sentences. `level` is the
confirmed level, else the estimate. An empty sentence list completes the job as `unavailable`.

Result: `{ "quiz": QuizResult }`.

## `QuizResult`

```jsonc
{ "level": "B1", "promptVersion": "quiz-v1", "model": "…",
  "questions": [ { "type": "main|detail|inference", "text": "…",
                   "options": ["…","…","…"], "answerIdx": 0, "evidence": [ 3, 4 ] } ] }  // sentence idx
```

`questions` may be empty (lesson too short, or fewer than the minimum passed the checks) → the api
sets `quiz_state='unavailable'`.

`TranscribeResult` and the audio-lesson `PUT` get an optional `quiz: QuizResult`. As with
`levelEstimate`, it is split off and validated alone: **an invalid quiz never rejects the lesson**.

## Api checks (the worker is untrusted)

Schema; `questions` ≤ `maxQuestions`; 3 different non-empty options; `answerIdx` in range; no two
questions with the same text; every evidence index exists among the active sentences. A failing
question is dropped; fewer than `minQuestions` left → `unavailable`. The api copies
`{text,start,end}` from its own sentences, so evidence text is never taken from the worker.

## Stage

`JobStageRequest.stage` + `writing_quiz`.

## Failures

Retryable as other jobs (`maxAttempts` 3). Final failure of `create_quiz` sets
`quiz_state='unavailable'` (or keeps `ready` when an older quiz exists). `videos.status` never
changes.
