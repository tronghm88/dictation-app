# Tasks: Learner name

<!-- Work the groups in order and tick each box as it is done; re-running /speckit-fast <id>
     picks up at the first open box. Each task says how it is verified. -->

## 1. Red

- [x] 1.1 Failing api tests for "Sign-up form fields" + "Name rule": `apps/api/test/integration/signup.spec.ts` — sign-up stores trimmed `name`; missing / invalid `name` → 422 at `/name`
- [x] 1.2 Failing api tests for "Change the name in Settings": `apps/api/test/integration/my-settings.spec.ts` — `GET` returns `name` (null for old accounts); `PATCH { name }` saves; invalid → 400; `PATCH { locale }` still works
- [x] 1.3 Failing api tests for "User management list columns / search": `apps/api/test/integration/admin-users.spec.ts` — items carry `name`; `q` matches part of the name, any case
- [x] 1.4 Guard for "Name is not shared with workers": `apps/api/test/integration/shared-worker.spec.ts` (envelope test) — see Evidence: it could not be red, because the envelope already has a fixed key list
- [x] 1.5 Failing web tests: `SignupPage.test.tsx` (name field, rule message, body has `name`), `ProfilePage.test.tsx` (new tab: load, save, "Đã lưu.", invalid), `AppLayout.test.tsx` (greeting / none), `UsersPage.test.tsx` (Tên column, "—")
- [x] 1.6 e2e: `apps/web/tests/e2e/signup-admin.spec.ts` sign up with a name, admin sees it and finds it by name, learner sees the greeting — tagged `@fast-20261219-113633` (written after group 2, see Evidence)

## 2. Build

- [x] 2.1 `schema.prisma` + migration `20261219120000_learner_name` (`display_name varchar(30) NULL`); migrations apply cleanly in the Testcontainers run
- [x] 2.2 `packages/contracts/openapi.yaml`: `LearnerName`, `SignupRequest.name`, `MySettings.name`, `PATCH /me/settings` body (`minProperties: 1`), `AdminUser.name`; types regenerated
- [x] 2.3 api: name rule (`common/name.ts`), sign-up controller + service; 1.1 passes
- [x] 2.4 api: settings controller + service (`update` replaces `setLocale`); 1.2 passes
- [x] 2.5 api: admin users `FIELDS`/`Row`/`toDto`/`list`; 1.3 passes; 1.4 passes
- [x] 2.6 web: name rule (`features/name.ts`), sign-up field, settings Hồ sơ tab + route, header greeting, admin column + search label; 1.5 passes

## 3. Verify

- [x] 3.1 Red tests and full suites green: `npm run typecheck` and `npm run lint` clean; `npm test` — api unit+contract 400/400, web 466/466, worker 243/243; api integration (`test:integration`) 576/576
- [x] 3.2 e2e: `signup-admin.spec.ts` 2/2 (incl. `@fast-20261219-113633`); full Playwright suite 21/21
- [x] 3.3 Changed files vs Predicted files — see Evidence (git diff in the worktree, because the code graph indexes the main checkout, not this worktree)

## 4. Writeback

- [x] 4.1 `specs/003-sign-up-user-admin/spec.md`: FR-002, FR-030, FR-031 rewritten in place with `(changed 2026-12-19, #20261219-113633; was: "…")`; FR-002a and FR-014–FR-016 added; US1 scenario 4, US2 scenario 6, US4 scenario 2a added, US4 scenario 1 changed; narratives of US1, US2, US4 and the Learner account entity updated
- [x] 4.2 Spec 003 has no `test-cases.md`. Updated `contracts/ui-text.md` (route, texts), `contracts/public-api-delta.md` (`SignupRequest`, 422 paths) and `contracts/admin-api.md` (`name`, search)
- [x] 4.3 Re-read spec 003 (stories, edge cases, success criteria, FR-032, FR-042): nothing else asserts the old fields or the email-only search

## 5. Close

- [x] 5.1 `/speckit-execute-tests --story 003` not run: spec 003 has no `test-cases.md`, and the work item is inline (no tracker to post to)
- [ ] 5.2 Merge request: draft below; waiting for the person's go-ahead to push the branch and open it
- [ ] 5.3 Propose moving the work item to Resolved (inline request: nothing to transition)

## Evidence

**Red (before any production code, 2026-12-19)**

- api integration (`signup`, `my-settings`, `admin-users`): 33 failed / 51 passed, all on assertions, e.g.
  `Expected: "Windy" Received: undefined` (stored name), `Expected: 202 Received: 422` (sign-up with `name`
  refused by `additionalProperties`), `Expected: ArrayContaining [ObjectContaining {"path": "/name"}]
  Received: [{"keyword": "additionalProperties", "path": "/"}]`, `Expected: 200 Received: 400`
  (`PATCH { name }`).
- web (vitest): 24 failed. New tests fail on assertions (`expect(element).toBeInTheDocument()` —
  `Received: null` for the `Tên` field, the `Hồ sơ` tab and the `Tên` column; `Unable to find`
  "Xin chào, Windy"). Older sign-up tests that now type a name fail at `getByLabelText('Tên')`; the
  dedicated name test covers that field with a real assertion.
- 1.4 worker guard: before the build it failed only on the fixture (`Unknown argument displayName`,
  the column did not exist). It cannot fail on its assertion: the job envelope already has a fixed
  key list (`attempt, jobId, payload, type`), so the name was never sent. It stays as a guard.

**Green (after the build)**

- api: unit + contract 400/400; integration 576/576 (Testcontainers Postgres 16, all migrations).
- web: vitest 466/466; worker package 243/243; typecheck and lint clean.
- e2e: Playwright 21/21, including `@fast-20261219-113633`.

**Order note**: the e2e scenario (1.6) was written after group 2, not before. It passed on the first run
against the built code.

**Diff vs prediction (3.3)** — every predicted production file changed; extra files, all test or doc:

- `apps/api/test/contract/admin.contract.spec.ts` — the FR-032 guard checks the exact `AdminUser` field
  list ("a contract test fails if a new field is added without a spec change"); this change is that spec
  change, so the fixture gains `name`, and a check that `name` is required.
- `apps/api/test/integration/no-secrets.spec.ts`, `shared-worker.spec.ts` — sign-up body needs `name`;
  worker guard (1.4).
- `apps/web/src/features/settings/LanguagePage.test.tsx` — `MySettings` fixture needs `name` for the
  type check.
- `specs/003-sign-up-user-admin/contracts/public-api-delta.md`, `contracts/admin-api.md` — writeback (4.2).
- `.specify/feature.json` — written by `create-bugfix.sh`.
- No predicted production file was left unchanged, and no production file outside the prediction changed.

**Merge request draft** (5.2)

> **feat(003): learner name — asked at sign-up, changed in Settings, shown in the header and the admin list (fast 20261219-113633)**
>
> Requirements (`specs/fast/20261219-113633-learner-name/specs/learner-name/spec.md`):
> - Name rule: 1–30 characters after trimming; ASCII letters, digits and single spaces; not unique.
> - Sign-up form fields (changes spec 003 FR-002): name is required.
> - Change the name in Settings → Hồ sơ (`/settings/profile`).
> - Header shows "Xin chào, <name>"; nothing when the account has no name.
> - Admin list: Tên column ("—" if none); search matches part of the email or the name (changes FR-030, FR-031).
> - The name is never sent to workers or written to audit records.
>
> Red → green: api `signup.spec.ts`, `my-settings.spec.ts`, `admin-users.spec.ts`; web `SignupPage.test.tsx`,
> `ProfilePage.test.tsx`, `AppLayout.test.tsx`, `UsersPage.test.tsx`; e2e `@fast-20261219-113633`.
> Migration: `20261219120000_learner_name` adds nullable `users.display_name varchar(30)` (no backfill).
> **Breaking** for API clients: `POST /auth/signup` requires `name` (the only client is this web app).
>
> Please review the spec delta and the code together — this is the one approval of the fast flow.
