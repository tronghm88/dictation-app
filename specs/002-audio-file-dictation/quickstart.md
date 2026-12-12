# Quickstart: Audio File Dictation Lessons

Adds to `specs/001-youtube-dictation-system/quickstart.md`. The commands are the **planned**
interface. They work once the tasks of this feature are done.

## 1. Create the audio store (once, by the owner)

1. In a Supabase project, create a **private** Storage bucket, for example `dictation-audio`.
   Do not add any public policy.
2. In Storage settings, enable the S3 connection and create an S3 access key.
3. Write down the endpoint (`https://<project-ref>.supabase.co/storage/v1/s3`), the region, the
   bucket name, the access key ID and the secret.

Another S3-compatible store (for example Cloudflare R2) works the same way. Only the values in
step 2 below change.

## 2. Configure the api

Add these lines to `apps/api/.env` locally, and to the VPS environment in production. Never commit
them.

```bash
AUDIO_STORE_ENDPOINT=https://<project-ref>.supabase.co/storage/v1/s3
AUDIO_STORE_REGION=<region>
AUDIO_STORE_BUCKET=dictation-audio
AUDIO_STORE_ACCESS_KEY_ID=<key id>
AUDIO_STORE_SECRET_ACCESS_KEY=<secret>
AUDIO_STORE_FORCE_PATH_STYLE=true
```
Then apply the migration: `npm run prisma:migrate -w apps/api`. A production migration needs
human approval (constitution, Workflow).

If these values are missing, YouTube lessons still work, and the audio calls answer
`503 audio_store_not_configured`.

## 3. Import a folder (on the worker machine)

```bash
cd apps/worker
uv run worker import-audio ~/Audio/podcast-season-1 --dry-run   # see what would happen
uv run worker import-audio ~/Audio/podcast-season-1
```
Expected: one progress line per file, and then the summary (see
[contracts/import-audio-cli.md](./contracts/import-audio-cli.md)). Run the same command again:
every file should show `skipped: already imported`, and the exit code should be `0`.

## 4. Practise

Open the web app and go to the lesson list. Audio lessons show the placeholder image and an
"Audio" badge. Open one: the placeholder is shown in the place of the video, and the sentences
play from the audio file. Shortcuts, hints, speeds and resume work as in a YouTube lesson.

## 5. Checks for the acceptance scenarios

| Check | How |
|---|---|
| Duplicate safety (SC-002) | Run the import twice; then copy one file under a new name and run again. There must be no new lesson. |
| Partial failure (SC-003) | Put an empty `.mp3` (0 bytes) among 9 real files. Expect 9 imported, 1 failed, exit code `4`. |
| Resume (FR-009) | Press Ctrl-C during file 3 of 5, then run again. Files 1–2 are skipped, and 3–5 are imported. |
| Owner-only audio (SC-006) | Copy the URL from `GET /api/videos/{id}/audio`. Open it in a private window: it works. Wait for `audio.urlTtlS`: it fails. With another account, `GET /api/videos/{id}/audio` returns `404`. |
| Timing (SC-007) | Play 50 sentences across 3 lessons and count cut words. |
| Delete (FR-027) | Delete an audio lesson in the list. The object is gone from the bucket, and a new import of that file creates a new lesson. |

## 6. Storage budget

At 64 kbit/s mono, one hour of audio is about 29 MB, and the 1 GB free tier holds about 35 hours.
Check the bucket size in the Supabase dashboard before you import a large folder (research R9).
