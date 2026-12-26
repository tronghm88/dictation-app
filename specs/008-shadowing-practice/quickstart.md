# Quickstart: check Shadowing

## Setup

- `npm run build -w @dictation/contracts`, then run api and web as usual.
- Database: apply the new migration to the local database. If Prisma offers to **reset** the
  database, do not accept: it would delete the lessons.
- Optional: `SHADOWING_MAX_MINUTES=1` to test the limit quickly.

## Checks (desktop browser)

| # | Do | Expect |
|---|---|---|
| 1 | Open a lesson with no dictation progress | Shadowing tab is there (AC-1) |
| 2 | Record 30 s, pause, resume, stop, play | Video and microphone stop and go together |
| 3 | Record 20 s, close the tab, open again | The recording is there, at most 10 s short |
| 4 | Let a recording reach the limit | It stops and is kept |
| 5 | Watch the network tab while recording | Only `/activity` and `/tab`; no audio |
| 6 | Record 2 minutes, open the streak page | 2 more active minutes |
| 7 | Sign in with another account, same lesson | No recording |
| 8 | Refuse the microphone | A message; the video does not play on |
| 9 | Open on a phone | "Use a computer" message |
| 10 | Menu | "Luyện tập" |
| 11 | From an open lesson, count the actions needed to start recording | 3 or fewer (SC-001) |
| 12 | Record the full 30 minutes once, then play it | It stops by itself and plays to the end (SC-004) |

Run 2 and 3 in Chrome, Safari and Firefox. In 2, also minimise the window while recording: it goes on.

## Automated

`npm test` in `apps/web` and `apps/api`; `npm run e2e` in `apps/web` with Chromium's fake
microphone. In a git worktree, use its own port (else the server on 5173 is reused).
