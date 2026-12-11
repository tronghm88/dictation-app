# Tasks: Sentence boundaries that do not leak words into the next sentence

## 1. Red

- [x] 1.1 Failing tests for "padding stays inside the silence": `apps/web/src/player/player-controller.test.ts` (tight next, tight previous, touching, long silence, range at the sentence end)
- [x] 1.2 Failing e2e `@fast-20261211-165505` in `apps/web/tests/e2e/dictation.spec.ts`: sentence 2 of a lesson with a 0.08 s gap seeks to the middle of the gap
- [x] 1.3 Failing tests for "cut where the speaker pauses, without breaking the idea": `apps/worker/tests/test_segment.py` (comma with pause wins; pause never beats a comma; settings from config)
- [x] 1.4 Failing tests for "the worker checks sentence boundaries": `test_segment.py` (`tight_boundaries`) and `test_run_once.py` (log line, result unchanged)

- [x] 1.5 (D/E) Failing tests: `test_phrases.py` (noun phrase and verb + preposition kept, clause starts, token → word mapping), `test_segment.py` (cut before a clause, not inside a phrase), `test_run_once.py` (default limits 30 / 15)

## 2. Build

- [x] 2.1 `player-controller.ts` — `TimeSpan.prevEnd` / `nextStart`; `play` limits the pads to the middle of the silence
- [x] 2.2 `Practice.tsx` / `LessonPage.tsx` — pass the neighbours' times
- [x] 2.3 `segment.py` — `cut_pause_s` ranks candidates inside a kind; `tight_boundaries`
- [x] 2.4 `config.py` — `cutPauseS` (0.15), `tightGapS` (0.08); `runner.py` — log the check

- [x] 2.5 `phrases.py` (`SpacyPhrases`, `phrase_info`); `segment.py` avoids `inside`, prefers `clause_starts` after connectors; `runner.py` / `cli.py` wire the parser; limits 30 / 15 in `config.py` and the api `SERVER_DEFAULTS`

## 3. Verify

- [x] 3.1 Red tests green; full unit suites (web, worker, grading, api) green; typecheck and lint clean
- [x] 3.2 e2e `dictation`, `lesson-controls`, `hint-ladder` green
- [x] 3.3 Changed files inside design.md's Predicted files (git diff; `detect_changes` unavailable)

## 4. Writeback

- [x] 4.1 `spec.md`: FR-021 changed in place; FR-014a and FR-014b added under FR-014, dated and citing #20261211-165505
- [x] 4.2 `data-model.md` §7: `segmentation.cutPauseS`, `segmentation.tightGapS`; no `test-cases.md` exists for 001
- [x] 4.3 Re-read the owning spec for anything that still asserts the fixed padding

## 5. Close

- [x] 5.1 `/speckit-execute-tests`: not run, 001 has no `test-cases.md` and no tracker (no remote)
- [x] 5.2 No remote / MR tool: commit on the fast branch and merge locally after the user's review
- [x] 5.3 Propose closing the item

## Evidence

### Red (before production code)

- 1.1 `player-controller.test.ts`: 4 failed / 20 passed —
  `expected true to be false` (still playing past 2.14 s);
  `expected [ 'rate 1', 'seek 1.98', 'play' ] to include 'seek 2.14'`;
  `expected [ 'rate 1', 'seek 4.80', 'play' ] to include 'seek 5.00'`;
  range: `expected true to be false`. "keeps the full padding when the silence is long" passed
  first time on purpose: it guards the unchanged behaviour.
- 1.2 e2e `@fast-20261211-165505`: `Expected value: "seek 2.14"`,
  `Received array: ["rate 1", "seek 0.80", "play", "pause", "rate 1", "seek 1.98", "play", "pause"]`.
- 1.3 / 1.4 worker (after adding the `cut_pause_s` field and an empty `tight_boundaries`, so the
  tests fail on assertions, not on imports): 5 failed —
  comma cut `'Last summer we went to the beach,' != '... we swam all day long,'`;
  connector cut `'... rained all day' != '... and we watched old movies'`;
  `assert [] == [0, 1, 2]`; overlap `not enough values to unpack (expected 1, got 0)`;
  config `'SegmentationSettings' object has no attribute 'cutPauseS'`; runner log `assert 0 == 1`.
  "a pause never beats a comma" passed first time on purpose: it guards the owner's rule
  "ưu tiên trọn vẹn 1 ý hơn khoảng lặng".

### Green

- Web unit 17 files, 205/205; `tsc --noEmit` clean; `npm run lint` exit 0.
- e2e `dictation`, `lesson-controls`, `hint-ladder`: 10/10 (their sentences have ≥ 0.5 s of
  silence or already touch, so their seeks are unchanged).
- Worker pytest 195/195; `ruff check` and `ruff format --check` clean.
- Diff (git, `detect_changes` unavailable) is inside the predicted files. The e2e run regenerated
  `specs/fast/20261211-090000-hint-wrong-and-extra-words/hint-wrong-extra.png`; reverted.

### Measured on the local data (142 boundaries, 2026-12-11)

- A: by construction no boundary plays its neighbour any more; before, 26 boundaries (< 0.2 s)
  played part of the neighbour.
- C: re-splitting the stored words gives the same sentences with and without `cutPauseS`
  (tight < 0.08 s: 16 → 16; < 0.2 s: 26 → 26). In these videos the long sentences have no
  pause ≥ 0.15 s next to a comma or connector candidate, and the last fallback already picks the
  longest pause. C helps other content; A is what fixes these videos.
- B on the same data would log 16 tight boundaries.

### D/E: longer limits and the parser (after the owner's review, 2026-12-11)

- Red: `assert {7, 8, 16, 17, 18} <= frozenset()`, `assert 15 in frozenset()`,
  `assert frozenset() == frozenset({1})` (phrase_info stubbed to return nothing, see below);
  `assert (15, 8.0) == (30, 15.0)`; segment: `'We know it has to do with a circle-shaped pattern'
  != '... of the part of these mushrooms'`. "comma and connector still come before a clause
  start" passed first time on purpose (guard). Process note: `phrases.py` was written before its
  tests; it was stubbed to an empty result for the red run, then restored.
- Changed test: `test_job_settings_merge_payload_over_worker_config` asserted the old default
  `maxSeconds` 8.0; now 15.0.
- Green: worker pytest 202/202, ruff clean; api unit + contract 96/96, typecheck clean (the
  integration project needs a database and was not run; it reads `SERVER_DEFAULTS`, so the new
  values flow through); web 205/205; root lint exit 0.
- Real data (stored words of the one video, re-split locally, not saved): with 30 / 15 and the
  parser, 120 sentences, the "circle-shaped" sentence is whole, no sentence is cut inside a
  phrase. Stress test with the old 15-word limit: cuts without the parser included
  "circle-shaped | pattern", "growing | under", "possible | kinds"; with the parser they become
  "mushrooms | growing", "later | that", "mushrooms | that" (a few weak ones remain: "has | to",
  "way | to").
