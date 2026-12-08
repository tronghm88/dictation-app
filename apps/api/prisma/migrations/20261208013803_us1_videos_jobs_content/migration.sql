-- CreateEnum
CREATE TYPE "video_status" AS ENUM ('queued', 'processing', 'ready', 'failed');

-- CreateEnum
CREATE TYPE "job_type" AS ENUM ('transcribe');

-- CreateEnum
CREATE TYPE "job_status" AS ENUM ('queued', 'processing', 'done', 'failed');

-- CreateEnum
CREATE TYPE "vocab_type" AS ENUM ('word', 'collocation', 'phrasal_verb', 'idiom');

-- CreateEnum
CREATE TYPE "cefr" AS ENUM ('A1', 'A2', 'B1', 'B2', 'C1', 'C2');

-- CreateTable
CREATE TABLE "videos" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "youtube_id" TEXT NOT NULL,
    "title" TEXT,
    "duration_s" DOUBLE PRECISION,
    "status" "video_status" NOT NULL DEFAULT 'queued',
    "last_error" TEXT,
    "pipeline_version" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "videos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "jobs" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "type" "job_type" NOT NULL,
    "ref_id" UUID NOT NULL,
    "status" "job_status" NOT NULL DEFAULT 'queued',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "locked_at" TIMESTAMPTZ(6),
    "device_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "words" (
    "video_id" UUID NOT NULL,
    "data" JSONB NOT NULL,

    CONSTRAINT "words_pkey" PRIMARY KEY ("video_id")
);

-- CreateTable
CREATE TABLE "segments" (
    "id" UUID NOT NULL,
    "video_id" UUID NOT NULL,
    "idx" INTEGER NOT NULL,
    "start" DOUBLE PRECISION NOT NULL,
    "end" DOUBLE PRECISION NOT NULL,
    "text" TEXT NOT NULL,
    "edited_text" TEXT,
    "translation_vi" TEXT,
    "word_from" INTEGER NOT NULL,
    "word_to" INTEGER NOT NULL,
    "speech_rate" DOUBLE PRECISION NOT NULL,
    "low_confidence_word_idx" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "proper_nouns" TEXT[] DEFAULT ARRAY[]::TEXT[],

    CONSTRAINT "segments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vocab_items" (
    "id" UUID NOT NULL,
    "segment_id" UUID NOT NULL,
    "type" "vocab_type" NOT NULL,
    "text" TEXT NOT NULL,
    "lemma" TEXT NOT NULL,
    "word_range" int4range NOT NULL,
    "pos" TEXT NOT NULL,
    "meaning_en" TEXT NOT NULL,
    "meaning_vi" TEXT NOT NULL,
    "cefr" "cefr",

    CONSTRAINT "vocab_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "videos_user_id_youtube_id_key" ON "videos"("user_id", "youtube_id");

-- CreateIndex
CREATE INDEX "jobs_user_id_status_type_created_at_idx" ON "jobs"("user_id", "status", "type", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "segments_video_id_idx_key" ON "segments"("video_id", "idx");

-- CreateIndex
CREATE INDEX "vocab_items_segment_id_idx" ON "vocab_items"("segment_id");

-- AddForeignKey
ALTER TABLE "videos" ADD CONSTRAINT "videos_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "words" ADD CONSTRAINT "words_video_id_fkey" FOREIGN KEY ("video_id") REFERENCES "videos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "segments" ADD CONSTRAINT "segments_video_id_fkey" FOREIGN KEY ("video_id") REFERENCES "videos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vocab_items" ADD CONSTRAINT "vocab_items_segment_id_fkey" FOREIGN KEY ("segment_id") REFERENCES "segments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
