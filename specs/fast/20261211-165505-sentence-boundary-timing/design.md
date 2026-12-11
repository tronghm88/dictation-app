# Design: Sentence boundaries that do not leak words into the next sentence

## Code Context

UNVERIFIED: codebase-memory-mcp did not connect (timeout), so callers were traced with grep.

| Symbol | depth-1 (will break: update) | depth-2 (should test) | Pattern to follow |
|---|---|---|---|
| `createPlayerController` → `play()` (`apps/web/src/player/player-controller.ts`) | `playSentence`, `playRange` (same file) | `Practice.play`, `Practice.playRange` (`Practice.tsx`); `usePlayer.ts` creates the controller | the existing pad / `clampRange` code in the same file |
| `TimeSpan` (same file) | `playSentence`, `playRange`, `clampRange` | `Practice.tsx` passes `segment` | optional fields, so every caller keeps compiling |
| `Practice` props (`apps/web/src/features/lesson/Practice.tsx`) | `LessonPage.tsx` renders it | e2e `dictation.spec.ts`, `lesson-controls.spec.ts` (their sentences have ≥ 0.5 s silence, so their seeks do not change) | `minRangeS` prop passed the same way |
| `_choose_cut` (`apps/worker/src/worker/pipeline/segment.py`) | `_split_long` → `split_sentences` | `runner.py` `_process`; `tail.py` uses `SegmentationConfig` | the `balance` key already used to rank candidates |
| `SegmentationConfig` / `SegmentationSettings` | `config.py` `to_config`, `job_settings` | `test_segment.py`, `test_run_once.py` | existing `min_words` / `minWords` field |
| new `phrases.py` (`SpacyPhrases`, `phrase_info`) | `runner.py` (`PipelineSteps.phrases`), `cli.py` | `test_run_once.py` | `SpacyAnalyzer` in `vocab.py` (lazy `load_spacy`) |
| `SERVER_DEFAULTS.segmentation` (`apps/api/src/common/config/config.ts`) | `ingest.service.ts` sends it in each job | `test/integration/ingest.spec.ts` (reads the constant) | — |
| new `tight_boundaries` (`segment.py`) | `runner.py` logs it | `test_run_once.py` | `low_confidence_indexes` (pure function, logged by the runner) |

**Predicted files**:
`apps/web/src/player/player-controller.ts`, `apps/web/src/player/player-controller.test.ts`,
`apps/web/src/features/lesson/Practice.tsx`, `apps/web/src/features/lesson/LessonPage.tsx`,
`apps/web/tests/e2e/dictation.spec.ts`,
`apps/worker/src/worker/pipeline/segment.py`, `apps/worker/src/worker/config.py`,
`apps/worker/src/worker/runner.py`, `apps/worker/tests/test_segment.py`, `apps/worker/tests/test_run_once.py`,
`apps/worker/src/worker/pipeline/phrases.py`, `apps/worker/tests/test_phrases.py`, `apps/worker/src/worker/cli.py`,
`apps/worker/README.md`, `apps/api/src/common/config/config.ts`,
`specs/001-youtube-dictation-system/spec.md`, `specs/001-youtube-dictation-system/data-model.md`,
this workspace, `.specify/feature.json`.

**Risk**: LOW — playback of sentences with ≥ 2 × pad of silence is unchanged; the worker change
only reorders candidates inside a cut kind and adds a log line. No API, contract or data change.

## Decisions

- **Limit = middle of the silence** (A): the two neighbours share the silence, so neither plays the
  other's words; the alternative "stop at the next start" would still play the previous sentence's
  last word at the start of the next one.
- **Neighbour times come from the sentence list already loaded on the page**, passed to `Practice`
  as `prevEnd` / `nextStart`; no API change.
- **Pause is a tie-breaker inside a cut kind** (C, owner decision 2026-12-11: "ưu tiên trọn vẹn 1 ý
  hơn khoảng lặng"): it never promotes a later kind over an earlier one.
- **No AI review** (B): the model reads text and cannot hear timing; the check is code only
  (Principle II). It logs, it does not move boundaries.
- **30 words / 15 s** (owner, 2026-12-11): no study was found that fixes a dictation sentence
  length; 25 was only read off the data. 30 keeps every natural sentence of the first video
  (longest 24 words / 7.9 s) and leaves room. 15 s ≈ 30 words at 2 words per second.
- **Parser, not an AI model** (owner asked about a prompt): spaCy `en_core_web_sm` is already
  loaded by the worker, runs locally, and gives the same answer every time (Principles I, II,
  V). An LLM would be slower, could change from run to run, and after the new limits is rarely
  needed.
- **Existing videos are not re-split** (owner decision).
