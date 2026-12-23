# Design: Stay on a correct answer until the learner moves on

## Code Context

`Practice` has one caller, `LessonView` (`LessonPage.tsx`), which keys it by sentence, so its
state resets per sentence.

| Symbol | depth-1 (will break: update) | depth-2 (should test) | Pattern to follow |
|---|---|---|---|
| `Practice` auto-advance effect (`correctSaved` → `onCorrectNext`) | `LessonPage.correctNext` (now called from the learner's action; unchanged) | `LessonPage` tests, e2e `dictation.spec.ts` | — |
| `Practice.enter` | keydown `check`, main button `onClick` | page tests | existing `done` branch |

**Predicted files**: `apps/web/src/features/lesson/Practice.tsx`,
`apps/web/src/features/lesson/LessonPage.test.tsx`, `apps/web/tests/e2e/dictation.spec.ts`, `apps/web/tests/e2e/audio-lesson.spec.ts` (added in
verify: it also expected the jump; missed by the first grep),
`specs/001-youtube-dictation-system/spec.md`,
`specs/fast/20261223-105847-stay-on-correct-answer/**`

**Risk**: LOW — removes one effect; one more key press per correct sentence.

## Decisions

- **Stay + Enter** (requester's choice). Rejected: an on/off switch, a delayed auto-next.
- **Auto-play kept** on the manual move after a correct answer (requester's choice).
- **"Just answered" is a ref in `Practice`**, not `savedOutcome`: Enter pressed before the save
  returns must still move on with auto-play, and a sentence finished earlier must not.
- The "Câu n chính xác" note and the collapsed vocabulary of the finished sentence on the next
  sentence are kept: not part of the request.
