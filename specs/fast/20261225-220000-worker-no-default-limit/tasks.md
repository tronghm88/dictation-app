# Tasks: Worker has no daily limit by default

## 1. Red

- [x] 1.1 `apps/worker/tests/test_run_once.py`: change `test_daily_video_limit_default_is_50` to expect `None`, and add a test that a config without the key claims past 50 done jobs

## 2. Build

- [x] 2.1 `apps/worker/src/worker/config.py` — default `None`
- [x] 2.2 `apps/worker/README.md` — config table and example

## 3. Verify

- [x] 3.1 Worker pytest and ruff green
- [x] 3.2 No e2e: worker only, no UI change
- [x] 3.3 `git diff --name-only` ⊆ Predicted files

## 4. Writeback

- [x] 4.1 spec 004 FR-027 changed in place
- [x] 4.2 spec 004 has no `test-cases.md`
- [x] 4.3 Re-read FR-027

## 5. Close

- [x] 5.1 `/speckit-execute-tests` not run: no tracker story
- [x] 5.2 MR draft below; merged into `main` as the owner asked
- [x] 5.3 Propose Resolved

## Evidence

- Red: `test_daily_video_limit_default_is_no_limit` failed with `assert 50 is None`; `test_without_a_machine_limit_the_worker_claims_past_50_jobs` failed with `assert <CycleResult.LIMIT_REACHED> is <CycleResult.JOB_DONE>`.
- Green: worker pytest 687 passed, 2 skipped (`tests/test_phrases.py`: spaCy is not installed in the worktree environment; not related); `ruff check` and `ruff format --check` clean.
- Changed files: `apps/worker/src/worker/config.py`, `apps/worker/tests/test_run_once.py`, `apps/worker/README.md`, `specs/004-master-library/spec.md`, this workspace (all predicted). `.specify/feature.json` is not committed.

### MR draft

**Worker has no daily limit by default (fast 20261225-220000)** — a missing `dailyVideoLimit` now means no machine limit, so only the api's `WORKER_DAILY_JOB_CAP` limits jobs; a number still limits the machine and `0` pauses it. Red → green: the two tests above. Changes spec 004 FR-027.
