# Quickstart: Sign-Up and Admin User Management

Adds to `specs/001-youtube-dictation-system/quickstart.md` and
`specs/002-audio-file-dictation/quickstart.md`. The commands are the **planned** interface;
they work once the tasks of this feature are done.

## 1. Apply the migration

```bash
npm run prisma:migrate -w apps/api
```
Existing users become `active`; no learner data changes. A production migration needs human
approval (constitution, Workflow gates) and a fresh `pg_dump` first.

## 2. Rename in your notes: `seed:owner` → `seed:user`

```bash
npm run seed:user -w apps/api -- --email you@example.com   # prompts for the password twice
```
Creates an active learner, or sets a new password on an existing one (ends its sessions).

## 3. Create the first admin

```bash
npm run seed:admin -w apps/api -- --email admin@example.com
```
Then open `https://<host>/admin/login`. The page is not linked from the learner app.

Phase A stops here: the admin page works, and nothing else is open to other people.

## 4. Open phase B (only after legal advice — constitution workflow gate)

1. On the worker machine, decide the daily limit for all learners together (default 1 video
   per day, spec 001 FR-016), and set `"dailyVideoLimit"` in
   `~/Library/Application Support/dictation-worker/config.json`, for example `5`.
2. Mark the owner's worker as shared:
   ```bash
   npm run device:share -w apps/api -- --list
   npm run device:share -w apps/api -- --id <device-id>
   ```
3. Review the data-handling note text (`contracts/ui-text.md`) and its version.
4. Set in the api environment and restart the api:
   ```bash
   SIGNUP_ENABLED=true
   SHARED_WORKER_ENABLED=true
   # optional, defaults shown
   SIGNUP_RATE_LIMIT_MAX=5
   SIGNUP_RATE_LIMIT_WINDOW_S=900
   SIGNUP_DATA_NOTE_VERSION=2026-12-1
   ADMIN_IDLE_TIMEOUT_MIN=30
   ADMIN_MAX_SESSION_H=8
   ```

To close phase B again: set both switches to `false` and restart. Existing accounts keep
working; nobody new can sign up; the shared worker goes back to the owner's videos only.

## 5. Check it works (manual smoke test)

1. Open `/signup`, sign up with a new email, accept the note → "waiting for approval".
2. Try to sign in → "Your account is waiting for approval."
3. Sign in at `/admin/login`, filter "Pending", approve the account.
4. Sign in as the new learner → empty lesson list. Add a YouTube link → it is prepared by the
   shared worker and appears only in this account.
5. In the admin page, disable the learner → within 15 minutes the learner is signed out and
   cannot sign in again.

## 6. Run the tests

```bash
npm run test:all -w apps/api  # unit + contract + integration (Testcontainers)
npm run test -w apps/web      # Vitest
npm run e2e -w apps/web       # Playwright: sign-up → approve → sign-in, disable
```
