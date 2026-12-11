-- CreateEnum
CREATE TYPE "segment_report_kind" AS ENUM ('wrong_answer', 'wrong_proper_noun');

-- CreateEnum
CREATE TYPE "attempt_status" AS ENUM ('in_progress', 'completed', 'skipped', 'revealed');

-- CreateEnum
CREATE TYPE "word_error_type" AS ENUM ('missing', 'extra', 'wrong_word', 'missing_function_word', 'inflection', 'word_boundary', 'spelling');

-- CreateTable
CREATE TABLE "segment_reports" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "segment_id" UUID NOT NULL,
    "kind" "segment_report_kind" NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "segment_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "practice_sessions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "video_id" UUID NOT NULL,
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMPTZ(6),

    CONSTRAINT "practice_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lesson_progress" (
    "user_id" UUID NOT NULL,
    "video_id" UUID NOT NULL,
    "current_segment_idx" INTEGER NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "lesson_progress_pkey" PRIMARY KEY ("user_id","video_id")
);

-- CreateTable
CREATE TABLE "segment_attempts" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "segment_id" UUID NOT NULL,
    "status" "attempt_status" NOT NULL DEFAULT 'in_progress',
    "replays_full" INTEGER NOT NULL DEFAULT 0,
    "replays_partial" INTEGER NOT NULL DEFAULT 0,
    "partial_ranges" JSONB NOT NULL DEFAULT '[]',
    "submits" INTEGER NOT NULL DEFAULT 0,
    "hint_level" SMALLINT NOT NULL DEFAULT 0,
    "revealed_word_idx" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "hints_used" JSONB NOT NULL DEFAULT '[]',
    "time_spent_ms" INTEGER NOT NULL DEFAULT 0,
    "first_submit_accuracy" REAL,
    "score" SMALLINT,
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMPTZ(6),

    CONSTRAINT "segment_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "word_errors" (
    "id" UUID NOT NULL,
    "attempt_id" UUID NOT NULL,
    "word_index" INTEGER NOT NULL,
    "expected" TEXT NOT NULL,
    "typed" TEXT NOT NULL,
    "error_type" "word_error_type" NOT NULL,

    CONSTRAINT "word_errors_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "segment_reports_user_id_segment_id_idx" ON "segment_reports"("user_id", "segment_id");

-- CreateIndex
CREATE INDEX "practice_sessions_user_id_video_id_idx" ON "practice_sessions"("user_id", "video_id");

-- CreateIndex
CREATE INDEX "segment_attempts_session_id_idx" ON "segment_attempts"("session_id");

-- CreateIndex
CREATE INDEX "segment_attempts_segment_id_status_idx" ON "segment_attempts"("segment_id", "status");

-- CreateIndex
CREATE INDEX "word_errors_attempt_id_idx" ON "word_errors"("attempt_id");

-- AddForeignKey
ALTER TABLE "segment_reports" ADD CONSTRAINT "segment_reports_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "segment_reports" ADD CONSTRAINT "segment_reports_segment_id_fkey" FOREIGN KEY ("segment_id") REFERENCES "segments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "practice_sessions" ADD CONSTRAINT "practice_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "practice_sessions" ADD CONSTRAINT "practice_sessions_video_id_fkey" FOREIGN KEY ("video_id") REFERENCES "videos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lesson_progress" ADD CONSTRAINT "lesson_progress_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lesson_progress" ADD CONSTRAINT "lesson_progress_video_id_fkey" FOREIGN KEY ("video_id") REFERENCES "videos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "segment_attempts" ADD CONSTRAINT "segment_attempts_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "practice_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "segment_attempts" ADD CONSTRAINT "segment_attempts_segment_id_fkey" FOREIGN KEY ("segment_id") REFERENCES "segments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "word_errors" ADD CONSTRAINT "word_errors_attempt_id_fkey" FOREIGN KEY ("attempt_id") REFERENCES "segment_attempts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
