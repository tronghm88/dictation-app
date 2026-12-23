# Quickstart: Worker — category on import, always-on mode, playlist import

How to try the feature end to end on a dev machine and on the Mac mini. Commands follow the
existing READMEs (`apps/api/README.md`, `apps/worker/README.md`).

## 1. Database and api

```bash
npm run prisma:migrate -w apps/api          # dev: applies <ts>_playlist_import and <ts>_playlist_import_keep_history
npm run dev -w apps/api
```

Production migration needs human approval (constitution workflow): back up first (`pg_dump`),
then `npm run prisma:deploy -w apps/api`, as for earlier features.

New api variables (`.env.example` and the README table): `PLAYLIST_DAILY_BUDGET=10`,
`PLAYLIST_MAX_ITEMS=200`, `YOUTUBE_COOLDOWN_HOURS=24`, `YOUTUBE_COOLDOWN_MAX_DAYS=7`,
`WORKER_OFFLINE_WARN_MIN=30`. Recommended at the start: `WORKER_DAILY_JOB_CAP=20`.

## 2. Category on a folder import (Story 1)

```bash
cd apps/worker
uv run worker categories
uv run worker import-audio ~/Audio/travel --dry-run --category-id <id of Travel>
uv run worker import-audio ~/Audio/travel --category "travel"          # existing name
uv run worker import-audio ~/Audio/travel --category "Bussiness"       # → exit 2 + "Did you mean: Business?"
uv run worker import-audio ~/Audio/podcasts --category "Podcasts" --create-category
uv run worker import-audio ~/Audio/travel < /dev/null                  # no terminal → exit 2
```

Check on `/admin/library` that the lessons have the right category and that no extra category
was made.

## 3. Always-on worker (Story 2)

```bash
uv run worker serve                          # foreground test; Ctrl-C stops cleanly
uv run worker status                         # in another terminal
```

Install as a service on the Mac mini (replaces the hourly `run-once`):

```bash
WORKER_DIR="$(cd apps/worker && pwd)"
launchctl bootout gui/$(id -u)/com.dictation.worker 2>/dev/null || true
sed -e "s|__WORKER_DIR__|$WORKER_DIR|g" -e "s|__HOME__|$HOME|g" \
  infra/launchd/com.dictation.worker.plist > ~/Library/LaunchAgents/com.dictation.worker.plist
plutil -lint ~/Library/LaunchAgents/com.dictation.worker.plist
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.dictation.worker.plist
```

Checks: add one YouTube link on `/admin/library` → the job starts within 2 minutes (plus the
random wait); `kill -9 <pid>` → `worker status` shows running again within a minute; restart
the Mac → it runs after sign-in; run `import-audio` while `serve` runs → the two never process at
the same time.

## 4. Playlist import (Story 3)

1. Sign in to `/admin` → the **Tổng quan** page opens.
2. **Nhập từ YouTube** → paste a small public playlist (3–5 short videos), choose a category →
   **Đọc danh sách**.
3. Wait for the worker to list it (state "Chờ xác nhận"), check the counts and reasons →
   **Bắt đầu nhập**.
4. With `PLAYLIST_DAILY_BUDGET=2`, two videos are prepared today; the rest wait for the next days.
   Add a single link meanwhile → it is processed first.
5. Try pause / resume / cancel, and a second import (it shows "Đang chờ (vị trí 1)").

## 5. Warnings on the Dashboard page

- Stop the worker (`launchctl bootout …`) and wait `WORKER_OFFLINE_WARN_MIN` → "Worker chưa liên
  lạc từ …". Start it again → the banner goes away within a minute of the next poll.
- Cool-down without hitting YouTube: in a test, post `fail` with `code: "youtube_limited"` from
  the fake worker (api integration test) → cool-down banner with the end time; `worker status`
  shows "YouTube: paused until …".
- A playlist video that fails (for example a removed video in the list) → "Import … có 1 video
  lỗi"; opening the import clears it.

## 6. Tests

```bash
npm run test:all -w apps/api   # unit + integration (Testcontainers)
npm test -w apps/web
npm run e2e -w apps/web        # Playwright, admin import flow with a fake worker
cd apps/worker && uv run pytest && uv run ruff check
```
