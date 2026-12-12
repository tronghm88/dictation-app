# SpecKit Prompts (from /speckit-spectask)

Source: pasted request (no work item), 2026-12-12.

## 1. Specification Prompt (`/speckit-specify`)

As the owner who builds lessons, I want to run one command on a folder of audio files so that
every file is transcribed and becomes a dictation lesson, so that I can practise with audio
material (podcasts, listening tests) and not only YouTube videos. An audio lesson works like a
video lesson, but it shows a thumbnail placeholder and plays the audio file instead of a YouTube
player.

## 2. Plan Prompt (`/speckit-plan`)

Scope: full-stack (worker command + ingest API + web player)
Figma: — (no design; placeholder thumbnail only)
Notes:
- Constitution 3.0.0 (amended 2026-12-12) allows owner audio in one private object store and
  its playback through short-lived links. YouTube rules are unchanged.
- The lesson key is no longer only `(user_id, youtube_id)`. Audio lessons need their own
  identity (for example a content hash) so a re-run does not create duplicates.
- Audio storage: owner's choice is a free-tier S3-compatible service (for example Supabase
  Storage), private bucket, short-lived signed links for playback, credentials from env. Check
  free-tier space and egress limits against the folder size.
- The command runs locally on the worker machine; it does not go through the "paste a link"
  queue.
