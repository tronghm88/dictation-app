# Contract: moderator and administrator API

Moderator routes: `/api/moderation/…` with `ModeratorGuard`, library lessons only. Administrator
routes: `/api/admin/…` with the admin session. Both use the same services, as for quiz questions.
No response holds a learner's text, score or feedback, except the comment and sentence of a comment
report.

## Questions of a library lesson

| Route (moderator / admin) | Body | Result |
|---|---|---|
| `GET /moderation/lessons/{videoId}/writing` · `GET /admin/library/{videoId}/writing` | | `{ state, level, ideas[], questions[{ kind, id, text, version, byStaff, openReports }] }` |
| `PUT …/writing/{kind}` | `{ text, baseVersion }` | new version; `409 version_conflict` |
| `POST …/writing/{kind}/new-question` | | `202`; the old question stays until the new one arrives |

Each change writes an audit event without the question text. Texts that already started keep their
question.

## Question reports

| Route (moderator / admin) | Result |
|---|---|
| `GET /moderation/writing-reports?status=&videoId=&page=` · `GET /admin/writing-reports` | groups per question: `{ questionId, videoId, videoTitle, kind, text, changed, count, latestAt, reports[] }` |
| `PATCH …/writing-reports/{id}` `{ status }` | `204` |

`accepted` and `dismissed` only change the report's status. They never change or remove the question:
staff edit it or ask for a new one.

Reporter fields as for quiz reports: moderators see a display name or partly hidden email;
administrators the full email.

The open-report count (`GET {reports}/count`) includes open writing question reports.

## Comment reports

`GET /moderation/writing-comments?page=` · `GET /admin/writing-comments`
→ `{ items: [{ id, date, kind, level, comment, sentence }], page, total }`, newest first. `sentence`
is null when the comment quotes nothing.

No lesson, learner, user id, text id or review id.

## Totals (administrator only)

`GET /admin/writing/totals?from=&to=`

```jsonc
{
  "from": "2026-12-01", "to": "2026-12-31",
  "reviews": { "done": 0, "notScored": 0, "failed": 0, "doneUnder60sShare": null },
  "texts": { "reviewed": 0, "rewritten": 0, "rewrittenShare": null, "averageScoreChange": { "short_response": null, "essay": null } },
  "comments": { "shown": 0, "marked": 0, "markedShare": null },
  "learners": { "finishedALesson": 0, "alsoSentAText": 0 }
}
```

Cost and use, in total and for each account, are on the page "Chi phí AI" of spec 013, not here.

A moderator gets `403` (FR-043).
