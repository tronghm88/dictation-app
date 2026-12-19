# Implementation Plan: Moderators and the Lesson Editor

**Branch**: `005-moderator-lesson-editor` | **Date**: 2026-12-19 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/005-moderator-lesson-editor/spec.md`. Delta on
[specs/004-master-library/plan.md](../004-master-library/plan.md) (and through it on the 003,
002 and 001 plans).

## Summary

Inside the existing api, worker, web app and database (no new deployable):

1. **Role**: `users.is_moderator`, set by the admin; read on every request by `loadViewer`, and
   it includes library access (R1). Moderator routes `/moderation/*` and admin routes share one
   `LessonEditorService` (R2).
2. **Timeline editing without losing history**: sentence rows are *retired*, never deleted;
   unchanged sentences keep their row, so completion, attempts, stats, notebook sources and
   reports stay valid (R3). Edited sentences store their own word timings (R4). The same pure
   rules (split, merge, move word, trim, word edit, validation, flags, diff, position mapping)
   live in a new package `@dictation/timeline`, used by the web for instant feedback and undo and
   by the api on save (R5). Whole-list save in one transaction with a version check (R6).
3. **Derived data**: translations and vocabulary of changed sentences are made by a new local
   worker job `enrich_sentences` (R7). Learners' positions move to the matching sentence lazily, when each learner next opens
   the lesson (scoped by `user_id`); a page open during a save reloads on `409 lesson_updated` (R8).
4. **Reports**: `segment_reports` gains status, snapshot and the lesson id; moderators see the
   reporter's name (masked email when there is none), the admin the full email (R9). Needs the
   fast change `20261219-113633-learner-name` (`users.display_name`) merged first.
5. **UI**: one lazy editor chunk with two tabs (Thông tin bài học / Timeline) used by the learner
   app for moderators and by the admin app (R10). Audit rows and a version history with admin
   restore (R11).

Constitution amended to **v6.0.0** in this session with the owner's approval (moderator role,
Principles I and III). Details: [research.md](./research.md).

## Technical Context

**Language/Version**: unchanged — TypeScript (Node.js LTS) for api, web, packages; Python 3.11
for the worker.
**Primary Dependencies**: no new third-party package. New workspace package
`packages/timeline` (pure TypeScript, no dependencies). Web reuses `player-controller`,
`TimeBar`, `DesktopOnly`, react-router `useBlocker`, TanStack Query.
**Storage**: Postgres 16 — `users` +1 column, `videos` +5, `segments` +4 (unique → partial
unique), `lesson_progress` +1, `segment_reports` +9, `audit_events` +1, new table `timeline_versions`, enum values for
`audit_kind`, `job_type`, new enum `segment_report_status` (one migration,
[data-model.md](./data-model.md)). No object-store change.
**Testing**: Vitest/Jest unit for `@dictation/timeline` (test-first); api Jest unit + contract +
integration with Testcontainers (role guard, retire/keep, conflict, atomic save, position
mapping, enrich result, report masking, isolation of retired rows); pytest for the worker
`enrich_sentences` path; Vitest for the editor reducer and pages; Playwright e2e for split,
trim, delete, word edit, conflict and reports. Existing suites stay green.
**Target Platform**: unchanged (VPS with Docker Compose; Mac mini M4 worker; desktop browsers).
The editor is desktop only.
**Project Type**: web application + background worker, monorepo (unchanged).
**Performance Goals**: editor of a 30-minute lesson (~400 sentences, ~5,000 words) opens < 2 s
and scrolls without visible delay (SC-007); a timeline save < 2 s; learner lesson open time
unchanged (< 1 s on 4G).
**Constraints**: no lesson text or audio to any cloud AI (enrichment is local); moderators never
reach admin routes, learners' own lessons, practice data or full emails; word timings only on
editor routes; YouTube audio is never read in the browser (no waveform); job payloads carry no
account data.
**Scale/Scope**: 1–5 moderators, 1–2 admins, library of about 50–300 lessons, 5–30 learners.

No `NEEDS CLARIFICATION` remains. **Verify** items for the first tasks: the full list of code
that reads `segments.word_from/word_to` (R4), and SC-007 on a real 30-minute lesson (R10).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

Constitution **v6.0.0** (amended in this session; owner chose "Approve v6.0.0" on 2026-12-19).
Pre-research against v5.0.0: **FAIL** on Principle I (moderators, who are learners, read other
learners' wrong-answer reports and a masked email) and Principle III (a learner account changes
library lesson content). After the amendment: **PASS** (pre-research) and **PASS** (post-design).

| Principle (v6.0.0) | Gate | Pre | Post-design evidence |
|---|---|---|---|
| I. Privacy and Controlled AI Use | Moderators see library reports with the reporter's name or masked email only; admins may see full emails; no typed answers or practice data; enrichment local | ✅ | `reporterLabel` built on the server, moderator DTO has no email/user id (R9); `enrich_sentences` on the worker (R7); word timings only on editor routes (R4) |
| II. Code Computes, AI Interprets | Timeline rules and flags by code; LLM output validated | ✅ | `@dictation/timeline` (R5); enrich vocab rechecked with `recheckVocabItems` (R7) |
| III. Per-User Isolation | Moderator role set only by admin, checked per request; separate routes; library lessons only; audited; previous sentences kept; cross-learner report listing is the named exception | ✅ | `is_moderator` + `ModeratorGuard` (R1); `/moderation/*` vs `/admin/*` (R2); library-only `where` (R2); `actor_user_id` audit (R11); retire + `timeline_versions` (R3, R11); isolation tests (R13) |
| IV. Test-First | New rules tested first | ✅ | R13 list; `packages/timeline` written test-first |
| V. Simplicity First | No new service or third-party dependency | ✅ | Same api/worker/web; one pure workspace package (Complexity Tracking); jobs table queue; no websockets (409 reload) |
| VI. Resilient, Idempotent Pipeline | Idempotent writes; re-run never destroys edits | ✅ | Enrich result written only to active same-text rows (R7); `storeLessonData` refuses edited lessons (R3) |
| VII. Configuration over Hard-Coding | Thresholds in configuration | ✅ | 7 `EDITOR_*` variables (R12) |
| Workflow: library gate | Library stays private-group only | ✅ | Moderator routes 404 while `LIBRARY_ENABLED=false` (R2) |
| Workflow: human approval | Principles I and III changed; production migration | ✅ | Owner approved v6.0.0 on 2026-12-19 (review the diff before commit); migration approval in quickstart §1 |

Changes from the spec found during planning (spec not changed; recorded here):

| Change | Reason |
|---|---|
| Moderator editing is off while `LIBRARY_ENABLED=false`; the admin can still edit | Moderators edit only what learners can see (R2) |
| Lessons with an edited timeline are not re-segmented by a worker re-run | Protects moderator work (R3, Principle VI) |
| The info section also has a conflict check | Same no-silent-loss rule as the timeline (R6) |
| `PUT /admin/library/{id}/meta` (spec 004) is removed; the admin lesson page links to the editor's Info tab | One endpoint and one UI for the same fields (analyze D1, owner chose B) |
| Lesson titles are stored in the audit detail | Spec US3 #1 asks for old and new values; titles are lesson metadata, not learner data (R11) |

## Project Structure

### Documentation (this feature)

```text
specs/005-moderator-lesson-editor/
├── spec.md
├── plan.md                     # this file
├── research.md                 # Phase 0 (R1–R13)
├── data-model.md               # Phase 1 (delta)
├── quickstart.md               # Phase 1
├── contracts/
│   ├── editor-api.md           # role, editor, history/restore, reports, learner and admin-users deltas
│   ├── ingest-api-delta.md     # enrich_sentences job
│   └── ui-text.md              # routes and Vietnamese UI text
├── checklists/requirements.md
└── tasks.md                    # Phase 2 (/speckit-tasks)
```

### Source Code (files touched or added)

```text
packages/timeline/                         # NEW pure package (R5)
└── src/{operations,validate,flags,diff,position,index}.ts (+ tests)

packages/contracts/
├── openapi.yaml                           # editor-api.md
└── src/generated/                         # regenerated

apps/api/
├── prisma/schema.prisma                   # data-model delta
├── prisma/migrations/<ts>_moderator_lesson_editor/
└── src/
    ├── common/config/config.ts            # EDITOR_* (R12)
    ├── common/db/lesson-access.ts         # Viewer.isModerator; libraryAccess includes the role
    ├── common/db/active-segments.ts       # NEW activeSegmentWhere / SQL (R3)
    ├── auth/email.ts                      # + maskEmailForModerator (R9)
    ├── auth/moderator.guard.ts            # NEW (R1)
    ├── me/role.controller.ts              # NEW GET /me/role
    ├── lesson-editor/                     # NEW module (R2, R6, R8, R11)
    │   ├── lesson-editor.service.ts       # load, saveInfo, saveTimeline, history, restore
    │   ├── timeline-writer.ts             # diff → retire/insert, idx rewrite, positions, enrich flag
    │   ├── reports.service.ts             # list, count, status
    │   ├── moderation.controller.ts       # /moderation/*
    │   └── admin-editor.controller.ts     # /admin/library/:id/editor*, /admin/reports*
    ├── admin/admin-users.*                # moderator action, filter, column
    ├── admin/admin-library.*              # remove PUT :id/meta and setMeta (rules move to saveInfo); active sentences in detail
    ├── admin/admin-suggestions.service.ts # copy active sentences only
    ├── lessons/lessons.service.ts         # active sentences; timelineVersion; report snapshot
    ├── practice/practice.service.ts       # retired → 409 lesson_updated; active counts
    ├── stats/stats.service.ts             # practise-again list: active sentences only
    ├── ingest/store-lesson-data.ts        # refuse edited lessons (R3)
    ├── ingest/ingest.service.ts           # enrich_sentences result (R7)
    ├── jobs/jobs.service.ts               # enrich_sentences claim payload at claim time
    └── audit/audit.service.ts             # new kinds, actor_user_id, detail builders

apps/worker/src/worker/
├── runner.py                              # enrich_sentences job type
├── api_client.py                          # post enrich result
└── models/ingest.py                       # EnrichSentences models

apps/web/src/
├── features/lesson-editor/                # NEW lazy chunk: EditorPage, InfoTab, TimelineTab,
│                                          # SentenceList, SentenceRowEditor, ZoomTimeBar, WordEditor,
│                                          # editorReducer (undo/redo), ReportsPage, api adapters
├── features/lesson/                       # "Sửa bài học" button; 409 lesson_updated reload
├── features/library/                      # tile menu entry + report badge
├── app/role.ts                           # NEW useRole() (outside the lazy editor chunk)
├── app/routes.tsx                         # /videos/:videoId/edit, /moderation/reports
└── admin/                                 # Users moderator column/action; /admin/library/:id/edit; /admin/reports
```

**Structure Decision**: no new deployable. One new pure workspace package shared by api and web,
one new api module (`lesson-editor`), one new web feature folder reused by the admin app.

## Delivery Order (input for /speckit-tasks)

1. **Foundation**: migration + Prisma; config; `@dictation/timeline` (tests first);
   `activeSegmentWhere` in every lesson-content read with the retired-rows isolation test;
   `storeLessonData` guard; OpenAPI regenerated. Verify R4 `word_from/word_to` readers.
2. **US1 (P1) Role**: admin action/filter/column; `loadViewer` + `ModeratorGuard`; `GET
   /me/role`; audit; tests (removed role → 403 next request; library access via role).
3. **US2 (P1) Timeline**: `GET editor`, `PUT timeline` (diff, retire/insert, versions, conflict,
   positions, enrich flag, audit); web Timeline tab (list, flags, zoom bar, split/merge/move/
   trim/delete/word edit, undo/redo, unsaved guard, conflict); `enrich_sentences` in api and
   worker; e2e.
4. **US6 (P3, built with US2) Learners**: `timelineVersion`, `409 lesson_updated`, web reload,
   progress mapping tests.
5. **US3 (P2) Info**: `PUT info` (title + spec 004 meta, conflict); admin meta moved onto it; web
   Info tab.
6. **US4 (P2) Reports**: report snapshot on create; list/count/status; masking; Reports pages;
   badges; open-in-editor.
7. **US5 (P2) Admin**: admin routes and pages reuse the chunk; history and restore.
8. **Docs and E2E**: README env table, `.env.example`, quickstart run, full regression.

## Risks

| Risk | Impact | Mitigation |
|---|---|---|
| A lesson-content read misses `retired_at IS NULL` | Learners see deleted or duplicate sentences | One helper; isolation test that lists every sentence route (R3) |
| A save fails half-way | Mixed old/new sentences | One transaction with row lock; test that injects a failure (SC-003) |
| Lazy position remap reads an old snapshot | A little extra work on the first lesson open after a save | One snapshot read per learner per save; only when the versions differ (R8) |
| A bad moderator save reaches all learners at once (no approval, Q2) | Broken lesson for the group | Validation before save; version history; admin restore; audit |
| Worker down after a save | New sentences without translation for a while | Shown without translation (FR-013a); enrich job waits in the queue |
| Many saves fill the worker's daily cap | Learner jobs wait | One coalesced enrich job per lesson, payload built at claim time (R7) |
| `timeline_versions` snapshots grow | DB size | ~300 KB per save of a 30-min lesson; at library scale acceptable; prune later if needed |
| Masked email still lets a moderator guess the reporter | Small privacy loss in a small group | Accepted by the owner (spec Assumptions); admin can turn the role off |
| Editor too slow for 400 rows | Poor UX | `content-visibility: auto`; detail panel renders one sentence; Verify SC-007 early |

## Complexity Tracking

No constitution violations after amendment 6.0.0. Choices a reviewer might question:

| Choice | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| New workspace package `@dictation/timeline` | Same rules for instant UI feedback and server validation (Principle IV) | Rules only in the api: every drag would need a round trip; two copies would drift |
| Retired sentence rows instead of delete | Attempts, stats, notebook sources and reports reference `segment_id` with cascade (R3) | Delete/replace cascades into practice history (breaks FR-031) |
| `segments.words` jsonb copy for edited sentences | Word edits and later splits need their own timings (R4) | Rewriting `words.data` shifts all raw indexes |
| `timeline_versions.snapshot` | Admin restore (FR-027) | Rebuilding from retired rows is complex and error-prone |
| Coalesced `enrich_sentences` job built at claim time | One job per lesson however many saves (worker cap) | One job per save fills the cap; whole-lesson re-run re-downloads and loses edits |
