# Implementation Plan: Audio File Dictation Lessons

**Branch**: `002-audio-file-dictation` | **Date**: 2026-12-12 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/002-audio-file-dictation/spec.md`
(+ plan prompt in `spectask-prompts.md`)

## Summary

The owner runs `worker import-audio <folder>` on the Mac mini. For each new audio file, the
worker:
1. takes its SHA-256 fingerprint;
2. runs the existing local lesson pipeline (transcribe, align, split, proper nouns, translation,
   vocabulary);
3. converts the file to a small M4A (AAC mono 64 kbit/s);
4. uploads it to a private S3-compatible bucket (Supabase Storage) through a presigned URL from
   the api;
5. stores the lesson through a new ingest endpoint.

Audio lessons are rows in the existing `videos` table with `source = audio`, so practice, hints,
notebook, stats, streak and reports work without change. The web app plays them through an
`HTMLAudioElement` adapter of the existing `PlayerLike` interface. A placeholder image replaces
the YouTube iframe. Only the api holds storage credentials. The browser gets short-lived
presigned GET links from `GET /videos/{id}/audio`. Details: [research.md](./research.md).

## Technical Context

**Language/Version**: unchanged — TypeScript (Node.js LTS) for api, web and packages; Python 3.11
for the worker.
**Primary Dependencies**: new in api: `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner`
(S3 protocol, research R3). Worker: no new Python package; it uses `ffprobe`/`ffmpeg` (already
installed) and `httpx` for the upload. Web: no new package.
**Storage**: Postgres 16 (lesson data; `videos` gets `source` + `audio_*` columns), plus one private
S3-compatible bucket for owner audio only (Supabase Storage free tier: 1 GB storage, 5 GB +
5 GB egress per month).
**Testing**: pytest (worker: scan, fingerprint, CLI, summary, upload client with `respx`);
Jest + Testcontainers (api: ingest audio endpoints, delete, audio URL, isolation), with the
`AudioStore` interface faked in tests; Vitest (web: audio adapter with a fake media element,
`usePlayer` source switch, placeholder); Playwright (e2e: audio lesson with a local fixture file
served by a fake store); contract tests on the new JSON Schemas.
**Target Platform**: unchanged (VPS for api/web, Mac mini M4 for the worker, desktop Chrome,
Safari and Firefox for dictation).
**Project Type**: web application + background worker, in a monorepo (unchanged).
**Performance Goals**: a 10-minute audio lesson opens in < 1 s on 4G, and the first sentence plays in
< 2 s (SC-004); the M4A file has `+faststart`, and the browser reads it with Range requests.
**Constraints**: audio and transcripts never go to an AI service; the original files are never
changed; storage credentials only in the api environment; links expire (`audio.urlTtlS` 1800 s);
the free-tier space and egress limits apply.
**Scale/Scope**: 1 learner; folders of about 10–100 files, up to 90 minutes each; about 35 h of audio
fits in 1 GB.

No `NEEDS CLARIFICATION` remains. The **Verify** items in research (presigned PUT/GET on the
Supabase S3 gateway with the chosen SDK version; whether free-project pausing affects storage)
are the first spike task.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

Constitution v3.0.0. Result: **PASS** (pre-research) and **PASS** (post-design).

| Principle | Gate | Pre | Post-design evidence |
|---|---|---|---|
| I. Privacy and Controlled AI Use | Owner audio only in one private store; owner-only playback through short-lived links; web holds no storage credentials; the store does no AI processing; delete with the lesson; lesson data built locally; YouTube rules unchanged | ✅ | R3: credentials only in the api; presigned PUT (15 min) for the worker and GET (30 min) for the browser; bucket private; R8 delete object before row; R11 language check runs locally; work folder deleted in `finally`; `ingest-audio-api.md` "Rules the worker must follow" |
| II. Code Computes, AI Interprets | No new AI use | ✅ | The same pipeline, the same vocabulary re-check in the api (`recheckVocabItems`) |
| III. Per-User Isolation | `user_id` on the new rows; device token limited to `/ingest/*`; worker data untrusted | ✅ | New endpoints under `/api/ingest/audio-lessons/*` with the existing guards; `HeadObject` checks size and type; object key contains `user_id`; `GET /videos/{id}/audio` and `DELETE` scoped by `user_id`, `404` for others |
| IV. Test-First for Learning Logic | Grading and ladder unchanged; new logic tested first | ✅ | No change to `packages/grading`; tasks will put tests first for fingerprint/scan, lookup/PUT idempotency, the audio adapter on top of the existing controller tests, and the SC-005 replay of US2/US3 scenarios on an audio lesson |
| V. Simplicity First | No new service; the store is allowed by 3.0.0 | ✅ | No new deployable; one table extended (R6), not a new table; two AWS SDK packages in the api only; no CDN or transcoding service |
| VI. Resilient, Idempotent Pipeline | Idempotent by `(user_id, source identity)`; no inbound port; no direct DB writes; learning independent of the worker | ✅ | `UNIQUE (user_id, audio_sha256)`; PUT is a no-op for an existing lesson; deterministic object key; resume through `lookup`. The import pushes through the ingest API instead of pulling jobs: no inbound port and no DB access, which is what the rule protects (R1) |
| VII. Configuration over Hard-Coding | Limits and formats in configuration | ✅ | `audio.maxDurationS`, `maxBytes`, `urlTtlS`, `uploadUrlTtlS` (api); `audioExtensions`, `audioBitrateKbps`, `audioChannels`, `audioLanguageCheck` (worker) |
| Workflow gates | Human approval for the production migration; spec traceability | ✅ | quickstart §2; the spec builds on spec 001 IDs (FR-020..FR-025a, FR-045a) |

Changes from the spec found during planning (not constitution violations):

| Change | Reason |
|---|---|
| The spec assumed "the maximum lesson length uses the same value as for YouTube videos"; there is no YouTube maximum. A new setting `audio.maxDurationS` (90 min) is added | R7; spec Assumptions updated |
| Playback file is AAC mono 64 kbit/s M4A, not the original | R4: fits about 2× more in the free tier; accurate seeking for sentence stops (SC-007) |
| `DELETE /videos/{id}` works for audio lessons only | FR-027 needs it; deleting YouTube lessons is not requested |
| Language check before transcription | Spec edge case "not English"; the transcriber forces English (R11) |

## Project Structure

### Documentation (this feature)

```text
specs/002-audio-file-dictation/
├── spec.md
├── spectask-prompts.md
├── plan.md                         # this file
├── research.md                     # Phase 0
├── data-model.md                   # Phase 1 (delta on spec 001)
├── quickstart.md                   # Phase 1
├── contracts/
│   ├── ingest-audio-api.md         # worker ↔ api: lookup, upload-url, PUT lesson
│   ├── public-api-delta.md         # web ↔ api: Video.source, GET audio URL, DELETE
│   └── import-audio-cli.md         # the command: arguments, output, exit codes
├── checklists/requirements.md
└── tasks.md                        # Phase 2 (/speckit-tasks)
```

### Source Code (files touched or added)

```text
packages/contracts/
├── openapi.yaml                    # Video.source, youtubeId nullable, /videos/{id}/audio, DELETE
├── schemas/ingest.schema.json      # AudioLookup*, AudioUploadUrl*, AudioLessonIn
└── src/generated/                  # regenerated

apps/api/
├── prisma/schema.prisma            # LessonSource enum; Video.source, audio_* columns; unique + check
├── prisma/migrations/<ts>_audio_lessons/
└── src/
    ├── audio/                      # NEW module
    │   ├── audio-store.ts          # AudioStore interface: presignPut, presignGet, head, delete
    │   ├── s3-audio-store.ts       # S3 adapter (AWS SDK v3); fallback adapter only if the spike needs it
    │   ├── audio.config.ts         # env parsing; "not configured" → 503
    │   └── audio.module.ts
    ├── ingest/
    │   ├── ingest.service.ts       # extract storeLessonData(tx, videoId, result) from storeResult
    │   ├── audio-ingest.controller.ts   # NEW: lookup, upload-url, PUT {sha256}
    │   └── audio-ingest.service.ts      # NEW
    ├── videos/
    │   ├── videos.service.ts       # VideoDto.source, youtubeId nullable; delete(); audioUrl()
    │   └── videos.controller.ts    # GET :id/audio, DELETE :id
    └── common/config/config.ts     # audio.* defaults

apps/worker/src/worker/
├── cli.py                          # import-audio sub-command
├── lesson.py                       # NEW: build_lesson(audio_path, duration, title, settings, steps) — moved from Runner._build_result
├── runner.py                       # run-once calls lesson.build_lesson after download
├── importer.py                     # NEW: scan, fingerprint, lookup, per-file loop, summary, exit code
├── api_client.py                   # audio_lookup, audio_upload_url, upload_file, put_audio_lesson
├── pipeline/convert.py             # NEW: ffprobe duration; to 16 kHz WAV; to AAC M4A
├── pipeline/transcribe.py          # detect_language() for R11
└── config.py                       # audio* settings

apps/web/
├── public/audio-placeholder.svg    # NEW
└── src/
    ├── player/audio.ts             # NEW: createAudioPlayer(url) → PlayerLike
    ├── player/usePlayer.ts         # source-aware (youtube | audio), URL refresh on error
    ├── features/lesson/LessonPage.tsx   # placeholder in playerWrap; messages per source
    ├── features/lesson/lessonModel.ts   # source, nullable youtubeId
    └── features/videos/VideoListPage.tsx # placeholder thumbnail, "Audio" badge, delete action
```

**Structure Decision**: no new deployable or package. The storage code is one new module in the
api (`src/audio/`), the import is one new worker module, and playback is one new web adapter.
Each sits beside the code it extends.

## Delivery Order (input for /speckit-tasks)

1. **Spike (Verify)**: presigned PUT and GET against the Supabase S3 endpoint with the chosen
   AWS SDK version; seek accuracy of the converted M4A in Chrome, Safari and Firefox; whether
   free-project pausing blocks storage. Record the results in research.md R3/R4/R9.
2. **Foundation**: migration + `VideoDto.source` (YouTube behaviour unchanged, existing tests
   green); contracts; `AudioStore` interface + S3 adapter + fake; refactor
   `storeLessonData` and `build_lesson` with no behaviour change (existing tests must still pass).
3. **US1 (P1) Import**: ingest audio endpoints (tests first: lookup, upload-url, PUT idempotency,
   isolation, size/type checks); worker `convert`, `importer`, CLI, summary and exit codes (tests
   first with fakes); language check.
4. **US2 (P1) Practise**: `GET /videos/{id}/audio`; web audio adapter (tests first with a fake
   media element); `usePlayer` source switch and URL refresh; placeholder on the lesson page;
   run the US2/US3 acceptance scenarios on an audio fixture lesson (SC-005).
5. **US3 (P2) List**: placeholder thumbnail, "Audio" badge, title rules; `DELETE /videos/{id}` and
   the delete action.
6. **US4 (P3) Learning features**: tests only: notebook source link, stats and streak include an
   audio lesson, report input has no audio fields.
7. **Operations**: env vars in the Compose file and `.env.example`, quickstart, README of the
   worker.

## Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Presigned PUT does not work on the Supabase S3 gateway with the SDK version (open issue) | Import blocked | Spike first; fallback adapter using Supabase signed upload/download URLs behind the same `AudioStore` interface |
| The free Supabase project is paused after inactivity | Audio does not play until it is resumed | Verify in spike; document how to resume; switch to another S3-compatible store (for example R2) by configuration |
| 1 GB free storage fills up | New imports fail | 64 kbit/s mono (≈ 35 h per GB); `storage full` per file; `--dry-run` shows the total size first |
| Orphan objects (upload done, lesson PUT never retried) | A little wasted space | Deterministic key, so a retry replaces it; a clean-up command can be added later if needed |
| Long imports block `run-once` (shared run lock) | YouTube videos wait a few hours | Expected for one machine; `run-once` exits with "another run is active" and runs on the next schedule |
| Safari range/seek behaviour on presigned URLs | Sentence stops drift on Safari | Spike measures it on all three browsers; `+faststart`; the stop loop already uses media time |

## Complexity Tracking

No constitution violations. Choices a reviewer might question:

| Choice | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| `AudioStore` interface with one adapter | Tests use a fake; the spike may need a Supabase-native fallback | Calling the SDK directly in services would make the api tests need a real bucket |
| Converting audio before upload | Free-tier size and exact seeking (R4) | Keeping originals: about 2× the space, and VBR MP3 seeks drift |
| Push-style import, not queued jobs | Files are local to the worker; FR-012 | Jobs would point to local paths and count against the daily limit |
