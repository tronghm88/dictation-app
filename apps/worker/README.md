# Dictation home worker

Python 3.11 worker that prepares dictation lessons on the owner's Mac mini (Apple Silicon). It
pulls jobs from the api, runs every AI step locally, posts the result and deletes the audio. It
never writes to the database and needs no inbound port (constitution Principles I and VI;
`specs/001-youtube-dictation-system/contracts/ingest-api.md`).

Job types (`worker run-once` and `worker serve`):

| Job | Made by | What the worker does |
|---|---|---|
| `transcribe` | a YouTube link (learner, or admin for the library) | random delay → yt-dlp metadata and length check → download → lesson pipeline → `POST result` |
| `transcribe_audio` | a learner's audio upload (spec 002 US5) | download the uploaded file from the presigned link → `ffprobe` length check → language check → lesson pipeline → playback M4A → upload → `POST result` with `audioKey` |
| `estimate_level` | the admin asks for a new level estimate (spec 004 FR-044) | level prompt only, on the sentences in the payload → `POST result` with the estimate; no valid answer → `POST fail` (not retryable) |
| `enrich_sentences` | a moderator saves edited sentences (spec 005 R7) | translation and vocabulary steps on the sentence texts in the payload only → `POST result` with `{ sentences: [{ segmentId, translationVi, vocab }] }`; invalid payload → `POST fail` (not retryable) |
| `list_youtube_source` | the admin starts a playlist or channel import (spec 006 Story 3) | one flat `yt-dlp --flat-playlist` call (list pages only, `--sleep-requests` between them, no video page) on a URL built from the checked payload → `POST result` with `{ title, items, truncated }`; a list that is gone or private → `POST fail` `list_not_found` |

YouTube limits (spec 006 research R6): when yt-dlp
says YouTube limits this machine (HTTP 429, "confirm you're not a bot", rate-limited, captcha),
the job is given back with code `youtube_limited` (the attempt is not counted). The api answers
with the end of a cool-down for this machine (24 hours, doubled for each earlier one in 7 days,
at most 7 days), kept in `state.json`. Until then the worker asks only for `transcribe_audio`,
`estimate_level` and `enrich_sentences`. `worker status` shows it. The worker never uses proxies,
other IPs or account cookies to get around a limit.

Playlist videos come to the worker as normal `transcribe` jobs; the api makes them only when no
other job waits, and at most `PLAYLIST_DAILY_BUDGET` a day. Only a worker that asks for
`list_youtube_source` (this version or later) gets them: update the worker before the first import.

`worker import-audio <folder>` adds the audio files of a folder to the master library (see
[Import an audio folder](#import-an-audio-folder)).

Lesson pipeline (PRD §7, research R9; spec 004 R12 for the level step):

```
mono 16 kHz WAV → mlx-whisper → whisperx.align() → interpolate unaligned words
→ rule-based sentences → spaCy proper nouns → mlx-lm translation
→ vocabulary (spaCy + wordfreq pick candidates, mlx-lm suggests items)
→ CEFR level estimate (mlx-lm, when the api asks for it) → POST result (or POST fail)
→ delete the work folder (finally)
```

Vocabulary (`vocabItems`) and the level estimate use the same `llmModel` as translation. If the
vocabulary step fails, the worker still posts the lesson with `vocabItems: []`. The level step
never fails a lesson: a model error or an invalid answer means "no estimate".

### Level step

The api sends `levelEstimate { enabled, runs, maxWords }` in each `transcribe*` job payload
(api variables `LEVEL_ESTIMATE_ENABLED`, `LEVEL_ESTIMATE_RUNS`, `LEVEL_ESTIMATE_MAX_WORDS`).
When it is absent or invalid, the step is off for that job. The folder import reads the same
settings from the api lookup answer; an older api without them gives the defaults (on, 1 run,
6,000 words).

1. Code measures numbers from the words and timings (`pipeline/level_metrics.py`).
2. Prompt `level-v1` gets the transcript (or an even sample of whole sentences when it has more
   than `maxWords` words) and the numbers.
3. Code checks the JSON answer: level `A1`–`C2`, confidence `low` / `medium` / `high`, 1–3
   reasons in Vietnamese, at most 10 hard words found in the transcript. Any failed check makes
   the whole answer invalid; code never repairs it.
4. With `runs` > 1 the prompt runs N times and the valid answer with the middle level is kept.

The estimate is a suggestion for the admin. Transcript text is never logged.

### Quiz step (spec 007)

The listening quiz is written by the same local `llmModel`, after the level step. The api sends
`quiz { enabled, … }` in each `transcribe*` job payload and in the folder import lookup, and a
`create_quiz` job asks for the quiz of a lesson that is already ready. All settings are api
variables (`QUIZ_*`, see `apps/api/README.md`); the worker has none of its own. Missing or invalid
settings mean off. A failed quiz never fails a lesson. Question and transcript text is never
logged.

### Stages

At each step the worker reports the stage to the api (`POST /api/ingest/jobs/{id}/stage`), so
learners see "Đang xử lý: …" in the lesson list. The call is best effort: a failed call never
fails the job. Stages, in order: `checking`, `downloading`, `transcribing`, `aligning`,
`splitting`, `translating`, `vocabulary`, `estimating_level`, `writing_quiz`, `uploading_audio`.
A `create_quiz` job reports `writing_quiz` only. A YouTube job
reports `checking` before `downloading`; a `transcribe_audio` job reports `downloading` first.

## Requirements

- macOS on Apple Silicon for the real pipeline. Tests run anywhere (they use fakes).
- Homebrew tools: `brew install yt-dlp ffmpeg deno` (Deno is the JS runtime yt-dlp needs;
  `ffmpeg` also installs `ffprobe`, used for audio files).
  Update yt-dlp every week (`brew upgrade yt-dlp`, PRD R-04).
- `uv` and Python 3.11.

## Install on the Mac mini

```bash
cd apps/worker
uv sync --extra pipeline                       # heavy, Apple-Silicon-only libraries + spaCy model en_core_web_sm 3.8.0
uv run worker register --api https://<your-domain> --name "Mac mini"
# confirm the user code in the web app: Settings → Workers
```

`register` stores the device token in the macOS Keychain (service `dictation-worker`) and the
api URL in `~/Library/Application Support/dictation-worker/config.json`. No secret is ever
written to that file, to the plist or to the logs.

## Settings

All settings are in `~/Library/Application Support/dictation-worker/config.json` (camelCase).
`DICTATION_API_URL` overrides `apiUrl`.

| Key | Default | Notes |
|---|---|---|
| `apiUrl` | written by `register` | |
| `asrModel` | **none — required** | mlx-whisper model (HF repo or local path). The first spike run used `mlx-community/whisper-large-v3-turbo` (`spikes/asr_align.md`). TODO(T012): confirm on the Mac mini. |
| `alignModel` | `null` | wav2vec2 model for `whisperx.align()`; `null` = whisperx's default English model. TODO(T012): confirm. |
| `llmModel` | **none — required** | mlx-lm model for translation, vocabulary and the level estimate. Spike T013 chose `mlx-community/gemma-4-12B-it-4bit` (`spikes/local_llm.md`); the worker turns its thinking mode off. |
| `llmMaxTokens` | 2048 | max tokens per translation batch. TODO(T013): check for 10 sentences. |
| `translationBatchSize` | 10 | sentences per LLM prompt (research R9). |
| `vocabLevel` | `B1` | learner level for the vocabulary pre-filter: a word whose `wordfreq` Zipf frequency is at or above the level's threshold (A1 5.5 … C2 3.0, `pipeline/vocab.py`) is treated as known. TODO(T013): check on real lessons. |
| `vocabBatchSize` | 10 | sentences per vocabulary prompt. |
| `vocabMaxPerSentence` | 6 | most vocabulary items kept per sentence after validation. |
| `spacyModel` | `en_core_web_sm` | spaCy model for proper nouns. `en_core_web_sm` 3.8.0 comes with `uv sync --extra pipeline`; another model must be installed into the environment by hand (`uv pip install <wheel URL>`; `spacy download` needs pip, which uv environments do not have). |
| `dailyVideoLimit` | none | optional machine limit: jobs this machine claims per local day (FR-016, spec 004 R7). Missing or `null` = no machine limit, so only the api's global cap for all workers (`WORKER_DAILY_JOB_CAP`, default 50) applies (fast 20261225-220000). When both are set, **the lower of the worker and api caps applies**. `0` pauses the worker. |
| `randomDelayMaxS` | 600 | random wait (0..value s) after a job is claimed, before the download (FR-016, PRD R-05). |
| `segmentation.pauseS` / `maxWords` / `maxSeconds` | 0.6 / 30 / 15 | data-model §7 (#20261211-165505; was 15 / 8). |
| `segmentation.minWords` | 3 | smallest piece a preferred cut (comma / connector) may leave. |
| `segmentation.cutPauseS` / `tightGapS` | 0.15 / 0.08 | among cuts of the same kind, prefer one with at least `cutPauseS` of silence; boundaries with less silence than `tightGapS` are logged (#20261211-165505). |
| `segmentation.connectors` | built-in English list | words a long sentence may be cut before. |
| `segmentation.noCutAfter` | built-in English list | articles, determiners, prepositions: a long sentence is not cut right after them ("one of the \| biggest"). `[]` turns the rule off. |
| `asr.lowConfidenceScore` | 0.3 | words below it are shown faded (F-17). Measured in spike T012 (`spikes/asr_align.md`). |
| `asr.tailMinMeanScore` | 0.3 | a trailing sentence whose mean word score is below it is dropped as a Whisper hallucination (`pipeline/tail.py`). `0` turns the rule off. |
| `ytDlpPath` / `ffmpegPath` / `ffprobePath` | `yt-dlp` / `ffmpeg` / `ffprobe` | looked up on `PATH`. |
| `serve.pollMinS` / `serve.pollMaxS` | 60 / 120 | `worker serve` idle wait: the shortest and the longest (10–3600; keep `pollMaxS` ≤ 120 so a new job starts within 2 minutes). |
| `listSleepRequestsS` | 2 | seconds between YouTube page requests while listing a playlist or channel (0.5–30). |
| `downloadTimeoutS` | 1800 | per yt-dlp / ffmpeg / ffprobe call. |
| `audioExtensions` | `.mp3 .m4a .wav .aac .ogg .flac` | files `import-audio` takes (case-insensitive); other files are skipped. |
| `audioBitrateKbps` | 64 | playback copy (AAC in M4A, spec 002 R4); 16–320. |
| `audioChannels` | 1 | playback copy channels; 1 or 2. |
| `audioLanguageCheck` | `true` | refuse audio that is not English (`not English`, spec 002 R11). |
| `audioDir` | system temp | parent folder for the per-job (and per-file import) work folder. |
| `logDir` | `~/Library/Logs/dictation-worker` | daily log file `worker-YYYY-MM-DD.log`. |

`segmentation` and `asr` values sent by the api in the job payload (`payload.config`) win over
this file for that job. Invalid payload values are ignored with a warning. Length limits
(`limits.maxDurationS`) and the level settings (`levelEstimate`) come only from the api
(api variables `YOUTUBE_MAX_DURATION_MIN`, `LEARNER_AUDIO_MAX_DURATION_MIN`,
`LIBRARY_MAX_DURATION_MIN`, `LEVEL_ESTIMATE_*`), so the operator changes them in one place.

`worker run-once` and `worker import-audio` refuse to start (exit code 2) while `asrModel` or
`llmModel` is missing. There is no built-in model name on purpose: the spikes decide them.

Example (`asrModel` stays a placeholder until spike T012 is done on the Mac mini):

```json
{
  "apiUrl": "https://dictation.example.com",
  "asrModel": "<from spike T012>",
  "llmModel": "mlx-community/gemma-4-12B-it-4bit"
}
```

## Run by hand

```bash
uv run worker run-once            # up to N jobs today, one at a time, with the random delay
uv run worker run-once --no-delay # same, without the random delay (manual testing)
```

Exit codes: `0` done (also when the queue is empty, the daily limit is reached, or the api
answers that its daily job cap is reached), `1` api or registration problem, `2` missing or
invalid settings.

The run stops when this machine reached `dailyVideoLimit` today, or when the api answers
`204` with `X-Daily-Cap-Reached: 1` (the global `WORKER_DAILY_JOB_CAP` is used up). The api
cap counts the jobs of all workers, so the lower of the two limits applies.

## Import an audio folder

`worker import-audio` turns the audio files of a folder into **master library** lessons
(spec 002 US1, spec 004 R11; contract `specs/002-audio-file-dictation/contracts/import-audio-cli.md`).

```bash
uv run worker categories                                       # list the library categories and their ids
uv run worker import-audio "<folder>" --dry-run                # what would be imported, skipped or rejected
uv run worker import-audio "<folder>" --category-id <uuid>     # transcribe, upload and add the lessons
uv run worker import-audio "<folder>" --category "Business"    # the same, by category name
uv run worker import-audio "<folder>" --category "Podcasts" --create-category   # a new category
```

Every import needs a category (spec 006 Story 1):

- `--category-id <uuid>`: an id from `worker categories`. An unknown id stops the import before the
  first file (exit `2`).
- `--category NAME`: letter case and spaces at both ends do not matter. A name that does not exist
  stops the import (exit `2`) and shows close names, for example `Did you mean: Business?`.
- `--category NAME --create-category`: creates the category with the first lesson that is stored.
  An existing name is used as it is.
- No option, at a terminal: the worker shows the numbered list (`0. Không có chủ đề` = no
  category) and asks `Chọn chủ đề (số):`.
- No option and no terminal (launchd, a script): the import stops before the first file with
  `Choose a category for this import (--category-id or --category).` (exit `2`); nothing changes.

`--dry-run` checks the category too and prints `Category: "Travel" (<id>)`. Files that are already
imported keep their category; change it on the admin library page. The api must be at spec 006 or
newer.

Before the first import, the operator must let this device serve the library, on the server:

```bash
npm run device:library -w apps/api -- --list
npm run device:library -w apps/api -- --id <device-uuid>
```

Without it the import stops before the first file: "This worker is not allowed to add to the
library. Ask the operator to run device:library." (exit `1`). The api must also have the audio
store configured (`AUDIO_STORE_*`, see `apps/api/README.md`).

How it works:

- Only the top level of the folder is read; hidden files and sub-folders are left out. Files
  run one at a time, in name order. The original files are only read.
- Files with another extension than `audioExtensions` are listed as `skipped: not a supported
  audio file`.
- Each file is fingerprinted (SHA-256). A file whose content is already a library lesson, or a
  second copy in the same run, is `skipped: already imported`. A second run finishes the files
  that have no lesson yet.
- Per file: `ffprobe` length check (the api's `LIBRARY_MAX_DURATION_MIN`, from the lookup
  answer) → ASR WAV → language check → lesson pipeline with the level step → playback M4A →
  upload → lesson saved. The work folder is deleted in every case.
- It uses the same run lock as `run-once`, so the two never run together. It does not touch the
  daily counter of `run-once`.

Output, one line per file, then a summary (the same lines go to the daily log):

```text
[4/25] Episode 04 - At the Airport.mp3 … imported (3m12s, 142 sentences, level B1, estimate)
[5/25] cover.jpg … skipped: not a supported audio file
[6/25] Episode 05.mp3 … skipped: already imported
[7/25] Episode 06.mp3 … failed: no speech found
Imported 21, skipped 3, failed 1 (in 1h04m).
Failed:
  Episode 06.mp3 — no speech found
```

Other failure reasons: `not English`, `too long (max <n> min)`, `cannot read file`,
`playback file too large (…)`, `storage full`, `rejected by the api: …`. Upload URLs, tokens and transcripts are never printed or logged.

Exit codes:

| Code | Meaning |
|---|---|
| `0` | finished; no file failed (skipped files are fine) |
| `1` | not registered, device token rejected, the device is not a library device, or the api cannot be reached at the start |
| `2` | invalid or missing settings |
| `3` | folder missing, not readable, or has no supported audio file; nothing changed |
| `4` | finished, but at least one file failed; also when the api or the audio store becomes unreachable (the run stops and the rest are listed as "not processed") |
| `5` | another worker run is active (run lock held); nothing changed |
| `130` | stopped with Ctrl-C; the current work folder is cleaned, files finished before are kept |

"Storage full" is not a stop: that file fails and the run goes on.

## Always-on mode with launchd (spec 006 Story 2)

`worker serve` runs all the time and takes a new job within about 2 minutes. Between jobs it
asks the api every `serve.pollMinS` seconds (60), and after each empty answer it waits twice as
long, up to `serve.pollMaxS` (120). It keeps every limit: `dailyVideoLimit`, the api's daily cap,
and the random wait before a YouTube download. When a limit is reached, the api cannot be reached,
or the device token is rejected, it writes one log line and keeps waiting; it never ends by
itself.

```bash
uv run worker serve    # normally started by launchd only; Ctrl-C stops it
uv run worker status   # running or stopped, the current job, today's count, YouTube cool-down
```

`worker status` reads only local files (`status.json`, `serve.lock`), so it works when the api is
down. Exit `0` running, `3` stopped. A second `worker serve` exits `5`.

- A stop (`launchctl bootout`, `kickstart -k`, Ctrl-C) while a job runs gives the job back to the
  api (`worker_stopped`; the attempt is not counted) and deletes its work folder.
- More than 5 starts in 10 minutes (a crash loop) make the next start wait before its first job
  (2 minutes, then longer, at most 30 minutes); the log says why.
- `worker import-audio` and `worker run-once` can run while `serve` runs: `serve` takes the run
  lock only for one job at a time, and skips its cycles while the other run holds it ("waiting
  for another worker run").
- `worker run-once` stays for manual tests.

The template is `infra/launchd/com.dictation.worker.plist` (`RunAtLoad`, `KeepAlive`,
`ThrottleInterval=60`, `ExitTimeOut=120`). launchd does not expand `~`, so fill in the absolute
paths when you install it. To move from the old hourly template, run the same steps; `bootout`
first removes the old agent:

```bash
WORKER_DIR="$(cd apps/worker && pwd)"
mkdir -p ~/Library/Logs/dictation-worker ~/Library/LaunchAgents
sed -e "s|__WORKER_DIR__|$WORKER_DIR|g" -e "s|__HOME__|$HOME|g" \
  infra/launchd/com.dictation.worker.plist > ~/Library/LaunchAgents/com.dictation.worker.plist
plutil -lint ~/Library/LaunchAgents/com.dictation.worker.plist
launchctl bootout gui/$(id -u)/com.dictation.worker 2>/dev/null || true
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.dictation.worker.plist
uv run worker status
```

Useful commands:

```bash
launchctl kickstart -k gui/$(id -u)/com.dictation.worker   # restart (after a deploy)
launchctl print gui/$(id -u)/com.dictation.worker          # status, last exit code
launchctl bootout gui/$(id -u)/com.dictation.worker        # uninstall
```

Notes:

- It is a LaunchAgent (user session), so it can read the Keychain. The first run may show a
  Keychain prompt for `.venv/bin/python`; choose "Always Allow".
- Turn on "Prevent automatic sleeping" on the Mac mini. After sleep the loop goes on by itself.
- Only one job runs at a time (a file lock in the settings folder); the daily counter is in
  `state.json` in the same folder and resets on a new local day. A claimed job counts even when
  it fails, because it may already have contacted YouTube.

## YouTube policy for operators (spec 006)

The library worker contacts YouTube from the home IP. To keep that IP from being blocked:

- Start small: `WORKER_DAILY_JOB_CAP` 20 and `PLAYLIST_DAILY_BUDGET` 10 on the api, and
  optionally `dailyVideoLimit` 20 here (no machine limit when it is not set). Raise them slowly, only after some weeks without a cool-down.
- Keep `randomDelayMaxS` (random wait before each download) and `listSleepRequestsS` (wait between
  list pages) at their defaults or higher.
- One worker per home network. Do not run a second machine on the same IP to go faster.
- Never use proxies, VPNs or other IPs, cookies of a signed-in YouTube account, or a changed user
  agent to get around a limit. The worker has no option for these, and none should be added.
- When YouTube limits the machine, the worker stops YouTube jobs by itself (cool-down: 24 hours,
  doubled for each earlier one in 7 days, at most 7 days). Audio uploads and editor jobs go on.
  The admin Dashboard page shows a banner until it ends. Do not restart or reinstall the worker to
  end it early: the api keeps the cool-down.
- Many cool-downs in a few weeks mean the caps are too high: lower them.
- The right to use each playlist's content is an open legal item (spec 006 FR-034); decide it
  before the library is opened beyond the private group.

## Logs

- `~/Library/Logs/dictation-worker/worker-YYYY-MM-DD.log` — one file per day (NFR-10).
- `launchd.out.log` / `launchd.err.log` in the same folder — only output outside the app logger
  (for example a crash at start-up).

Logs contain job IDs, counts and error messages; never the device token or transcript text.

## Failure handling

| Case | Worker action |
|---|---|
| Private / sign-in-only video, not embeddable, removed, age-restricted, invalid ID, no speech | `POST fail` with `retryable=false` (job fails at once) |
| Longer than the limit in the payload (`too_long`), not an audio file (`not_audio`), uploaded audio not English (`not_english`) | `POST fail` with `retryable=false` and the code; a YouTube video is checked before any download |
| The uploaded file cannot be downloaded, or the playback upload fails (storage full / unavailable) | `POST fail` with `retryable=true` |
| Network error, YouTube bot check, tool missing, timeout, ASR/alignment crash | `POST fail` with `retryable=true` (api retries up to 3 attempts) |
| Translation batch fails or returns invalid JSON | that batch's sentences get `translationVi: null`; the job still succeeds (FR-013a) |
| api returns 409 / 422 on the result | logged; the api owns the job state (reaper / attempts) |
| api unreachable | logged; the run stops; the api reaper returns the job to the queue after 2 h |

The job's audio folder is deleted in a `finally` block in every case above (FR-017).

## Quiz quality review (spec 007)

Before the quiz is switched on for learners, a person checks the questions of at least 10 lessons
(`specs/007-listening-comprehension/quickstart.md` §3).

```bash
# 1. on the machine with the database (library lessons only)
npm run quiz:export -w apps/api -- --out ~/quiz-review/lessons.json --limit 10
# 2. build their quizzes with the local model
(cd apps/worker && uv run python -m worker.pipeline.quiz_eval \
  --input ~/quiz-review/lessons.json --out ~/quiz-review)
```

`quiz_eval` writes `review-<time>.md` into `--out` and prints counts and timings only. It uses the
default `QUIZ_*` values of the api. `--guess-runs 0..5` changes the strictness of the guess check,
`--model <name>` tries another model, `--config-dir <folder>` reads another worker config. Both
files hold lesson content: keep them outside the repository (both commands refuse a path inside
it) and delete them after the review. Exit code: `0` done, `1` the model did not answer for some
lesson, `2` bad arguments or input.

## Development

```bash
uv sync                                 # no heavy libraries needed
uv run pytest
uv run ruff check . && uv run ruff format --check .
uv run python scripts/gen_models.py --check   # models match packages/contracts schema
```

## Open items (need the spikes or the Mac mini)

- TODO(T012): choose `asrModel` and confirm `alignModel`; check word-timing quality, run time
  and RAM; recheck `asr.lowConfidenceScore` (0.3 from one video) and `asr.tailMinMeanScore` on
  more videos (whisperx scores are alignment scores).
- TODO(T013): `llmModel` is chosen (`mlx-community/gemma-4-12B-it-4bit`, `spikes/local_llm.md`);
  one full run on a real video (translation + vocabulary) on the worker machine is still needed.
  Check RAM with the ASR model still loaded (both stay in memory during one run).
- Verify on the Mac mini: the `mlx-whisper`, `whisperx` and `mlx-lm` calls in
  `src/worker/pipeline/{transcribe,align,translate}.py` match the installed library versions
  (they are not exercised by the unit tests).
- Verify the launchd agent: Keychain access, PATH for Homebrew tools, log files.
