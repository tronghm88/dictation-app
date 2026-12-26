# Contract: learner API

All routes under `/api`, learner JWT, every query scoped by `user_id`. Errors are problem details
with `code`. No error holds learner text. A lesson or text of someone else is `404`.
With `WRITING_ENABLED=false`, lesson routes answer `state: "off"` and writes answer
`409 writing_off`; reading and deleting one's texts still works.

## Lesson

### `GET /videos/{videoId}/writing`

```jsonc
{
  "state": "ready",                 // off | preparing | ready | unavailable
  "level": "B1",
  "selectedKind": "short_response", // FR-003
  "kinds": [{
    "kind": "short_response",
    "suggested": true,
    "target": { "min": 60, "max": 100 },   // essay: max is null
    "maxWords": 300,
    "state": "ready",                       // preparing | ready | unavailable, per kind
    "question": { "id": "…", "text": "…" }, // null unless ready
    "text": { "id": "…", "draft": "…", "revision": 7, "questionText": "…",
              "reviews": [] },                    // all reviews of the unfinished text; text is null when none
    "newQuestionsLeft": null                        // own lesson: 0–2
  }],
  "history": [{ "textId": "…", "kind": "essay", "updatedAt": "…", "latestScore": 6 }],
  "consent": { "agreed": false, "noticeVersion": "2026-12-1", "provider": "openai" },
  "reviews": { "enabled": true, "perDay": 4, "left": 4, "resetsAt": "2026-12-27T00:00:00+07:00",
               "blockedBy": null },          // null | reviews | calls; perDay is the account's own limit
  "autosaveDelayMs": 2000
}
```

`GET /videos/{videoId}/quiz` gains `writingEnabled: boolean` (research R12).
`PUT /videos/{videoId}/tab` also accepts `writing`.
The `/me/settings` update also accepts `writingKind` and `writingHideAnswers`.

### `PUT /videos/{videoId}/writing/draft`

Body `{ kind, questionId, draft, baseRevision }` → `200 { textId, revision, savedAt,
changedElsewhere }`.

- Creates the unfinished text on the first save. `questionId` may be a replaced question of this
  lesson and kind; the text then keeps that question.
- The last save wins. `changedElsewhere` is true when `baseRevision` was not the current one.
- Errors: `404`, `409 writing_off`, `413 draft_too_long`, `422 kind_not_offered`.

### `POST /videos/{videoId}/writing/{kind}/new-question`

Own lessons only. `202`. Errors: `409 not_own_lesson`, `409 limit_reached`, `409 already_preparing`.

## Texts

| Route | Result |
|---|---|
| `GET /writing/texts?page=` | `{ items: [{ id, lessonTitle, videoId, kind, questionText, updatedAt, latestScore, canReview }], page, total }` |
| `GET /writing/texts/{id}` | text with `questionText`, `draft`, `revision`, and all reviews, oldest first |
| `PUT /writing/texts/{id}/draft` | same answer as the lesson draft route; for a text already there, also when the lesson is gone |
| `DELETE /writing/texts/{id}` | `204`. Removes versions, scores and feedback. Gives no review back |
| `POST /writing/texts/{id}/close` | `204`. The next save creates a new text |

## Reviews

### `POST /writing/texts/{id}/reviews`

Body `{ draft }` (saved in the same transaction). Answer: `202` with a `Review` in `running`, or
`200` with `not_scored` (decided by code, nothing sent, no review used).

Checks, in this order; the first that fails answers:

| Code | Status | Meaning |
|---|---|---|
| `writing_off` / `review_off` | 409 | switched off |
| `lesson_unavailable` | 409 | removed or no access |
| `consent_required` | 409 | no valid agreement; body has `noticeVersion`, `provider` |
| `review_running` | 409 | one at a time per text |
| `unchanged_text` | 409 | same as the last scored or unscorable version |
| `text_too_long` | 422 | over `maxWords` |
| `daily_limit` | 409 | body has `resetsAt`. Checked after the code cases, which are free |
| `call_limit` | 409 | no AI call left today (spec 013); body has `resetsAt` |

### `GET /writing/reviews/{id}`

```jsonc
{
  "id": "…", "number": 1,
  "state": "done",                 // running | done | not_scored | failed
  "reason": null,                  // see data-model; not_scored carries no other feedback
  "wordCount": 84, "countedWords": 84, "minimumWords": null,
  "score": 75,                     // short: 0–100; essay: 6
  "label": "good",                 // short only: practise_more | fair | good
  "range": null,                   // essay: { "from": 5.5, "to": 6.5 }
  "writtenText": "Yesterday I go to the library.",   // the version as the learner wrote it
  "criteria": [{ "n": 1, "level": 4, "max": 5, "limited": false, "reason": "…" }],   // n = 1–4
  "strength": { "text": "…", "quote": "…" },
  "mistakes": [{ "n": 1, "quote": "go", "correction": "went", "kind": "tense", "hint": "…",
                 "range": { "start": 12, "end": 14 } }],   // null = listed without a mark
  "suggestions": [{ "n": 1, "kind": "collocation", "quote": "…", "better": "…", "reason": "…" }],
  "progress": null,                // rewrites: what was fixed and what still repeats
  "nextStep": "…",
  "overTarget": false,
  "firstScore": 75, "latestScore": 75
}
```

`range` counts characters of `writtenText`. Corrections are always sent; hiding them is a setting of the
web app. `level` is the level after the short-text limit; `limited` is true when the limit lowered it.

`kind` of a mistake: `verb_form`, `tense`, `agreement`, `article`, `preposition`, `word_choice`,
`word_order`, `missing_word`, `spelling`, `punctuation`, `linking`, `answer`, `clarity`.
`kind` of a suggestion: `collocation`, `phrasing`.

## Agreement and reports

| Route | Body | Result |
|---|---|---|
| `GET /writing/consent` | | `{ agreed, agreedAt, noticeVersion, provider }` |
| `POST /writing/consent` | `{ noticeVersion }` | `200`; `409 notice_changed` for an old version |
| `DELETE /writing/consent` | | `204` |
| `POST /writing/reviews/{id}/comment-reports` | `{ item }` | `204`; repeat changes nothing. The server copies the comment and, when it has a quote, the sentence. `next_step` and a level-0 reason have no sentence |
| `POST /writing/questions/{questionId}/reports` | `{ reason, note? }` | `204`; library lessons only, else `409 not_reportable` |

## Existing routes that change

- `POST /activity`: `kind` also accepts `writing`.
- `GET /home/next`: `more.exercise` may be `writing` (never when `dictation=false`, never `main`).
- `DELETE /videos/{id}`: also deletes the owner's texts on it (FR-041).
