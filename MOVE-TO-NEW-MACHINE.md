# Moving dictation-app to a new machine

This archive holds every file tracked by git plus the `.git` folder (full history, all
branches: `main`, `001-youtube-dictation-system`, `002-audio-file-dictation`, the `fast/*`
branches). The checked-out branch is `002-audio-file-dictation`. It does NOT hold
`node_modules`, `apps/worker/.venv`, build output (`dist/`), caches, logs, `.env` files or any AI model.
After unzipping, `git status` should be clean and `git log --oneline -3 main` should start with
`e8daf89`.

## 1. Tools

- Node.js 22 (`.nvmrc`) and npm
- Docker (local Postgres)
- Python 3.11 (`apps/worker/.python-version`) and `uv`
- Worker only, macOS on Apple Silicon: `brew install yt-dlp ffmpeg deno`

## 2. API and web

```bash
npm install                      # from package-lock.json
npm run build -w @dictation/grading -w @dictation/contracts   # shared packages: api and web import their dist/
docker compose -f infra/compose/docker-compose.dev.yml up -d postgres
export DATABASE_URL=postgresql://dictation:dictation_dev_only@localhost:5432/dictation
export JWT_ACCESS_SECRET="$(openssl rand -hex 32)"   # any local value; keep the same one between runs
npm run prisma:migrate -w apps/api
npm run seed:user -w apps/api -- --email you@example.com
npm run dev -w apps/api          # http://localhost:3000/api
npm run dev -w apps/web          # http://localhost:5173
```

Note: `apps/api/.env.example` mentioned in quickstart.md does not exist in the repo; the API
reads `DATABASE_URL` and `JWT_ACCESS_SECRET` (required) from the environment. AI reports are
optional (`AI_REPORTS_ENABLED`, `AI_PROVIDER`, `AI_MODEL`, `AI_API_KEY`).
The database is NOT in this archive: the new machine starts empty (add the videos again).

## 3. Worker and the exact models

```bash
cd apps/worker
uv sync --extra pipeline                         # versions pinned in uv.lock, incl. spaCy model en_core_web_sm 3.8.0
uv run worker register --api http://localhost:3000 --name "My Mac"
```

Then put the model names in `~/Library/Application Support/dictation-worker/config.json`
(these are the values used on the old machine; `register` writes `apiUrl`):

```json
{
  "apiUrl": "http://localhost:3000",
  "asrModel": "mlx-community/whisper-large-v3-turbo",
  "llmModel": "mlx-community/gemma-4-12B-it-4bit",
  "dailyVideoLimit": 10
}
```

| Model | Name | Downloaded |
|---|---|---|
| Speech to text (mlx-whisper) | `mlx-community/whisper-large-v3-turbo` | automatically from Hugging Face on the first job |
| Translation and vocabulary (mlx-lm) | `mlx-community/gemma-4-12B-it-4bit` | automatically from Hugging Face on the first job (several GB) |
| Word timing (whisperx align) | whisperx default English wav2vec2 (`alignModel` not set) | automatically on the first job |
| Grammar / proper nouns (spaCy) | `en_core_web_sm` | by `uv sync --extra pipeline` above (pinned wheel in `pyproject.toml`; `spacy download` does not work in a uv environment, it needs pip) |

To download the two Hugging Face models before the first job:

```bash
cd apps/worker
uv run python -c "from huggingface_hub import snapshot_download as d; d('mlx-community/whisper-large-v3-turbo'); d('mlx-community/gemma-4-12B-it-4bit')"
```

The worker device token lives in the macOS Keychain, so it is not copied: run `register` again.

## 4. Audio file lessons (spec 002, in progress)

Only the spec, plan, tasks and the phase 1 spikes are done (`specs/002-audio-file-dictation/`,
see `tasks.md`). The audio store keys are NOT in this archive. Set them in the shell when needed:

```bash
export AUDIO_STORE_ENDPOINT=...  AUDIO_STORE_REGION=...  AUDIO_STORE_BUCKET=...
export AUDIO_STORE_ACCESS_KEY_ID=...  AUDIO_STORE_SECRET_ACCESS_KEY=...
apps/worker/spikes/audio_store/run.sh 20     # spike T001, still to run
```

The seek spike (T002) also needs the Playwright browsers:
`cd apps/web && npx playwright install chromium firefox webkit`.

## 5. Check

```bash
npm test -w packages/grading && npm test -w apps/web && npm test -w apps/api
cd apps/worker && uv run pytest -q
```
