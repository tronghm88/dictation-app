# Contract: ingest API (worker), changes

In `packages/contracts/schemas/ingest.schema.json`, then regenerate the TypeScript types and Python
models. The contract major stays 1: an older worker does not ask for the new job type.

## Job type `create_writing`

`POST /ingest/jobs/next` offers it only while `WRITING_ENABLED=true`, after all other work
(research R3). Payload `CreateWritingPayload`, no account data:

```jsonc
{
  "level": "B1",                       // confirmed level, else estimate, else null
  "kinds": ["short_response", "essay"],// see "Which kinds" below
  "sentences": [{ "idx": 0, "start": 0.0, "end": 2.1, "text": "…" }],
  "avoid": ["…"],                      // earlier question texts of this lesson
  "writing": { "enabled": true, "maxWords": 6000, "maxIdeas": 7 }
}
```

**Which kinds**: offered by the level, without an active question and not yet in
`videos.writing_tried_kinds`, plus `writing_recreate_kinds`.

The payload is built at claim time. No sentences → the job completes and `writing_state` is
`unavailable`.

## What the worker writes (FR-007)

The prompt carries the rules of section 2 of the scoring guide: one clear task, language not harder
than the lesson level, answerable by any adult, no private or painful topic, no single right answer.
A short response asks about an idea of the lesson (two ideas from B1) and not "what happened?". An
essay is on the lesson's general topic, can be answered without the lesson, and uses one of the four
essay forms. Code checks length and copying. A second call of the local model then checks each question
against these rules and drops a failing one.

## Result `CreateWritingResult`

```jsonc
{
  "writing": {
    "promptVersion": "writing-v1",
    "model": "…",
    "ideas": ["…"],                    // ≤ 7, each ≤ 200
    "questions": [{ "kind": "short_response", "text": "…" }]
  }
}
```

The API checks again (research R4) and drops bad items. A kind without a question keeps its old one,
if any. `ready` when at least one offered kind has a question and there is at least one idea, else
`unavailable`. Every asked kind is added to `writing_tried_kinds` and removed from
`writing_recreate_kinds`, with or without a question, so a kind that failed is not asked again by
itself; a new-question request retries it. A repeated result changes nothing. A sentence change since the claim re-queues the job
without counting the attempt, as for quizzes.

## Stage

`JobStageRequest.stage` gains `writing_questions`.

## Failure

After the last attempt the asked kinds are added to `writing_tried_kinds` and removed from
`writing_recreate_kinds`, and `writing_state` is `unavailable` (or stays `ready` if it already has
questions). Nothing else about the lesson changes (FR-008).
