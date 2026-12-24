# Contract: learner API (delta on openapi.yaml)

All routes: `JwtAuthGuard`; lesson access by `readableVideoWhere` (404 when not readable,
409 `video_not_ready`). Try routes are scoped by `user_id` (404 for another learner's try).

## GET /videos/{videoId}/quiz

The quiz tab's only read. It MUST NOT return correct answers or evidence.

```jsonc
{
  "lesson": { "videoId", "title", "source": "youtube|audio", "youtubeId": null, "durationS", "level": "B1" | null },
  "state": "ready" | "preparing" | "unavailable" | "off",
  "canRecreate": false,            // own lesson and recreations left
  "lastTab": "quiz" | "dictation" | null,
  "hasDictationProgress": false,
  "limits": { "listens": 2, "shortPlays": 3, "fullSpeeds": [1], "laterSpeeds": [0.75, 1] },
  "questions": [ { "id", "type", "text", "options": ["…","…","…"] } ],   // [] unless state=ready
  "openTry": null | TryState,
  "results": { "first": null | ResultSummary, "latest": null | ResultSummary }
}
```

`state`: `off` when `QUIZ_ENABLED=false`; `preparing` for `quiz_state` queued or null;
`unavailable`; `ready`. When an open try exists, `questions` are that try's `question_ids`.

`TryState`: `{ id, number, answers, listensStarted, listensFinished, shortPlaysUsed, positionS,
shortParts: [{ "startS", "endS" }] }` — `shortParts` is empty until the last listen has finished.

`ResultSummary`: `{ tryId, number, firstScore, finalScore, total, submittedAt }`.

## Try lifecycle

| Route | Body | Effect | Errors |
|---|---|---|---|
| `POST /videos/{videoId}/quiz/tries` | – | returns the open try, else creates one (200) | 409 `quiz_unavailable` |
| `POST /quiz-tries/{tryId}/listens` | – | resumes the unfinished listen, or starts the next one; starting listen 2 fixes `first_answers` | 409 `listen_limit`, `quiz_changed`, `try_submitted` |
| `PATCH /quiz-tries/{tryId}` | `{ answers?, positionS?, listenEnded? }` | saves; `positionS` only moves forward; `listenEnded: true` closes the current listen | 409 as above; 422 unknown question or option |
| `POST /quiz-tries/{tryId}/short-plays` | `{ startS }` | uses one play; `startS` must be a part of `shortParts` | 409 `short_play_limit`, `short_plays_locked` |
| `POST /quiz-tries/{tryId}/submit` | `{ confirmBlank }` | fixes answers; idempotent (a second submit returns the same result) | 409 `listen_not_finished`, `blank_answers` (lists ids) |

All return `TryState` (submit returns `Result`). Counting is done under a row lock on the try, so
parallel calls cannot exceed a limit.

With `QUIZ_ENABLED=false` every route above, and `GET /quiz-tries/{tryId}`, answers 409
`quiz_unavailable` (the quiz read answers `off`): switching off withdraws the quizzes and their
answers. Stored tries are kept and are readable again when the quiz is switched on.

## GET /quiz-tries/{tryId}

Submitted tries only (409 `try_not_submitted`). This is the only learner response with answers.

```jsonc
{
  "tryId", "number", "firstScore", "finalScore", "total", "listensUsed", "shortPlaysUsed", "submittedAt",
  "questions": [ { "id", "text", "options", "firstAnswer": 0|1|2|null, "finalAnswer": 0|1|2|null,
                   "correct": 1, "evidence": [ { "text", "start", "end" } ],
                   "removed": false, "reported": false, "reportable": true } ],
  "transcript": [ { "text", "start", "end" } ]      // active sentences, no translation or vocabulary
}
```

## Other

| Route | Body | Notes |
|---|---|---|
| `PUT /videos/{videoId}/tab` | `{ tab: "quiz"\|"dictation" }` | 204 |
| `POST /quiz-questions/{questionId}/report` | `{ reason, note? }` | 204; library lessons only (409 `not_reportable`); needs a submitted try containing the question; repeat is a no-op |
| `POST /videos/{videoId}/quiz/recreate` | – | own lesson only (403 `not_owner`); 409 `recreate_limit`, `quiz_job_open`; queues `create_quiz` |
| `POST /activity` | `kind` + `"quiz"` | unchanged otherwise |
| `GET /videos` | – | each item + `practice: { dictation: "not_started"\|"in_progress"\|"done", quiz: "unavailable"\|"not_started"\|"in_progress"\|"done", quizScore: int\|null }` |

`GET /videos/{id}/audio` is unchanged.
