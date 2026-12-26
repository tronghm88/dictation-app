# API contract: Learner home page

Source of truth after implementation: `packages/contracts/openapi.yaml`. All routes need a learner
access token and return only the caller's data. Errors are problem details, as elsewhere.

## `GET /streak` (changed)

```json
{
  "today": "2026-12-29", "dayCount": 42, "fire": 77, "todayQualified": false, "missedDays": 0,
  "todayActiveMinutes": 6, "minActiveMinutes": 10, "minLessons": 1,
  "goalMinutes": 30, "goalChoices": [15, 30, 45], "welcomeAfterMissedDays": 3,
  "week": [{ "date": "2026-12-28", "qualified": true }],
  "heatmap": []
}
```

`week` has the 7 days Monday to Sunday. `heatmap` is unchanged except that `qualified` follows the
new rule. **Removed**: `current`, `longest`.

## `GET /home?dictation=true|false` (new)

`dictation` is required. Send `false` on a phone.

```json
{
  "newLearner": false, "preparing": false,
  "main": { "videoId": "…", "title": "…", "youtubeId": "…", "source": "youtube",
            "exercise": "dictation", "done": 11, "total": 40 },
  "more": null,
  "waitingDictation": null,
  "cardsDue": 8
}
```

`main`, `more` and `waitingDictation` may be null. With `dictation=false`: `more` is null and no
suggestion has `exercise: "dictation"`. `waitingDictation` is `{videoId, title, youtubeId,
source}` and is null when `dictation=true`.

## `GET /home/week` (new)

```json
{
  "thisWeek": { "sentencesDone": 24, "accuracy": 0.86, "cardsReviewed": 30 },
  "lastWeek": { "sentencesDone": 18, "accuracy": null, "cardsReviewed": 0 }
}
```

Both cover Monday up to the same weekday as today. `accuracy` is null without a checked sentence.

## `POST /home/events` (new)

Body `{ "event": "visit" | "exercise" }` → `204`. Adds 1 to the daily total. Over 120 calls per
hour and account → `429`; the web ignores any error.

## `GET|PATCH /me/settings` (changed)

Adds `dailyGoalMinutes` to the response and, optionally, to the patch body. A value that is not a
configured choice → `400`.
