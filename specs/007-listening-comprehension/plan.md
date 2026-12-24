# Implementation Plan: Listening Quiz (listening comprehension)

**Branch**: `007-listening-comprehension` | **Date**: 2026-12-24 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/007-listening-comprehension/spec.md`. Delta on
[specs/006-worker-continuous-import/plan.md](../006-worker-continuous-import/plan.md) (and
through it on the 005, 004, 003, 002 and 001 plans).

## Summary

Inside the existing api, worker, web app and database (no new deployable, no new package):

1. **Worker**: `build_quiz` writes questions with the local model, checks them by code, confirms
   them and drops guessable ones (R1). It runs inside lesson preparation and as a new
   `create_quiz` job (R2).
2. **Api**: quiz tables, a sweeper that queues old lessons (R3), learner try routes that enforce
   the listen limits and never send answers before submit (R5), scores computed on read (R4).
3. **Web**: two tabs on the lesson page, a "listening" player mode with no seeking (R6, R8),
   lesson tile status.
4. **Staff**: a question section in the lesson editor and a quiz group in the Reports view (R11).

Constitution amended to **v7.0.0** for this feature, approved by the owner on 2026-12-24.
Ships with `QUIZ_ENABLED=false`. Details: [research.md](./research.md).

**Go/no-go**: question quality is not proven. A local test showed the model can often answer its
own questions without the audio (R1). The first task group ends with a human review of at least
100 questions; the rest of the build does not depend on the result, **switching the feature on
does**.

## Technical Context

**Language/Version**: unchanged — TypeScript (Node.js LTS) for api, web, packages; Python 3.11
for the worker.
**Primary Dependencies**: no new package. Worker: `mlx-lm` (already used). Web: TanStack Query,
YouTube IFrame API.
**Storage**: Postgres 16 — 5 new tables, `videos` +2 columns, 5 new enums, new values in
`job_type` and `audit_kind`, one migration ([data-model.md](./data-model.md)). No object-store
change.
**Testing**: pytest (fake LLM) for counts, parsing, checks and selection; api Jest unit,
contract and Testcontainers integration (limits under parallel calls, sweeper, scores, answer
leakage); Vitest for the tabs, quiz states and player mode; Playwright for one full try on
desktop and one on a phone viewport. Existing suites stay green.
**Target Platform**: unchanged (VPS with Docker Compose; Mac mini M4 worker; desktop browsers;
phone browsers now also open the lesson page).
**Project Type**: web application + background worker, monorepo (unchanged).
**Performance Goals**: result shown < 2 s after submit (SC-001); quiz tab read < 1 s; quiz
creation ≤ 3 min for a 30-minute lesson (SC-005, **at risk**, not measured at that length).
**Constraints**: no transcript to any external AI; no answer or evidence in any response before
submit; dictation behaviour unchanged; workers stay pull-only; api deployed before worker.
**Scale/Scope**: 118 ready lessons locally today; 5–30 learners; ≤ 10 questions a quiz; 50 jobs
a day.

No `NEEDS CLARIFICATION` remains. **Verify** items for the first tasks: YouTube `onStateChange`
end events with `controls:0` and the click-blocking layer on a real phone (R6); playback start
inside a tap on iOS Safari (R5); answer format of the short check calls (R1).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

Constitution **v7.0.0** (amended in this planning session). Against v6.1.0: **FAIL** on
Principles I and III (question reports, staff editing quiz questions). After the amendment:
pre-research **PASS**, post-design **PASS**.

| Principle | Gate | Pre | Post-design evidence |
|---|---|---|---|
| I. Privacy and Controlled AI Use | Questions built locally; practice data private | ✅ | `build_quiz` on the worker only (R1); tries and scores scoped by `user_id`; staff report DTOs carry no answers |
| II. Code Computes, AI Interprets | Numbers by code; LLM output validated; prompt version stored | ✅ | Counts, shuffling, checks and scores are code; api re-checks and copies evidence from its own sentences; `prompt_version`, `model` stored |
| III. Per-User Isolation | `user_id` on learner tables; moderators only on library; worker data untrusted | ✅ | `quiz_tries`, `quiz_question_reports`, `lesson_tab_uses` carry `user_id`; quiz content has none, like `segments`; staff routes library-only; schema and semantic checks on ingest |
| IV. Test-First | New learning logic tested first | ✅ | R13 |
| V. Simplicity First | No new service or package | ✅ | `jobs` stays the queue; one sweeper like the existing reaper |
| VI. Resilient, Idempotent Pipeline | Pull only; idempotent; learning without the worker | ✅ | `quiz_state` guards "only once"; repeated result is a no-op; dictation never depends on a quiz |
| VII. Configuration over Hard-Coding | Limits and tables configurable | ✅ | R12 |
| Administration UI | MASTER.md, icon + text, AA | ✅ | New editor section and report group use `admin/ui` |
| Workflow: human approval | Production migration | ✅ | quickstart §1 |

## Project Structure

### Documentation (this feature)

```text
specs/007-listening-comprehension/
├── spec.md  plan.md  research.md  data-model.md  quickstart.md
├── contracts/  learner-api.md  staff-api.md  ingest-api-delta.md  ui-text.md
├── checklists/requirements.md
└── tasks.md                    # /speckit-tasks
```

### Source Code (files touched or added)

```text
packages/contracts/
├── schemas/ingest.schema.json        # QuizSettings, QuizResult, create_quiz, writing_quiz
├── openapi.yaml                      # learner and staff routes, activity kind, Video.practice
└── src/index.ts, src/generated/

apps/api/
├── prisma/schema.prisma, migrations/<ts>_listening_quiz/
└── src/
    ├── common/config/config.ts                 # QUIZ_*
    ├── quiz/                                    # NEW module
    │   ├── quiz-store.ts                        # validate and store a QuizResult
    │   ├── quiz-sweeper.ts                      # backfill (R3)
    │   ├── quiz.service.ts, quiz.controller.ts  # learner read, tries, limits, result
    │   ├── scoring.ts, short-parts.ts           # pure functions
    │   ├── quiz-editor.service.ts               # questions, recreate (moderator + admin)
    │   ├── quiz-reports.service.ts
    │   └── moderation-quiz.controller.ts, admin-quiz.controller.ts
    ├── ingest/                                  # create_quiz envelope and result, stage
    ├── jobs/                                    # quiz_state on final failure
    ├── videos/videos.service.ts                 # practice status
    ├── admin/admin-library.service.ts           # move/return: drop queued quiz job
    ├── admin/admin-suggestions.service.ts       # copyLesson copies the quiz
    ├── lesson-editor/reports.service.ts         # counts include quiz reports
    ├── streak/streak.controller.ts              # kind 'quiz'
    └── audit/audit.service.ts                   # 4 kinds

apps/worker/src/worker/
├── pipeline/quiz.py                 # NEW build_quiz (R1)
├── pipeline/quiz_eval.py            # NEW local evaluation run (quality gate)
├── pipeline/translate.py            # per-call token limit
├── lesson.py, importer.py, runner.py, api_client.py
└── models/ingest.py                 # regenerated

apps/web/src/
├── features/lesson/LessonPage.tsx   # shell + tabs; today's body becomes the dictation panel
├── features/lesson/Practice.tsx     # `active` prop
├── features/quiz/                   # NEW QuizPanel, QuestionList, ListenControls, ResultView
├── player/                          # playFull, pause/resume, end events (R6)
├── app/activity/useActiveTime.ts    # keep-alive while playing (quiz only)
├── features/listening/, videos/, library/       # tile status
├── features/lesson-editor/          # QuizTab, third section; ReportsPage quiz group
└── admin/                           # same section and group through adminEditorApi
```

**Structure Decision**: one new api module (`quiz`), one new worker module plus an evaluation
entry point, one new web feature folder.

## Delivery Order (input for /speckit-tasks)

1. **Foundation**: migration, config, contracts, generated types and models.
2. **Worker quiz (US2)**: tests first; `build_quiz`; `quiz_eval`; **human quality review**.
3. **Api creation (US2)**: store and validate, inline result, `create_quiz`, sweeper, lesson
   operations (copy, move, return).
4. **Api learner (US1, US4)**: read, tries, limits, submit, result, scoring.
5. **Web (US1, US3)**: player listening mode (real phone check first), quiz panel, tabs, tiles,
   study time.
6. **Quality tools (US5)**: reports, editor section, recreate, audit.
7. **Docs and end to end**: `.env.example`, READMEs, quickstart run, regression.

## Risks

| Risk | Impact | Mitigation |
|---|---|---|
| **Questions guessable without listening, or wrong** | Quiz is not useful; or many lessons have none | R1 checks; review gate before `QUIZ_ENABLED`; owner decides how strict FR-012 is, or a larger model |
| Creation slower than SC-005 | Lessons ready later; backfill slower | Short check calls, per-call token limit, candidate cap; measure a 30-minute lesson in step 2 |
| Backfill blocks new lessons and playlist imports about 3 days (owner's choice) | Learners wait | Switch on at a quiet time; changing the queue order is a later decision |
| Transcript shown after submit (from the requirement document) | Dictation answers known before step 2 | Followed as written; the owner can change it to evidence sentences only |
| Dictation tab gives extra listens during a quiz | Scores less honest | Accepted in the spec |
| YouTube frame: captions forced on by a viewer's settings; API terms on overlays | Spoiled quiz; terms breach | Owner decision: no cover in the quiz (terms); the learner turns captions off in YouTube; audio lessons are not affected |
| Uncommitted changes in player, worker and spec 001 are on this branch | Mixed commits, conflicts in the same files | Commit or set them aside before step 1 |
