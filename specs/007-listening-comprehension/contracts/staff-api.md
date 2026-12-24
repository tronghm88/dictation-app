# Contract: moderator and admin API

One service with an actor (`EditorActor`), two controllers, as in spec 005:
`/moderation/...` (`JwtAuthGuard` + `ModeratorGuard`) and `/admin/...` (`AdminSessionGuard`).
Library lessons only; learners' own lessons answer 404.

| Route | Body | Result and rules |
|---|---|---|
| `GET {lesson}/quiz` | – | `{ state, outOfDate, levelDiffers, level, promptVersion, model, jobOpen, questions: [ {id, type, text, options, answerIdx, evidence} ] }` (active questions) |
| `PUT /quiz-questions/{id}` | `{ text, options[3], answerIdx }` | new version replaces the row (evidence and type kept); 409 `question_changed` when `{id}` is no longer active; audit `quiz_question_edit` |
| `DELETE /quiz-questions/{id}` | – | sets `removed_at` on all versions; audit `quiz_question_remove` |
| `POST {lesson}/quiz/recreate` | – | queues `create_quiz` (returns the open job if any); no learner limit; audit `quiz_recreate_request` |
| `GET /quiz-reports?status&videoId&page` | – | grouped by question, 50 groups per page; question, options, correct option, evidence, reports `{ id, reason, note, createdAt, status, reporterLabel }`; admin also name and email. **Never answers or scores** |
| `PUT /quiz-reports/{id}/status` | `{ status: "accepted"\|"dismissed"\|"open" }` | `accepted` removes the question (all versions), closes the other open reports of it as accepted, and is final (409 `report_final`); audit `quiz_report_status_set` |

`GET /moderation/reports/count` and the admin count add open quiz reports to `open` and `byVideo`.

`{lesson}` follows the existing editor routes: `/moderation/lessons/{videoId}` and
`/admin/library/{videoId}/editor`. The question and report routes exist under both
`/moderation` and `/admin`.
