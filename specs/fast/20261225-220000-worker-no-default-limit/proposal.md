# Proposal: Worker has no daily limit by default

## Fast change

- **Work item**: #20261225-220000 — option A from the chat: "the worker has no daily limit by default, and only `WORKER_DAILY_JOB_CAP` in the api `.env` limits jobs" · requested by the project owner (chat, no tracker item)
- **Branch**: `fast/20261225-220000-worker-no-default-limit` (in a git worktree, because another process edits the main folder)
- **Owning spec**: `specs/004-master-library/spec.md` FR-027 (as changed by fast 20261225-121500) — found from the earlier fast change on the same limit.

> The person who ran `/speckit-fast` chose this flow. These files are the contract the merge
> request is reviewed against, with the tests and the code; the merge request is the one approval.

## Why

The owner asked why the daily limit must be set in two places (api `.env` and the worker's
`config.json`). With one operator and one worker machine, one setting in the api is enough.

## What Changes

- worker: `dailyVideoLimit` missing from `config.json` → **no machine limit** (was 50). A number
  still sets a machine limit; `0` still pauses the worker; `null` still means no limit.
- The api cap (`WORKER_DAILY_JOB_CAP`), the playlist budget, the random delay and the YouTube
  cool-down are unchanged.

## Capabilities

- `worker-daily-cap`: changes the worker part of spec 004 FR-027 (reuses the capability of fast 20261225-121500).

## Impact

`apps/worker/src/worker/config.py`, its test, `apps/worker/README.md`, spec 004 FR-027. No api, web or contract change.
