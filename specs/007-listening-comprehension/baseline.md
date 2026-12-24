# Baseline and check results: Listening Quiz

## Before any feature change (T002), 2026-12-24, commit `2e854ec`

| Check | Result |
|---|---|
| `npm test` (unit and contract, all workspaces) | pass: api 519, web 656, other packages 243 and 79 |
| `npm run lint`, `npm run typecheck`, `npm run build` | pass |
| `npm run test:integration -w apps/api` | pass: 747 tests, 69 suites |
| `npm run e2e -w apps/web` | pass: 30 |
| `uv run pytest` (worker) | pass: 544 |
| `uv run ruff check .`, `gen_models.py --check` | pass |

## After implementation (T079), 2026-12-24, not committed

| Check | Result |
|---|---|
| `npm test` | pass: api 652, web 797, other packages 243 and 79 |
| `npm run lint`, `npm run typecheck`, `npm run build` | pass (web build warns: main chunk over 500 kB) |
| `npm run test:integration -w apps/api` | pass: 884 tests, 77 suites |
| `npm run e2e -w apps/web` | pass: 34 |
| `uv run pytest` (worker) | pass: 681 |
| `uv run ruff check .`, `gen_models.py --check` | pass |

No existing dictation test changed its expected behaviour, apart from added mocks for the new
requests (SC-007, as reported by the implementing agents; needs human review of the diff).

Flaky tests seen once each: `practice.spec.ts` (api integration, 5 cases, cause unknown) and a
new `usePlayer.test.tsx` case (a wait was added).

Not verified: a real YouTube player, a real phone (T034), a real expired audio link, a screen
reader, and the running app with a real login.
