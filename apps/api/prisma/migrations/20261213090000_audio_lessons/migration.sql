-- Feature 002: audio lessons (specs/002-audio-file-dictation/data-model.md §1, with the
-- changes of specs/004-master-library/research.md R14). A `videos` row is a lesson built from a
-- YouTube video or from an audio file. Existing rows become `youtube`; no data is rewritten.
-- Reversible as long as no audio rows exist.

-- CreateEnum
CREATE TYPE "lesson_source" AS ENUM ('youtube', 'audio');

-- AlterTable
ALTER TABLE "videos" ADD COLUMN     "source" "lesson_source" NOT NULL DEFAULT 'youtube',
ADD COLUMN     "audio_sha256" CHAR(64),
ADD COLUMN     "audio_key" TEXT,
ADD COLUMN     "audio_bytes" BIGINT,
ADD COLUMN     "source_name" TEXT,
ALTER COLUMN "youtube_id" DROP NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "videos_user_id_audio_sha256_key" ON "videos"("user_id", "audio_sha256");

-- The source columns must match the source (Prisma cannot express CHECK constraints).
ALTER TABLE "videos" ADD CONSTRAINT "videos_source_columns_check" CHECK (
  ("source" = 'youtube' AND "youtube_id" IS NOT NULL AND "audio_sha256" IS NULL AND "audio_key" IS NULL)
  OR ("source" = 'audio' AND "youtube_id" IS NULL AND "audio_sha256" IS NOT NULL AND "audio_key" IS NOT NULL)
);
