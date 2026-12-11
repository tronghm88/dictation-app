# Dictation home worker

Python 3.11 worker that prepares dictation lessons from YouTube videos on the owner's Mac mini
(Apple Silicon). It pulls `transcribe` jobs from the api, runs every AI step locally, posts the
result and deletes the audio. It never writes to the database and needs no inbound port
(constitution Principles I and VI; `specs/001-youtube-dictation-system/contracts/ingest-api.md`).

Pipeline per job (PRD §7, research R9):

```
yt-dlp metadata check → yt-dlp bestaudio → ffmpeg mono 16 kHz → mlx-whisper → whisperx.align()
→ interpolate unaligned words → rule-based sentences → spaCy proper nouns → mlx-lm translation
→ vocabulary (spaCy + wordfreq pick candidates, mlx-lm suggests items) → POST result (or POST fail) → delete the audio folder (finally)
```

Vocabulary (`vocabItems`) uses the same `llmModel` as translation. If the vocabulary step fails,
the worker still posts the lesson with `vocabItems: []`.

## Requirements

- macOS on Apple Silicon for the real pipeline. Tests run anywhere (they use fakes).
- Homebrew tools: `brew install yt-dlp ffmpeg deno` (Deno is the JS runtime yt-dlp needs).
  Update yt-dlp every week (`brew upgrade yt-dlp`, PRD R-04).
- `uv` and Python 3.11.

## Install on the Mac mini

```bash
cd apps/worker
uv sync --extra pipeline                       # heavy, Apple-Silicon-only libraries
uv run python -m spacy download en_core_web_sm # or the model you set in spacyModel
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
| `asrModel` | **none — required** | mlx-whisper model (HF repo or local path). TODO(T012): set from the spike result. |
| `alignModel` | `null` | wav2vec2 model for `whisperx.align()`; `null` = whisperx's default English model. TODO(T012): confirm. |
| `llmModel` | **none — required** | mlx-lm model for translation. TODO(T013): set from the spike result. |
| `llmMaxTokens` | 2048 | max tokens per translation batch. TODO(T013): check for 10 sentences. |
| `translationBatchSize` | 10 | sentences per LLM prompt (research R9). |
| `vocabLevel` | `B1` | learner level for the vocabulary pre-filter: a word whose `wordfreq` Zipf frequency is at or above the level's threshold (A1 5.5 … C2 3.0, `pipeline/vocab.py`) is treated as known. TODO(T013): check on real lessons. |
| `vocabBatchSize` | 10 | sentences per vocabulary prompt. |
| `vocabMaxPerSentence` | 6 | most vocabulary items kept per sentence after validation. |
| `spacyModel` | `en_core_web_sm` | spaCy model for proper nouns. |
| `dailyVideoLimit` | 1 | N transcribe jobs per local day (FR-016, data-model §7). `0` pauses the worker. |
| `randomDelayMaxS` | 600 | random wait (0..value s) after a job is claimed, before the download (FR-016, PRD R-05). |
| `segmentation.pauseS` / `maxWords` / `maxSeconds` | 0.6 / 30 / 15 | data-model §7 (#20261211-165505; was 15 / 8). |
| `segmentation.minWords` | 3 | smallest piece a preferred cut (comma / connector) may leave. |
| `segmentation.connectors` | built-in English list | words a long sentence may be cut before. |
| `segmentation.noCutAfter` | built-in English list | articles, determiners, prepositions: a long sentence is not cut right after them ("one of the \| biggest"). `[]` turns the rule off. |
| `asr.lowConfidenceScore` | 0.3 | words below it are shown faded (F-17). Measured in spike T012 (`spikes/asr_align.md`). |
| `asr.tailMinMeanScore` | 0.3 | a trailing sentence whose mean word score is below it is dropped as a Whisper hallucination (`pipeline/tail.py`). `0` turns the rule off. |
| `ytDlpPath` / `ffmpegPath` | `yt-dlp` / `ffmpeg` | looked up on `PATH`. |
| `downloadTimeoutS` | 1800 | per yt-dlp / ffmpeg call. |
| `audioDir` | system temp | parent folder for the per-job audio folder. |
| `logDir` | `~/Library/Logs/dictation-worker` | daily log file `worker-YYYY-MM-DD.log`. |

`segmentation` and `asr` values sent by the api in the job payload (`payload.config`) win over
this file for that job. Invalid payload values are ignored with a warning.

`worker run-once` refuses to start (exit code 2) while `asrModel` or `llmModel` is missing.
There is no built-in model name on purpose: the spikes decide them.

Example (model names are placeholders until the spikes are done):

```json
{
  "apiUrl": "https://dictation.example.com",
  "asrModel": "<from spike T012>",
  "llmModel": "<from spike T013>",
  "dailyVideoLimit": 1
}
```

## Run by hand

```bash
uv run worker run-once            # up to N jobs today, one at a time, with the random delay
uv run worker run-once --no-delay # same, without the random delay (manual testing)
```

Exit codes: `0` done (also when the queue is empty or the daily limit is reached), `1` api or
registration problem, `2` missing or invalid settings.

## Scheduling with launchd

The template is `infra/launchd/com.dictation.worker.plist` (`RunAtLoad`, `StartInterval=3600`).
launchd does not expand `~`, so fill in the absolute paths when you install it:

```bash
WORKER_DIR="$(cd apps/worker && pwd)"
mkdir -p ~/Library/Logs/dictation-worker ~/Library/LaunchAgents
sed -e "s|__WORKER_DIR__|$WORKER_DIR|g" -e "s|__HOME__|$HOME|g" \
  infra/launchd/com.dictation.worker.plist > ~/Library/LaunchAgents/com.dictation.worker.plist
plutil -lint ~/Library/LaunchAgents/com.dictation.worker.plist
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.dictation.worker.plist
```

Useful commands:

```bash
launchctl kickstart -k gui/$(id -u)/com.dictation.worker   # run now (after a deploy)
launchctl print gui/$(id -u)/com.dictation.worker          # status, last exit code
launchctl bootout gui/$(id -u)/com.dictation.worker        # uninstall
```

Notes:

- It is a LaunchAgent (user session), so it can read the Keychain. The first run may show a
  Keychain prompt for `.venv/bin/python`; choose "Always Allow".
- Turn on "Prevent automatic sleeping" on the Mac mini; launchd runs a missed interval after
  wake-up (PRD §7).
- Only one run works at a time (a file lock in the settings folder); the daily counter is in
  `state.json` in the same folder and resets on a new local day. A claimed job counts even when
  it fails, because it may already have contacted YouTube.

## Logs

- `~/Library/Logs/dictation-worker/worker-YYYY-MM-DD.log` — one file per day (NFR-10).
- `launchd.out.log` / `launchd.err.log` in the same folder — only output outside the app logger
  (for example a crash at start-up).

Logs contain job IDs, counts and error messages; never the device token or transcript text.

## Failure handling

| Case | Worker action |
|---|---|
| Private / sign-in-only video, not embeddable, removed, age-restricted, invalid ID, no speech | `POST fail` with `retryable=false` (job fails at once) |
| Network error, YouTube bot check, tool missing, timeout, ASR/alignment crash | `POST fail` with `retryable=true` (api retries up to 3 attempts) |
| Translation batch fails or returns invalid JSON | that batch's sentences get `translationVi: null`; the job still succeeds (FR-013a) |
| api returns 409 / 422 on the result | logged; the api owns the job state (reaper / attempts) |
| api unreachable | logged; the run stops; the api reaper returns the job to the queue after 2 h |

The job's audio folder is deleted in a `finally` block in every case above (FR-017).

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
- TODO(T013): choose `llmModel`; check `llmMaxTokens`, JSON validity and Vietnamese quality;
  check RAM with the ASR model still loaded (both stay in memory during one run).
- Verify on the Mac mini: the `mlx-whisper`, `whisperx` and `mlx-lm` calls in
  `src/worker/pipeline/{transcribe,align,translate}.py` match the installed library versions
  (they are not exercised by the unit tests).
- Verify the launchd agent: Keychain access, PATH for Homebrew tools, log files.
