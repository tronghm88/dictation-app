# Implementation Plan: Master Library and Per-User Limits

**Branch**: `004-master-library` | **Date**: 2026-12-13 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/004-master-library/spec.md`; also changes the
design of spec 002 (not built yet; updated spec `specs/002-audio-file-dictation/spec.md`).

## Summary

Inside the existing api, worker, web app and database (no new deployable):

1. **Library** = lessons owned by one system `library` account (`users.kind`), so `user_id`
   scoping, ingest upserts and dedupe keep working (R1). One helper `readableVideoWhere` decides
   who may read a lesson: own lessons, library lessons when `LIBRARY_ENABLED` and the learner
   has `library_access`, and lessons moved from the learner (R2). Practice data stays per
   learner. Removal is a soft remove that keeps history (R3); suggestions copy, admin moves
   re-own with "return to learner" (R4). Learners cannot correct library sentences (R5).
2. **Limits**: per-learner daily quota with a ledger and advisory lock (R6); a global daily
   claim cap in `JobsService.claim` (R7); stage, queue position and cancel (R8); length limits
   checked by the worker before download and size/type by the api (R9).
3. **Audio (spec 002)**: learners upload one file through the api to the object store (R10);
   the folder import and admin YouTube links go to the library through a `serves_library`
   device (R11).
4. **Organisation**: categories (table), confirmed level and `text[]` tags on library lessons
   (R13). **Level estimate** with the existing local model on every new lesson, validated by
   code, confirmed by the admin for library lessons (R12).

The library ships **off** (`LIBRARY_ENABLED=false`); constitution amended to **v5.0.0** in this
session with the owner's approval. Details: [research.md](./research.md).

## Technical Context

**Language/Version**: unchanged — TypeScript (Node.js LTS) for api, web, packages; Python 3.11
for the worker.
**Primary Dependencies**: api: + `@aws-sdk/lib-storage` (streaming upload, R10) on top of
spec 002's `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner`; NestJS multipart parsing
with the platform's streaming parser (`busboy`, already a dependency of `@nestjs/platform-
express` via `multer`; no file kept in memory). Worker: no new package (`yt-dlp` metadata,
`ffprobe`, `mlx-lm` already used). Web: no new package.
**Storage**: Postgres 16 — `users` +4 columns, `videos` +9, `jobs` +2 (+2 enum values),
`devices` +1, new tables `lesson_quota_uses`, `worker_day_counts`, `library_categories`,
`library_suggestions`, `level_estimates` (one migration, [data-model.md](./data-model.md)).
Object store (spec 002): + `uploads/` prefix for learner originals; opaque `audio/{uuid}.m4a`.
**Testing**: Jest unit + contract + integration with Testcontainers (api), fake `AudioStore`
and injectable clock; pytest (worker: level metrics, prompt parsing/validation, stage calls,
cap header, length check); Vitest (web); Playwright (e2e: library access, quota, cancel,
upload). Existing suites stay green.
**Target Platform**: unchanged (VPS with Docker Compose; Mac mini M4 worker; desktop browsers
for dictation).
**Project Type**: web application + background worker, monorepo (unchanged).
**Performance Goals**: quota refusal < 2 s (SC-004, one indexed count); lesson list with
filters < 1 s for ~1,000 lessons; level estimate ≤ 2 min per 30-minute lesson on the Mac mini
(SC-014, spike R12); lesson open time unchanged (< 1 s on 4G).
**Constraints**: no transcript or audio to any cloud AI (level estimate is local); admin sees
lesson content only of library, suggested or to-be-moved lessons and never learner practice
data; job payloads carry no account data; Supabase free tier 1 GB / egress limits; one home IP
for YouTube downloads (cap 50/day).
**Scale/Scope**: private group of about 5–30 learners; library of about 50–300 lessons; 1–2
admins; 1 worker machine.

No `NEEDS CLARIFICATION` remains. Two **Verify** items are the first spike tasks: streaming
upload and `CopyObject` on the Supabase S3 endpoint (R10), and time/memory of the level prompt
on the Mac mini (R12).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

Constitution **v5.0.0** (amended in this planning session; owner chose "Approve v5.0.0" on
2026-12-13). Pre-research against v4.0.0: **FAIL** on Principle I ("no sharing"), III ("admins
never see learning content"), V (store for owner audio only), VI (idempotency key wording) and
the Scope constraint ("no content sharing between users"). After the amendment: **PASS**
(pre-research) and **PASS** (post-design).

| Principle (v5.0.0) | Gate | Pre | Post-design evidence |
|---|---|---|---|
| I. Privacy and Controlled AI Use | Lesson content shared only through the admin-curated library to learners with access; learner data private; audio in the private store playable only by readers of the lesson; no audio/transcript to cloud AI | ✅ | `readableVideoWhere` (R2) for every read incl. `GET /videos/{id}/audio`; level estimate local (R12); learner uploads only via api, no store credentials in the browser (R10); data note updated (`ui-text.md`) |
| II. Code Computes, AI Interprets | Numbers by code; LLM output validated; inputs and prompt version stored | ✅ | `level_metrics.py` computes speed/length/unclear share; schema + `hardWords` check in worker and api; `promptVersion`, `model`, `metrics` stored; admin confirms library levels; learners see "AI estimate" label (FR-043) |
| III. Per-User Isolation | `user_id` on learner tables; library content in the library account; admins see library/suggested/moved lesson content only, never practice data | ✅ | New learner tables carry `user_id` (`lesson_quota_uses`, `library_suggestions`); `worker_day_counts`, `library_categories` are system tables without content; admin DTOs have counts only (`learnersStarted`), masked emails; isolation tests (R16) |
| IV. Test-First | New logic tested first | ✅ | R16 list: access, quota races and day boundary, cap, cancel race, copy/move/return, level metrics and validation, upload refusals |
| V. Simplicity First | No new service; store use extended by v5.0.0 | ✅ | Same api/worker/web; queue stays the `jobs` table; polling instead of websockets; `text[]` tags; one new api package (`lib-storage`, same SDK family) |
| VI. Resilient, Idempotent Pipeline | Idempotent by `(owning account, source identity)`; pull model | ✅ | Library rows keyed by the library account's `user_id`; cancel and claim race-safe (`FOR UPDATE`); folder import still push over ingest (002 R1); stage calls best effort |
| VII. Configuration over Hard-Coding | Limits in configuration | ✅ | 11 env variables (R15), sent to the worker in payloads |
| Workflow: phase B / sharing gate | Library ships off; opened to a private group by the operator; public only after legal advice | ✅ | `LIBRARY_ENABLED=false` default; quickstart §7 |
| Workflow: human approval | Principles I and III changed; production migration | ✅ | Owner approved the amendment on 2026-12-13 (review the diff before commit); migration approval in quickstart §1 |

Changes from the spec found during planning (spec updated where marked):

| Change | Reason |
|---|---|
| YouTube length is checked by the worker before download, never at add time (FR-025, SC-005 updated) | The app reads no YouTube metadata when a link is added (R9) |
| Invalid configuration stops start-up instead of falling back (FR-030 updated) | Existing config rule; a wrong limit is never used silently (R15) |
| Learners cannot correct library sentences (FR-030a added) | Owner decision in this session (R5) |
| Library YouTube links and re-estimates are prepared only by a `serves_library` device or the shared worker | A normal device claims only its own account's jobs (R11) |
| The worker's own `dailyVideoLimit` stays as a machine safety (default 50) | Protects the home IP against YouTube rate limits; the api cap is the one learners see (R7) |

## Project Structure

### Documentation (this feature)

```text
specs/004-master-library/
├── spec.md
├── plan.md                     # this file
├── research.md                 # Phase 0 (R1–R16)
├── data-model.md               # Phase 1 (delta)
├── quickstart.md               # Phase 1
├── contracts/
│   ├── public-api-delta.md     # Video fields, filters, limits, upload, cancel, suggest
│   ├── admin-api-delta.md      # users (access, quota, lessons), library, categories, tags, suggestions
│   ├── ingest-api-delta.md     # job types, cap header, stage, fail codes, upload URL, level estimate
│   ├── setup-cli.md            # device:library, level:eval, seed:user, worker commands
│   └── ui-text.md              # routes and Vietnamese UI text, data-note sentence
├── checklists/requirements.md
└── tasks.md                    # Phase 2 (/speckit-tasks)
```

### Source Code (files touched or added)

```text
packages/contracts/
├── openapi.yaml                         # public + admin deltas
├── schemas/level-estimate.json          # NEW (worker ↔ api)
└── src/generated/                       # regenerated

apps/api/
├── package.json                         # + device:library, level:eval; + @aws-sdk/lib-storage
├── prisma/schema.prisma                 # kinds, columns, 5 tables (data-model)
├── prisma/migrations/<ts>_master_library/
└── src/
    ├── common/config/config.ts          # R15 variables; remove worker.dailyVideoLimit
    ├── common/db/lesson-access.ts       # NEW readableVideoWhere (R2)
    ├── common/time/quota-day.ts         # NEW day boundary in QUOTA_TIME_ZONE
    ├── auth/auth.service.ts             # refuse kind=library
    ├── auth/seed-user.ts                # refuse library email
    ├── audio/audio-store.ts             # (002) + uploadStream, copy
    ├── videos/videos.service.ts         # quota, list filters/labels, progress, cancel, suggest
    ├── videos/audio-upload.controller.ts# NEW POST /videos/audio (stream, magic bytes, hash)
    ├── videos/quota.service.ts          # NEW ledger, release
    ├── videos/magic-bytes.ts            # NEW
    ├── library/                         # NEW module (learner side): filters, me/limits
    ├── lessons/lessons.service.ts       # readable vs own segment; library read-only
    ├── practice/practice.service.ts     # readableVideoWhere
    ├── notebook/notebook.service.ts     # readableVideoWhere; removed-lesson source
    ├── jobs/jobs.service.ts             # cap counter, serves_library claim, new types, queue position
    ├── ingest/ingest.controller.ts      # stage, fail code, audio-upload-url, estimate result
    ├── ingest/ingest.service.ts         # payload limits/levelEstimate; release quota; estimate check
    ├── ingest/level-estimate-check.ts   # NEW
    ├── devices/device-library.ts        # NEW CLI
    ├── admin/admin-users.*              # access, quota, user lessons
    ├── admin/admin-library.*            # NEW list, add link, meta, estimate, move, remove/return
    ├── admin/admin-categories.*         # NEW
    ├── admin/admin-suggestions.*        # NEW approve (copy) / reject
    └── scripts/level-eval.ts            # NEW

apps/worker/src/worker/
├── config.py                            # dailyVideoLimit default 50
├── runner.py                            # cap header; stage calls; new job types
├── api_client.py                        # stage, fail code, upload URL, cap header
├── pipeline/download.py                 # metadata length check before download
├── pipeline/level_metrics.py            # NEW (code)
├── pipeline/level.py                    # NEW prompt level-v1, validation, median of runs
└── import_audio.py                      # (002) library device message; level per file

apps/web/src/
├── features/videos/                     # list labels, filters, progress, cancel, quota line, add tabs, upload
├── features/lessons/                    # read-only library sentences, suggest, estimated level
├── features/notebook/                   # removed-lesson source
└── admin/                               # Library, Categories, Suggestions pages; Users columns
```

**Structure Decision**: no new deployable or package. One learner-side api module
(`src/library/`), three admin back-end areas beside 003's admin module, and new admin pages in
the existing lazy admin chunk. Spec 002's planned files gain the changes in research R14.

## Delivery Order (input for /speckit-tasks)

Spec 002 and 004 are delivered together on this branch, because the library changes 002's
design:

1. **Spikes**: 002 T001 (Supabase S3 presign) + R10 streaming upload and `CopyObject`; R12 level
   prompt time/memory; T013 (choose `llmModel`) if still open.
2. **Foundation**: migration (002 audio columns + 004 delta); config (R15); `lesson-access.ts`
   with isolation tests first; library account rules (login, seed, admin list); OpenAPI and
   schemas regenerated.
3. **004 US2 (P1) Limits**: tests first (quota race, day boundary, release, cap, cancel race);
   quota ledger; cap in claim; stage/fail code/position; YouTube length check in the worker;
   web list progress, cancel, quota line.
4. **002 US1 (P1) Folder import to library** + **004 US1 (P1) Library practice**: `serves_library`,
   `device:library`; ingest audio endpoints (002) writing to the library; admin YouTube links;
   `readableVideoWhere` in lessons/practice/notebook/audio URL; read-only library sentences;
   "Library/Mine" labels; `LIBRARY_ENABLED`.
5. **002 US2–US4 (P1–P3)**: audio player adapter, placeholder, list, learning features (002 plan).
6. **004 US3 (P2) Access** and **US6 (P2) Organise**: admin users columns/actions; categories,
   meta, tags, learner filters.
7. **002 US5 (P2) Learner upload**: upload controller (stream, magic bytes, hash, duplicate),
   `transcribe_audio` job, worker path, playback copy, original delete; web upload tab.
8. **004 US4 (P2) Suggestions**: suggest, admin list/detail, approve (copy incl. audio), reject,
   auto-reject.
9. **004 US5 (P3) Remove / move / return**: soft remove, move, return; notebook "removed" source.
10. **004 US7 (P3) Level estimate**: metrics and prompt in the worker (tests first), api check,
    admin suggestion/confirm UI, learner "Estimated level", re-estimate job, `level:eval`.
11. **Docs and E2E**: README env tables, `.env.example`, data-note version bump, quickstart run,
    Playwright flows, full regression.

## Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Library shared beyond a private group before legal advice | Copyright exposure for podcasts/listening tests | `LIBRARY_ENABLED=false` default; per-learner access; quickstart §7; constitution gate |
| A missed read path leaks a lesson to a learner without access | Content and privacy leak | One helper (R2); isolation test on every learner read route; code review checklist item |
| 50 YouTube downloads/day from one home IP | YouTube blocks or throttles the IP | Worker keeps `dailyVideoLimit` and the random delay; the operator can lower the cap |
| Supabase free tier fills up (1 GB) | Uploads refused ("Uploads are not possible right now") | 30-min/50 MB learner limits; originals deleted after preparation; quickstart §5 check |
| Small local model gives unstable or wrong levels | Wrong level labels | Admin confirms library levels; learners see "AI estimate"; `level:eval` gate (SC-011/012) before trusting; prompt version stored for re-runs |
| Level prompt too slow on long transcripts | Longer preparation | `LEVEL_ESTIMATE_MAX_WORDS` sample; spike measures; switch off with `LEVEL_ESTIMATE_ENABLED=false` |
| Large admin import blocks learners for a day | Learners wait | Owner decision: admin imports at low-traffic time; learners see position and cap note |
| Soft-removed lesson rows grow | Small DB growth | Text only; acceptable at this scale |
| 002 tasks (66) out of date | Rework or wrong build | Regenerate tasks for 002+004 from this plan before implementing |

## Complexity Tracking

No constitution violations after amendment 5.0.0. Choices a reviewer might question:

| Choice | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| System `library` account in `users` | Library content needs an owner for `user_id` scoping, FKs, jobs and upserts | NULL `user_id` touches every query and constraint (R1) |
| Soft remove (`removed_at`) for library lessons | Keep learners' history and notebook text (clarification Q2) | Hard delete cascades into attempts and notebook entries (R3) |
| Quota ledger table | Slot release on fail/cancel; counting survives deletion | Counting `videos` rows loses deleted lessons (R6) |
| Upload through the api (stream) | All checks before storing; no bucket CORS; no credentials or URLs in the browser | Presigned browser PUT checks the file only after it is stored (R10) |
| `level_estimates` history table | SC-011/SC-012 need past estimates | Only the latest in `videos.level_estimate` cannot show repeat agreement |
