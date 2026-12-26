# Implementation Plan: Learner home page

**Branch**: `010-learner-home-page` | **Date**: 2026-12-26 | **Spec**: [spec.md](spec.md)
**Input**: Feature specification from `specs/010-learner-home-page/spec.md`

This is a delta on [specs/008-shadowing-practice/plan.md](../008-shadowing-practice/plan.md) (on
the 008 branch until it is merged). Stack and structure are unchanged.

## Summary

Add a home page at `/` that shows the next exercise, the cards due, the study-day count, the fire
and the week. The server computes everything from data it already stores: a study day becomes 10
active minutes or a finished lesson (applied when reading, so past days count without a backfill),
the fire is a pure function of the study dates, and suggestions follow fixed rules over the
learner's lesson state. One new counter table records daily home page totals.

**Base**: built on top of spec 008; released after it ([research.md](research.md) R1).

## Technical Context

**Language/Version**: TypeScript (NestJS api, React PWA), as today
**Primary Dependencies**: NestJS, Prisma, React, React Router, TanStack Query; no new dependency
**Storage**: PostgreSQL; new table `home_daily_totals`, new column `segment_attempts.progress_at`
**Testing**: Vitest (unit, integration, contract, component), Playwright (e2e)
**Target Platform**: web, computer and phone
**Project Type**: web application in a monorepo (`apps/api`, `apps/web`, `packages/*`)
**Performance Goals**: the main task is visible within 1 s on 4G (TECHVIFY proposal)
**Constraints**: no AI in suggestions; per-user queries; dictation stays computer only
**Scale/Scope**: a small private group; at most a few thousand activity rows per learner

No open clarification.

## Constitution Check

| Principle | Before research | After design |
|---|---|---|
| I. Privacy, controlled AI | PASS: no AI, no external service | PASS: visit totals hold no account |
| II. Code computes | PASS: fire and suggestions are code | PASS: pure functions |
| III. Per-user isolation | PASS | PASS: every learner query is scoped by `user_id`; `home_daily_totals` is a counter table without `user_id` |
| IV. Test-first for learning logic | PASS | PASS: study-day rule, fire table and suggestion rules get failing tests first |
| V. Simplicity | PASS: no new service or library | PASS: one small table |
| VI. Resilient pipeline | Not touched | Not touched |
| VII. Configuration | PASS | PASS: new values are settings with environment overrides |
| Workflow | Spec traces PRD F-38..F-41 | Production migration and deployment need human approval |

No violation; no complexity tracking entry.

## Design

**API** ([contracts/home-api.md](contracts/home-api.md))

- `streak/`: a `study-day.ts` rule and a `fire.ts` function; `StreakService` returns day count,
  fire, missed days, week and goal; `current`/`longest` are removed.
- New `home/` module: `lesson-facts.ts` (queries), `suggest.ts` (pure rules), `week.service.ts`,
  `totals.service.ts`, controller.
- Shared, not copied: the "dictation done in this pass" rule moves out of `PracticeService`, and
  the quiz state queries out of `VideosService.practice`; both keep their current behaviour.
- `reports/input-builder.ts` uses the study-day rule.
- `settings/` gets the daily goal; `common/config` gets the new values.

**Web** ([contracts/ui.md](contracts/ui.md))

- New `features/home/`; `/` renders it; menu and sign-in targets change.
- `features/streak/` becomes the "Ngày học" page.
- `useActiveTime` also refreshes the home data.

**Data**: [data-model.md](data-model.md). **Checks**: [quickstart.md](quickstart.md).

## Project Structure

### Documentation (this feature)

```text
specs/010-learner-home-page/
├── spec.md, plan.md, research.md, data-model.md, quickstart.md
├── contracts/  home-api.md, ui.md
├── checklists/requirements.md
└── tasks.md    # created by /speckit-tasks
```

### Source Code (repository root)

```text
apps/api/
├── prisma/            schema.prisma, one migration
├── src/streak/        study-day.ts, fire.ts (new); streak.service.ts
├── src/home/          new module
├── src/{practice,videos}/   shared lesson state
├── src/{reports,settings,common/config}/
└── test/{unit,integration,contract}/
apps/web/
├── src/features/home/     new
├── src/features/streak/
├── src/app/               routes, navItems, useActiveTime
├── src/features/{settings,signup}/   sign-in target
└── tests/e2e/home.spec.ts
packages/contracts/openapi.yaml
```

**Structure Decision**: the existing monorepo; one new api module and one new web feature folder.

## Effects on existing behaviour

- Unit, integration and component tests that expect 30 minutes, `current` or `longest` change.
- Five e2e specs expect `/videos` after sign-in; they change, and the mocked api needs `/home` and
  `/streak`.
- An open tab with the old build shows a broken streak page until it reloads (body of
  `GET /streak` changes).
- The phone menu has one more item; it already scrolls sideways.
- "Studied consistently" will appear more often in new reports.

## Risks

| Risk | Handling |
|---|---|
| Spec 008 changes after its review | Merge it again into this branch before release |
| The lesson list says "done" for a restarted dictation while home says unfinished | Intended by the spec; one test documents it |
| Suggestion queries slow for a learner with many lessons | Fixed number of queries; integration test with 200 worked lessons |
| Requirement document still shows old rules R10, R17, R20 | Owner decides on the update |

## Complexity Tracking

None.
