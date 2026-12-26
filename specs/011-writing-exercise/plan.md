# Implementation Plan: Writing exercise

**Branch**: `011-writing-exercise` | **Date**: 2026-12-26 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/011-writing-exercise/spec.md`, with
`docs/requirements/writing-exercise/`.

Delta on [specs/010-learner-home-page/plan.md](../010-learner-home-page/plan.md) (and through it on
the 008, 007, 006, 005, 004, 003, 002 and 001 plans).

## Summary

Inside the existing api, worker, web app and database (no new deployable, no new dependency):

1. **Worker**: a `create_writing` job writes the main ideas and one question per kind with the local
   model. A sweeper queues it for old and new lessons.
2. **API**: a `writing` module with drafts, agreement, checks by code, a daily limit, and an online
   review through the existing AI provider layer. Code checks every quote and computes every score.
3. **Web**: a fourth lesson tab with the learner's text marked and corrected, the history of reviews,
   a list of one's texts, a settings page, and a home suggestion.
4. **Staff**: question editing, question reports, comment reports and totals.

**Depends on spec 013** (AI cost control) for the record of AI calls, the limit of all calls, own
limits and prices ([plan](../013-ai-cost-control/plan.md)). The review part waits for step 1 of that
plan (research R16).

Two switches, both off by default: `WRITING_ENABLED` and `WRITING_REVIEW_ENABLED`.
Details: [research.md](./research.md).

**Go/no-go**: building does not depend on these; **switching the review on does**: (1) the provider's
terms on training and retention are confirmed (OpenAI first), (2) the score evaluation passes on the
configured model, with main ideas only, (3) the record of calls and the limit of all calls of spec
013 work. All quality checks are code or AI; there is no human scoring
in this version (research R13). So the marks are shown to be stable, not proven correct.

## Technical Context

**Language/Version**: TypeScript (NestJS api, React PWA, packages); Python 3.11 (worker), unchanged.
**Primary Dependencies**: no new package. The review model is a setting, used through the existing
OpenAI, Anthropic or Gemini adapter (OpenAI first); `mlx-lm` on the worker.
**Storage**: PostgreSQL; 8 new tables, `videos` +6 columns, 6 new enums, new values in `job_type`,
`lesson_tab`, `audit_kind`; one migration ([data-model.md](./data-model.md)).
**Testing**: Jest unit, contract and Testcontainers integration (api); Vitest (grading, web); pytest
with a fake model (worker); Playwright on computer and phone viewports.
**Target Platform**: VPS with Docker Compose; Mac mini M4 worker; computer and phone browsers.
**Project Type**: web application and background worker, monorepo (unchanged).
**Performance Goals**: 90% of reviews shown in under 1 minute (SC-001, a proposal, not measured);
writing tab read under 1 s.
**Constraints**: only question, text, level, main ideas and, for a rewrite, the earlier comments of
the same text leave the app; no transcript; no learner text in logs; workers stay pull-only.
**Scale/Scope**: 5–30 learners; at most 120 reviews a day; about 118 lessons to backfill locally.

No `NEEDS CLARIFICATION` remains. Items to confirm are listed below.

## Constitution Check

*GATE: passed before research and again after design. Constitution v10.1.0.*

| Principle | Gate | Pre | Post-design evidence |
|---|---|---|---|
| I. Privacy, controlled AI | Text leaves only after agreement, with question, level, ideas and earlier comments of the same text; limit per user and record of each call; key from environment | ✅ | Fixed request object with a contract test; consent per notice version and provider; copied runs replaced; ideas copy-checked; database errors redacted |
| II. Code computes | AI only chooses levels with quotes; code checks and scores | ✅ | [contracts/ai-review.md](./contracts/ai-review.md); input, model and prompt version stored |
| III. Per-user isolation | `user_id` on learner tables; staff reads only the named exceptions; worker data untrusted | ✅ | All learner tables carry `user_id`, also comment reports; staff DTOs carry no text; ingest checked again |
| IV. Test-first | New learning logic tested first | ✅ | Counting, copy, language, limits, score, quote rule, suggestion rules |
| V. Simplicity | No new service, queue or library | ✅ | `jobs` queue for the worker; review state in one table; polling |
| VI. Resilient pipeline | Pull only, idempotent, learning without the worker | ✅ | Repeated result is a no-op; other exercises never depend on writing |
| VII. Configuration | Targets, limits, counts, labels configurable | ✅ | `WRITING_*` |
| Administration UI | MASTER.md, icon and text, AA | ✅ | [contracts/ui.md](./contracts/ui.md) |
| Workflow: human approval | Production migration and deployment | ✅ | [quickstart.md](./quickstart.md) |

No violation, so there is no Complexity Tracking entry.

## Project Structure

### Documentation (this feature)

```text
specs/011-writing-exercise/
├── spec.md  plan.md  research.md  data-model.md  quickstart.md
├── contracts/  learner-api.md  staff-api.md  ingest-api-delta.md  ai-review.md  ai-usage.md  ui.md
├── checklists/requirements.md
└── tasks.md                    # /speckit-tasks
```

### Source Code (files touched or added)

```text
packages/
├── grading/src/writing-words.ts        # NEW word count and copied runs (web and api)
└── contracts/                          # ingest schema, openapi.yaml, generated types

apps/api/
├── prisma/schema.prisma, migrations/<ts>_writing_exercise/
├── src/writing/                        # NEW module
│   ├── rules/          level table, language check, pre-checks, limits, score (pure)
│   ├── review/         prompts, request, answer checks, runner, stale-review timer
│   ├── writing-texts.service.ts, consent.service.ts, review-limit.ts, totals.ts
│   ├── writing-store.ts (worker result), writing-sweeper.ts
│   ├── writing-editor.service.ts, writing-reports.service.ts
│   └── writing.controller.ts, moderation-writing.controller.ts, admin-writing.controller.ts
├── src/ai/                             # optional `effort`; second provider instance
├── src/common/{config,http}/           # WRITING_*; redact database errors
├── src/{ingest,jobs}/                  # create_writing payload, result, claim order, final failure
├── src/home/, src/quiz/                # suggestion 'writing'; `writingEnabled`, tab 'writing'
├── src/{streak,settings,videos}/       # activity kind; writingKind; delete own texts
├── src/admin/                          # copy questions and ideas; move/return/remove drop jobs
├── src/{lesson-editor,audit}/          # report count; audit kinds
└── src/scripts/writing-eval.ts

apps/worker/src/worker/
├── pipeline/writing.py                 # NEW main ideas and questions, checks
├── runner.py, api_client.py
└── models/ingest.py                    # regenerated

apps/web/src/
├── features/writing/                   # NEW panel, result, consent, list, query, text
├── features/lesson/                    # tab, phone rule
├── features/{settings,home,signup}/    # writing settings, suggestion, data note
├── app/{routes.tsx,activity/}
└── features/lesson-editor/, admin/     # question section, report groups, totals, job label
```

**Structure Decision**: one new api module, one new worker module, one new web feature folder.

## Effects on existing behaviour

- The phone lesson page shows tabs when writing is on, also without a quiz.
- The lesson tab list and `GET /quiz` change; tests that count tabs change.
- Database errors are logged with name and code only, on all routes.
- The sign-up data note and its version change (FR-045).
- Deleting an own lesson also deletes its texts.
- Home `more.exercise` may be `writing`.
- Statistics and AI reports do not read the writing tables (FR-048); a test keeps it so. Nothing
  detects AI-written text (FR-015).

## Delivery Order (as in tasks.md)

0. Merge the 008/010 code and `main` into this branch (research R1).
1. **Foundation**: settings, migration, word counting, level rules, log redaction.
2. **Write and feedback (US1)**, with `writing:eval` early, before the web work, because it can change
   the prompts.
3. **Rewrite and compare (US2)**, with the memory stability check.
4. **Cannot be scored (US3)**, then **essay (US4)**.
5. **Questions (US5)**: worker, ingest, sweeper, lesson moves, reports and staff editing.
6. **My data (US6)**, **daily limit (US7)**, **study day, history and home (US8)**.
7. **Polish**: end to end, docs, reviews by AI and by a person, release gate.

Stories P1 (US1, US2) need steps 0–3.

## Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Marks are wrong or unstable; no human comparison | Learners lose trust | Score evaluation; review switch; watch comments marked as wrong |
| Only main ideas are sent | "Uses ideas from the lesson" marked less well | Evaluation uses main ideas only |
| Local model writes weak questions or ideas; it also checks them | Poor exercise | Code and AI checks; staff edit; learner reports |
| A refusal or invalid answer repeats on one text | Learner cannot get a review | No review used; totals show failures; fallback model later if needed |
| Review slower than 1 minute | SC-001 missed | Model and effort are settings; time stored per review and counted |
| Backfill uses the worker's daily cap | New lessons wait | Lowest claim order; owner sets the cap for the backfill days |
| Private information in texts | It is sent to the provider | Notice; withdraw; delete; terms check |
| Spec 008/010 change before merge | Conflicts in home, lesson page | Merge first, again before release |
| Cost grows with learners | Spend | Daily limit; limit of all calls; record, prices and budget warnings of spec 013 |
| The gate of spec 013 is not built yet | The review cannot be built | Build the rest first; 013 step 1 next |

## Owner decisions (2026-12-26)

- Model and provider are settings. OpenAI first; other models are tested later.
- No human scoring for now. Quality checks are code or AI.
- Comment reports keep an internal `user_id`, never shown; the notice says so (research R10).
- All corrections are shown at once on the learner's text, with a "hide answers" switch; suggestions
  for natural wording; history per review; the AI gets the earlier comments of the same text only
  (research R14, constitution v10.0.0).
- The four criterion levels are shown with a one-sentence reason each.
- Texts are kept until the learner deletes them or the account is deleted.
- AI cost control (spec 013) replaces writing's own cost record and adds the limits above.

## To confirm (owner)

1. **Provider terms** (W19): training use and retention at OpenAI. Needed before the review is
   switched on.
2. **Interpretations** of research R15. Used as written unless changed.
3. The spec's own assumptions (its "Assumptions" section) are used as written.
4. PRD and the legal advice: unchanged and still open.

## Complexity Tracking

None.
