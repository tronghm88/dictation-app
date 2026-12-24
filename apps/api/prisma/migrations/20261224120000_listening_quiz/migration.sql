-- Feature 007 (listening quiz), specs/007-listening-comprehension/data-model.md §1–§7.
-- Additive only: new enums, enum values, two columns on videos (existing rows: quiz_state NULL,
-- quiz_recreate_count 0) and five new tables. The partial unique indexes and the CHECK at the end
-- are written by hand (Prisma cannot express them).

-- CreateEnum
CREATE TYPE "quiz_state" AS ENUM ('queued', 'ready', 'unavailable');

-- CreateEnum
CREATE TYPE "quiz_question_type" AS ENUM ('main', 'detail', 'inference');

-- CreateEnum
CREATE TYPE "quiz_report_reason" AS ENUM ('wrong_answer', 'unclear', 'not_in_audio', 'other');

-- CreateEnum
CREATE TYPE "quiz_report_status" AS ENUM ('open', 'accepted', 'dismissed');

-- CreateEnum
CREATE TYPE "lesson_tab" AS ENUM ('quiz', 'dictation');

-- AlterEnum (the new values are not used in this migration)
ALTER TYPE "audit_kind" ADD VALUE 'quiz_question_edit';
ALTER TYPE "audit_kind" ADD VALUE 'quiz_question_remove';
ALTER TYPE "audit_kind" ADD VALUE 'quiz_recreate_request';
ALTER TYPE "audit_kind" ADD VALUE 'quiz_report_status_set';

-- AlterEnum
ALTER TYPE "job_type" ADD VALUE 'create_quiz';

-- AlterTable
ALTER TABLE "videos" ADD COLUMN     "quiz_recreate_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "quiz_state" "quiz_state";

-- CreateTable
CREATE TABLE "quizzes" (
    "id" UUID NOT NULL,
    "video_id" UUID NOT NULL,
    "level" "cefr" NOT NULL,
    "prompt_version" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "timeline_version" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "retired_at" TIMESTAMPTZ(6),

    CONSTRAINT "quizzes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quiz_questions" (
    "id" UUID NOT NULL,
    "quiz_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "type" "quiz_question_type" NOT NULL,
    "text" TEXT NOT NULL,
    "options" TEXT[],
    "answer_idx" SMALLINT NOT NULL,
    "evidence" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "superseded_at" TIMESTAMPTZ(6),
    "removed_at" TIMESTAMPTZ(6),

    CONSTRAINT "quiz_questions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quiz_tries" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "video_id" UUID NOT NULL,
    "quiz_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "question_ids" UUID[],
    "answers" JSONB NOT NULL,
    "first_answers" JSONB,
    "listens_started" SMALLINT NOT NULL DEFAULT 0,
    "listens_finished" SMALLINT NOT NULL DEFAULT 0,
    "short_plays_used" SMALLINT NOT NULL DEFAULT 0,
    "position_s" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "submitted_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "quiz_tries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quiz_question_reports" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "video_id" UUID NOT NULL,
    "question_id" UUID NOT NULL,
    "reason" "quiz_report_reason" NOT NULL,
    "note" TEXT,
    "status" "quiz_report_status" NOT NULL DEFAULT 'open',
    "status_changed_at" TIMESTAMPTZ(6),
    "status_changed_by_admin_id" UUID,
    "status_changed_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "quiz_question_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lesson_tab_uses" (
    "user_id" UUID NOT NULL,
    "video_id" UUID NOT NULL,
    "tab" "lesson_tab" NOT NULL,
    "used_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lesson_tab_uses_pkey" PRIMARY KEY ("user_id","video_id")
);

-- CreateIndex
CREATE INDEX "quizzes_video_id_idx" ON "quizzes"("video_id");

-- CreateIndex
CREATE INDEX "quiz_questions_quiz_id_idx" ON "quiz_questions"("quiz_id");

-- CreateIndex
CREATE INDEX "quiz_tries_video_id_idx" ON "quiz_tries"("video_id");

-- CreateIndex
CREATE INDEX "quiz_tries_quiz_id_idx" ON "quiz_tries"("quiz_id");

-- CreateIndex
CREATE UNIQUE INDEX "quiz_tries_user_id_video_id_number_key" ON "quiz_tries"("user_id", "video_id", "number");

-- CreateIndex
CREATE INDEX "quiz_question_reports_video_id_status_idx" ON "quiz_question_reports"("video_id", "status");

-- CreateIndex
CREATE INDEX "quiz_question_reports_question_id_idx" ON "quiz_question_reports"("question_id");

-- CreateIndex
CREATE UNIQUE INDEX "quiz_question_reports_user_id_question_id_key" ON "quiz_question_reports"("user_id", "question_id");

-- CreateIndex
CREATE INDEX "lesson_tab_uses_video_id_idx" ON "lesson_tab_uses"("video_id");

-- AddForeignKey
ALTER TABLE "quizzes" ADD CONSTRAINT "quizzes_video_id_fkey" FOREIGN KEY ("video_id") REFERENCES "videos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quiz_questions" ADD CONSTRAINT "quiz_questions_quiz_id_fkey" FOREIGN KEY ("quiz_id") REFERENCES "quizzes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quiz_tries" ADD CONSTRAINT "quiz_tries_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quiz_tries" ADD CONSTRAINT "quiz_tries_video_id_fkey" FOREIGN KEY ("video_id") REFERENCES "videos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quiz_tries" ADD CONSTRAINT "quiz_tries_quiz_id_fkey" FOREIGN KEY ("quiz_id") REFERENCES "quizzes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quiz_question_reports" ADD CONSTRAINT "quiz_question_reports_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quiz_question_reports" ADD CONSTRAINT "quiz_question_reports_video_id_fkey" FOREIGN KEY ("video_id") REFERENCES "videos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quiz_question_reports" ADD CONSTRAINT "quiz_question_reports_question_id_fkey" FOREIGN KEY ("question_id") REFERENCES "quiz_questions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lesson_tab_uses" ADD CONSTRAINT "lesson_tab_uses_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lesson_tab_uses" ADD CONSTRAINT "lesson_tab_uses_video_id_fkey" FOREIGN KEY ("video_id") REFERENCES "videos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- One active quiz per lesson (§3)
CREATE UNIQUE INDEX "quizzes_video_id_active_key" ON "quizzes"("video_id") WHERE "retired_at" IS NULL;

-- One open try per learner and lesson (§5)
CREATE UNIQUE INDEX "quiz_tries_user_id_video_id_open_key" ON "quiz_tries"("user_id", "video_id")
    WHERE "submitted_at" IS NULL;

-- Three options, so the right one is 0, 1 or 2 (§4)
ALTER TABLE "quiz_questions" ADD CONSTRAINT "quiz_questions_answer_idx_check" CHECK ("answer_idx" BETWEEN 0 AND 2);
