# Worker CLI delta

Delta on `specs/002-audio-file-dictation/contracts/import-audio-cli.md` and
`apps/worker/README.md`. Exit codes of existing commands are unchanged unless stated.

## `worker categories` (NEW)

```text
$ uv run worker categories
 #  ID                                    Chủ đề              Bài
 1  0193a4c2-…                            Business             12
 2  0193a4c3-…                            Travel                0
```

Exit `0`; `1` not registered / token rejected / not a library device / api unreachable.

## `worker import-audio` (changed)

```text
worker import-audio <folder> [--dry-run]
                    [--category-id UUID | --category NAME [--create-category]]
```

| Case | Result |
|---|---|
| `--category-id` of an existing category | lessons go into it |
| `--category-id` unknown | exit **2**: `No category with this id. Run "worker categories" to see the ids.` |
| `--category NAME` existing (case and outer spaces ignored) | lessons go into it |
| `--category NAME` unknown, no `--create-category` | exit **2**: `No category named "Bussiness". Did you mean: Business? Add --create-category to create it.` |
| `--category NAME --create-category` unknown | created with the first stored lesson (as today) |
| `--create-category` without `--category` | exit 2 (argparse) |
| nothing, at a terminal | numbered list + `0. Không có chủ đề`; asks `Chọn chủ đề (số):` until a valid number |
| nothing, no terminal | exit **2**: `Choose a category for this import (--category-id or --category).` |

The category check runs before the first file, after the "library device" check. `--dry-run`
prints `Category: "Travel" (0193a4c3-…)` or the same error.

## `worker serve` (NEW)

Runs until `SIGTERM`/`SIGINT`. Logs to the daily file. Exit `0` after a clean stop, `2` invalid
settings, `5` another `serve` is running (`serve.lock`). Normally started by launchd only.

## `worker status` (NEW)

```text
$ uv run worker status
Worker: running (pid 4312)
Now: processing job 0193… (transcribe, stage: transcribing)
Today: 7 jobs, 13 left
YouTube: paused until 2026-12-24 09:12 (cool-down)
Last error: —
```

Exit `0` running, `3` stopped. Reads `status.json`; never calls the api.

## `worker run-once` (unchanged behaviour)

Also honours the local `cooldownUntil` (does not ask for YouTube jobs while it is set).

## Settings (`config.json`)

| Key | Default | Range |
|---|---|---|
| `serve.pollMinS` | 60 | 10–3600 |
| `serve.pollMaxS` | 120 | `pollMinS`–3600 |
| `listSleepRequestsS` | 2 | 0.5–30 |

## launchd template (`infra/launchd/com.dictation.worker.plist`)

`ProgramArguments` → `…/.venv/bin/worker serve`; remove `StartInterval`; add `KeepAlive` = true,
`ThrottleInterval` = 60, `ExitTimeOut` = 120; keep `RunAtLoad`, `PATH`, log paths. Re-install with
the same `sed … && launchctl bootout … && launchctl bootstrap …` steps (quickstart §3).
