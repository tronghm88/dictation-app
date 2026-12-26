# Implementation Plan: Shadowing Practice (recording only)

**Branch**: `008-shadowing-practice` | **Date**: 2026-12-25 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/008-shadowing-practice/spec.md`

This plan is a delta on `specs/007-listening-comprehension/plan.md`.

## Summary

A third tab on the lesson page, "Shadowing": the lesson plays, the microphone records, and the
recording is saved in the learner's browser. Nothing is uploaded and nothing is scored. The work
is almost all in the web app. The server changes are small: one new tab value, one new activity
kind and one setting. The menu item "Luyện nghe" is renamed to "Luyện tập".

## Technical Context

**Language/Version**: TypeScript 5.9 (web, api)
**Primary Dependencies**: React 19, React Router 7, TanStack Query 5, NestJS, Prisma. Browser APIs:
MediaRecorder, getUserMedia, IndexedDB, Web Locks. No new package.
**Storage**: IndexedDB on the learner's device (audio); PostgreSQL (one enum value)
**Testing**: Vitest + Testing Library (web), Jest (api), Playwright with a fake microphone (e2e)
**Target Platform**: desktop browsers (Chrome, Safari, Firefox). Phones show a message.
**Project Type**: web application (monorepo: `apps/web`, `apps/api`, `packages/contracts`)
**Performance Goals**: lesson page load unchanged (the panel is built only when its tab is opened)
**Constraints**: recorded audio never leaves the device; at most 10 s lost on a crash
**Scale/Scope**: about 7 MB per 30-minute recording at 32 kbit/s, one recording per lesson per
device. No server storage or traffic is added.

## Constitution Check

| Principle / constraint | Result | Note |
|---|---|---|
| I. Privacy, controlled AI use | Pass | Audio stays on the device; no AI. Accounts are separated in the app, not encrypted: someone with the same browser profile and developer tools could read the files. |
| II. Code computes | Pass | No LLM. |
| III. Per-user isolation | Pass | No new table. `lesson_tab_uses` already has `user_id`. Device records are keyed by account. |
| IV. Test-first | Pass | Recorded-time counting is a streak rule: failing tests come first. |
| V. Simplicity | Pass | No new service or package. IndexedDB is storage in the browser, not a second server database. |
| VI. Resilient pipeline | Pass | The worker is not involved. |
| VII. Configuration | Pass | The 30-minute limit is a setting (`SHADOWING_MAX_MINUTES`). |
| Workflow gate | Needs a person | The enum migration needs human approval before it runs on production data. |

Re-check after design: same result.

## Project Structure

### Documentation (this feature)

```text
specs/008-shadowing-practice/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── api-delta.md
│   └── ui.md
└── tasks.md            # /speckit-tasks
```

### Source Code (repository root)

```text
apps/web/src/
├── features/shadowing/          # new
│   ├── ShadowingPanel.tsx       # screen of the tab
│   ├── useShadowingSession.ts   # ties player, recorder, store and active time together
│   ├── recorder.ts              # MediaRecorder wrapper
│   ├── playbackGate.ts          # "is the lesson really playing?" (stall detection)
│   ├── recordingStore.ts        # store interface
│   ├── indexedDbStore.ts        # IndexedDB implementation
│   ├── recordingRules.ts        # replace, recover, full storage
│   ├── recordingActivity.ts     # recorded time -> active study time
│   └── shadowing.module.css
├── features/lesson/             # LessonTabs, LessonPage: third tab, tabs when the quiz is off
├── features/videos/             # deleting a lesson also deletes its recording
├── features/listening/          # heading "Luyện tập"
├── app/layout/navItems.ts       # menu "Luyện tập"
└── app/activity/                # kind "shadowing"; no double counting while recording

apps/api/
├── prisma/                      # LessonTab + 'shadowing' (new migration)
├── src/quiz/quiz.controller.ts  # tab schema
├── src/streak/                  # activity kind
├── src/settings/                # shadowing.maxMinutes in GET /me/settings
└── src/common/config/config.ts  # SHADOWING_MAX_MINUTES, default 30

packages/contracts/openapi.yaml  # LessonTab, activity kind, MySettings
```

**Structure Decision**: the existing web application layout. New code is one feature folder.

## Order of work

1. **Spike**: recording and playing back in Chrome, Safari and Firefox, including a recording that
   was cut off (research R2), what a YouTube advertisement reports, and recording in a minimised window (research R3).
2. Contract, migration, api.
3. Device store and recorder (tests first).
4. Panel, tabs, rename.
5. Active time, lesson deletion, e2e.

## Risks

| Risk | Effect | Handling |
|---|---|---|
| A cut-off recording does not play in some browser | FR-009 not met there | Spike first; if it fails, decide with the owner before building |
| An advertisement cannot be detected | Recording runs during an ad | Spike; if so, state it as a limit in the spec |
| Browser removes stored data | Recording lost | Ask for persistent storage; already listed in the spec |
| A hidden or minimised window slows timers or the player | Wrong pauses or lost speech | No stall while hidden; check in the spike |
| Quiz read fails or is slow | No tabs, so no Shadowing until reload | Same behaviour as today (spec 007); accepted |
| `apps/api/.env.example` cannot be edited by the assistant (deny rule) | Setting missing from the example | A person adds `SHADOWING_MAX_MINUTES=30` |

## Complexity Tracking

No violation to justify.
