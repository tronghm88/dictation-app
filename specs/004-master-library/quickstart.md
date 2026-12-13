# Quickstart: Master Library and Per-User Limits

For the operator (today: the owner) after the feature is merged. Each step names the check that
shows it works. Production steps need human approval (constitution workflow gate).

## 1. Migrate and configure

1. Back up the database (`pg_dump`). Run `npm run prisma:migrate -w apps/api` (dev) or
   `prisma:deploy` (production, after approval). Check: `SELECT kind, count(*) FROM users GROUP
   BY kind` shows one `library` row.
2. Add the new variables to the api environment (research R15). Keep `LIBRARY_ENABLED=false`.
   Check: the api starts; a wrong value (for example `WORKER_DAILY_JOB_CAP=-1`) stops it with
   the variable name.
3. Worker `config.json`: set `dailyVideoLimit` to 50 (or remove it to use the new default).

## 2. Give yourself room

In `/admin/users`, set your own account's daily quota to "No limit" and turn library access on.
Check: `/api/me/limits` shows `dailyLessonQuota: null`.

## 3. Let a worker fill the library

1. `npm run device:library -w apps/api -- --list`, then `-- --id <your Mac mini device id>`.
2. On the Mac mini, at a quiet time: `worker import-audio <folder>`. Check: the summary counts;
   the lessons appear in `/admin/library`; no learner's quota changed.
3. In `/admin/library`, add one YouTube link. Check: it goes `queued` → `ready`; the admin list
   shows a suggested level.
4. Move some of your own lessons: `/admin/users` → your account → "Move lessons to library".

## 4. Organise

Create categories in `/admin/categories`; set category, level and tags on library lessons.
Check: as a learner with access, the filters show only the used values.

## 5. Check storage use

Supabase dashboard → Storage: total size. About 14 MB per 30-minute playback file; keep under
the 1 GB free limit (data-model §8).

## 6. Check the level estimate (before trusting it)

Set the level by hand on 20–30 library lessons (without looking at the suggestion first), then
run `npm run level:eval -w apps/api`. Goal: within one level ≥ 80% (SC-011), repeat agreement
≥ 90% (SC-012). If not met: keep setting levels by hand and record the numbers; consider
`LEVEL_ESTIMATE_RUNS=3` or a later change.

## 7. Open the library to the private group

Only after you accept the legal position for a private group (spec Assumptions):
`LIBRARY_ENABLED=true`, restart the api, turn on library access for each chosen learner. Opening
it to everyone needs legal advice first (constitution workflow gate).

## 8. Learner check (two test accounts A and B)

A has access, B has not. A practises a library lesson; B gets "not found" on its address. A adds
one YouTube link (accepted, queue position shown), a second one (quota message), cancels a
waiting lesson (slot back), uploads one 5-minute MP3 (queued → ready, "Estimated level"),
suggests it; the admin approves; B still sees nothing.
