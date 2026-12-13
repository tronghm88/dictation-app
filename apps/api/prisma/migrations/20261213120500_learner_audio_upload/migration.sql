-- spec 004 data-model §2 and research R14: a learner upload is an audio lesson whose playback
-- file does not exist yet. While it is queued or processing it has only `upload_key` (the
-- original upload); it gets `audio_key` with the worker's result (`ready`). A lesson that failed
-- for good may have neither (the original is deleted). Folder imports stay `ready` with
-- `audio_key`, so every existing row stays valid.
ALTER TABLE "videos" DROP CONSTRAINT "videos_source_columns_check";
ALTER TABLE "videos" ADD CONSTRAINT "videos_source_columns_check" CHECK (
  ("source" = 'youtube' AND "youtube_id" IS NOT NULL AND "audio_sha256" IS NULL AND "audio_key" IS NULL)
  OR ("source" = 'audio' AND "youtube_id" IS NULL AND "audio_sha256" IS NOT NULL AND (
    "audio_key" IS NOT NULL
    OR ("status" IN ('queued', 'processing') AND "upload_key" IS NOT NULL)
    OR "status" = 'failed'
  ))
);
