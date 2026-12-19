# Contract delta: Ingest API (worker ↔ api)

## Job type `enrich_sentences` (research R7)

Claimed by devices that may claim library jobs (`serves_library` device or the shared worker,
spec 004 R11). Counts toward the daily worker cap like every claim.

### Claim envelope (`GET /ingest/jobs/next?types=…,enrich_sentences`)
```json
{ "id": "…", "type": "enrich_sentences",
  "payload": { "sentences": [ { "segmentId": "…", "text": "So we went there." } ] } }
```
Built at claim time from active rows with `enrich_pending = true` (≤ 500 sentences per job; more
stay pending for the next job). No account data, no word timings, no audio.

### Result (`POST /ingest/jobs/{id}/result`)
```json
{ "sentences": [ { "segmentId": "…", "translationVi": "…|null",
                   "vocab": [ { "type": "word", "text": "…", "lemma": "…", "wordFrom": 0,
                                "wordTo": 0, "pos": "…", "meaningEn": "…", "meaningVi": "…",
                                "cefr": "B1|null" } ] } ] }
```
Rules: payload ≤ 2 MB; vocab items checked with the existing `recheckVocabItems` word-range rule
against the sentence text sent in the claim; items that fail are dropped (Principle II).
Written only when the row is still active and its text equals the text sent; then
`enrich_pending = false`. Unknown or retired `segmentId` → ignored. Idempotent.

### Fail
Existing `POST /ingest/jobs/{id}/fail`. Rows stay `enrich_pending`; a later save or the operator
can queue a new job.

## Worker

`runner.py` `JOB_TYPES += "enrich_sentences"`; `_build_enrich_result` uses
`translate_sentences` and the vocabulary step of `lesson.py` on the given texts only.
