-- Feature 004: master library and per-user limits (specs/004-master-library/data-model.md).
-- Runs after 002's audio_lessons. Existing users become `learner` without library access and
-- with the default quota; existing videos become `origin = learner` with no tags. The one
-- system "library" account is inserted at the end. No learner data is rewritten.

-- CreateEnum
CREATE TYPE "user_kind" AS ENUM ('learner', 'library');

-- CreateEnum
CREATE TYPE "lesson_origin" AS ENUM ('learner', 'admin_link', 'folder_import', 'suggestion', 'moved');

-- CreateEnum
CREATE TYPE "suggestion_status" AS ENUM ('pending', 'approved', 'rejected');

-- AlterEnum (Postgres 12+ allows several ADD VALUE in one migration; the new values are not
-- used in this migration)
ALTER TYPE "audit_kind" ADD VALUE 'library_access_on';
ALTER TYPE "audit_kind" ADD VALUE 'library_access_off';
ALTER TYPE "audit_kind" ADD VALUE 'quota_set';
ALTER TYPE "audit_kind" ADD VALUE 'library_add_link';
ALTER TYPE "audit_kind" ADD VALUE 'library_move';
ALTER TYPE "audit_kind" ADD VALUE 'library_remove';
ALTER TYPE "audit_kind" ADD VALUE 'library_return';
ALTER TYPE "audit_kind" ADD VALUE 'library_meta_set';
ALTER TYPE "audit_kind" ADD VALUE 'category_add';
ALTER TYPE "audit_kind" ADD VALUE 'category_rename';
ALTER TYPE "audit_kind" ADD VALUE 'category_reorder';
ALTER TYPE "audit_kind" ADD VALUE 'category_remove';
ALTER TYPE "audit_kind" ADD VALUE 'suggestion_approve';
ALTER TYPE "audit_kind" ADD VALUE 'suggestion_reject';
ALTER TYPE "audit_kind" ADD VALUE 'level_estimate_request';

-- AlterEnum
ALTER TYPE "job_type" ADD VALUE 'transcribe_audio';
ALTER TYPE "job_type" ADD VALUE 'estimate_level';

-- AlterTable: audit detail (ids, masked emails, changed values; never lesson text)
ALTER TABLE "audit_events" ADD COLUMN     "detail" JSONB;

-- AlterTable
ALTER TABLE "devices" ADD COLUMN     "serves_library" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "jobs" ADD COLUMN     "error_code" TEXT,
ADD COLUMN     "stage" TEXT;

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "daily_lesson_quota" INTEGER,
ADD COLUMN     "daily_lesson_quota_unlimited" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "kind" "user_kind" NOT NULL DEFAULT 'learner',
ADD COLUMN     "library_access" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "users" ADD CONSTRAINT "users_daily_lesson_quota_check" CHECK ("daily_lesson_quota" >= 0);

-- AlterTable
ALTER TABLE "videos" ADD COLUMN     "category_id" UUID,
ADD COLUMN     "cefr_level" "cefr",
ADD COLUMN     "level_estimate" JSONB,
ADD COLUMN     "moved_from_user_id" UUID,
ADD COLUMN     "origin" "lesson_origin" NOT NULL DEFAULT 'learner',
ADD COLUMN     "removed_at" TIMESTAMPTZ(6),
ADD COLUMN     "tags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "upload_key" TEXT;

-- CreateTable
CREATE TABLE "lesson_quota_uses" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "video_id" UUID,
    "day" DATE NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "released_at" TIMESTAMPTZ(6),

    CONSTRAINT "lesson_quota_uses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "worker_day_counts" (
    "day" DATE NOT NULL,
    "claimed" INTEGER NOT NULL,

    CONSTRAINT "worker_day_counts_pkey" PRIMARY KEY ("day")
);

-- CreateTable
CREATE TABLE "library_categories" (
    "id" UUID NOT NULL,
    "name" CITEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "library_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "library_suggestions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "video_id" UUID NOT NULL,
    "status" "suggestion_status" NOT NULL DEFAULT 'pending',
    "library_video_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_at" TIMESTAMPTZ(6),
    "decided_by_admin_id" UUID,
    "auto_rejected" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "library_suggestions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "level_estimates" (
    "id" UUID NOT NULL,
    "video_id" UUID NOT NULL,
    "level" "cefr" NOT NULL,
    "confidence" TEXT NOT NULL,
    "prompt_version" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "level_estimates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "library_categories_name_key" ON "library_categories"("name");

-- CreateIndex
CREATE INDEX "library_suggestions_user_id_idx" ON "library_suggestions"("user_id");

-- CreateIndex
CREATE INDEX "library_suggestions_status_created_at_idx" ON "library_suggestions"("status", "created_at");

-- CreateIndex
CREATE INDEX "level_estimates_video_id_created_at_idx" ON "level_estimates"("video_id", "created_at");

-- CreateIndex
CREATE INDEX "videos_user_id_removed_at_created_at_idx" ON "videos"("user_id", "removed_at", "created_at" DESC);

-- CreateIndex
CREATE INDEX "videos_tags_idx" ON "videos" USING GIN ("tags");

-- Partial indexes (not expressible in the Prisma schema)
-- Exactly one library account (research R1).
CREATE UNIQUE INDEX "users_one_library_account" ON "users"("kind") WHERE "kind" = 'library';
-- Lessons moved from a learner (FR-009a).
CREATE INDEX "videos_moved_from_user_id_idx" ON "videos"("moved_from_user_id") WHERE "moved_from_user_id" IS NOT NULL;
-- Quota uses that still count (research R6).
CREATE INDEX "lesson_quota_uses_user_id_day_idx" ON "lesson_quota_uses"("user_id", "day") WHERE "released_at" IS NULL;
-- One pending suggestion per lesson (FR-014).
CREATE UNIQUE INDEX "library_suggestions_one_pending_per_video" ON "library_suggestions"("video_id") WHERE "status" = 'pending';

-- AddForeignKey
ALTER TABLE "videos" ADD CONSTRAINT "videos_moved_from_user_id_fkey" FOREIGN KEY ("moved_from_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "videos" ADD CONSTRAINT "videos_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "library_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lesson_quota_uses" ADD CONSTRAINT "lesson_quota_uses_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lesson_quota_uses" ADD CONSTRAINT "lesson_quota_uses_video_id_fkey" FOREIGN KEY ("video_id") REFERENCES "videos"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "library_suggestions" ADD CONSTRAINT "library_suggestions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "library_suggestions" ADD CONSTRAINT "library_suggestions_video_id_fkey" FOREIGN KEY ("video_id") REFERENCES "videos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "library_suggestions" ADD CONSTRAINT "library_suggestions_library_video_id_fkey" FOREIGN KEY ("library_video_id") REFERENCES "videos"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "library_suggestions" ADD CONSTRAINT "library_suggestions_decided_by_admin_id_fkey" FOREIGN KEY ("decided_by_admin_id") REFERENCES "admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "level_estimates" ADD CONSTRAINT "level_estimates_video_id_fkey" FOREIGN KEY ("video_id") REFERENCES "videos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The system library account (research R1): active, never signs in. '!' is not a valid Argon2
-- hash, so password verification always fails; login and refresh also refuse kind <> learner.
INSERT INTO "users" ("id", "email", "password_hash", "status", "kind", "library_access")
VALUES (gen_random_uuid(), 'library@system.invalid', '!', 'active', 'library', false);
