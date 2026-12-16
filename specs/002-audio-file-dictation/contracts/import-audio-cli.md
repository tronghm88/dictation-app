# Contract: `worker import-audio` command

```text
worker import-audio <folder> [--dry-run] [--category NAME]
```

| Argument | Meaning |
|---|---|
| `<folder>` | Folder with audio files. Only its top level is scanned (spec Assumptions). |
| `--dry-run` | List what would be imported, skipped or rejected (extension, already imported, too long) without transcribing or uploading. |
| `--category NAME` | Optional (added 2026-12-16, #20261216-212457). Library category for every lesson this run adds (spec 004 FR-038e). 1–60 characters, letter case ignored; created when it is new, together with the first stored lesson. Files that are already imported keep their category. |

Preconditions (same as `run-once`): the machine is registered (`worker register`), and the
`asrModel` / `llmModel` settings are set. ffmpeg and ffprobe are installed.

## Output

With `--category`, also in a dry run, the first line is
`Category: "Business" (created when it is new)`.

Progress, one line per file, to stdout:
```text
[4/25] Episode 04 - At the Airport.mp3 … imported (3m12s, 142 sentences)
[5/25] cover.jpg … skipped: not a supported audio file
[6/25] Episode 05.mp3 … skipped: already imported
[7/25] Episode 06.mp3 … failed: no speech found
```
Summary at the end:
```text
Imported 21, skipped 3, failed 1 (in 1h04m).
Failed:
  Episode 06.mp3 — no speech found
```
The same lines go to the worker's daily log file. Upload URLs, tokens and transcripts are never
printed or logged.

## Exit codes

| Code | Meaning |
|---|---|
| `0` | Finished; no file failed (skipped files are fine) |
| `1` | Not registered, device token rejected, the device is not a library device (`403 not_library_device`, spec 004), or the api cannot be reached at start |
| `2` | Invalid or missing settings, or a `--category` name that is not allowed |
| `3` | Folder missing, not readable, or has no supported audio file (FR-010); nothing changed |
| `4` | Finished, but at least one file failed |
| `5` | Another worker run is active (run lock held); nothing changed |
| `130` | Stopped with Ctrl-C, after the current work folder is deleted; files finished before are kept |

## Behaviour

- One file at a time, in file-name order.
- A failure of one file never stops the run (FR-007). Exceptions: the device token is rejected
  (stop, exit 1); the api or the audio storage becomes unreachable (stop, exit 4, and the
  remaining files are listed as "not processed"). "Storage full" is not a stop: that file fails
  and the run continues (FR-024b).
- Two files with the same content in one run: the second is skipped as "already imported"
  (spec edge case). An upload-url answer `409 already_imported` is also reported as skipped,
  not failed.
- The original files are only read (FR-024c).
- A second run finishes the files that have no lesson yet (FR-009): "already imported" is asked
  from the api.
- Ctrl-C stops after cleaning the current work folder; files finished before are kept (exit
  130).
- A device that is not a library device (spec 004: the api answers `403 not_library_device`)
  stops with exit 1 and prints this line to stderr. At the start (lookup) this happens before
  the first file, and nothing is changed.
  ```text
  This worker is not allowed to add to the library. Ask the operator to run device:library.
  ```
