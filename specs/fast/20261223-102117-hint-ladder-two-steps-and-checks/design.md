# Design: Hint ladder — a level every 2 replays or every 2 wrong checks

## Code Context

From `trace_path(direction: "inbound", depth: 2)` and grep:

| Symbol | depth-1 (will break: update) | depth-2 (should test) | Pattern to follow |
|---|---|---|---|
| `defaultGradingConfig.hint` (`packages/grading/src/config.ts`) | `mergeGradingConfig` → web `lessonModel` (lesson grading), api `effectiveLearnerConfig` / `SERVER_DEFAULTS` | `LessonPage`, `Practice`, api lesson `config.hint` | — |
| `hintLevelForReplays` (`packages/grading/src/ladder.ts`) | `AttemptStore.levelFor`, `AttemptStore.registerPlay` (`useAttempt.ts`) | `Practice.play` | unchanged: called once per count |
| `AttemptStore.check` (`useAttempt.ts`) | `Practice.enter` | `LessonPage` | `registerPlay`: compute level, `recordHint` for each new level |
| `AttemptStore.levelFor` | constructor (resume), `merge` (server counts) | resume tests | add the check count |

Tests asserting the old default (5 / 8 / 11 / 14): `packages/grading/test/ladder.test.ts`,
`apps/web/src/features/lesson/useAttempt.test.tsx`, `apps/web/tests/e2e/hint-ladder.spec.ts`,
maybe `HintPanel.test.tsx`, `dictation.spec.ts`, `LessonPage.test.tsx`; api
`learner-config.spec.ts` and `integration/lesson.spec.ts` (they pin `[5, 3, 3, 3]` as the default).

**Predicted files**:
`packages/grading/src/config.ts`, `packages/grading/src/ladder.ts` (comment only),
`packages/grading/test/ladder.test.ts`,
`apps/web/src/features/lesson/useAttempt.ts`, `apps/web/src/features/lesson/Practice.tsx`,
`apps/web/src/features/lesson/useAttempt.test.tsx`, `apps/web/src/features/lesson/LessonPage.test.tsx`,
`apps/web/tests/e2e/hint-ladder.spec.ts`, `apps/web/tests/e2e/dictation.spec.ts`,
`apps/api/test/unit/learner-config.spec.ts`, `apps/api/test/integration/lesson.spec.ts`,
`packages/grading/dist/**` (if the build output is tracked),
`specs/001-youtube-dictation-system/spec.md`, `…/data-model.md`, `…/contracts/grading-lib.md`,
`specs/fast/20261223-102117-hint-ladder-two-steps-and-checks/**`

**Risk**: MEDIUM — it changes the learning rule for every learner (hints open much sooner, so
scores may rise: the score counts replays and revealed words, not checks). Code change is small;
no API or data change.

## Decisions

- **Same steps for both counts, no new config key.** The requester said the rule "applies to
  checking too". `hint.replaysPerLevel` keeps its name (renaming it would touch the API, saved
  user settings and contracts). Rejected: a separate `checksPerLevel` key.
- **The max is taken in `useAttempt`, not in a new grading function.** `hintLevelForReplays` is
  called once per count. Rejected: a new `hintLevelFor(replays, checks)` export (bigger contract change).
- **Wrong checks = `submits`.** A correct check ends the sentence and an empty check is not
  counted, so while practising every counted check was wrong.
- **New `CheckOutcome` `'hint'`**: "incorrect, and a new level opened", so `Practice` shows
  "Đã mở thêm gợi ý" the same way as after a replay.
- Users with their own `users.settings.hint` keep their steps (existing behaviour of overrides).
