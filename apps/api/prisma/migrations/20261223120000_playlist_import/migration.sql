-- Feature 006: worker category on import, always-on mode, YouTube playlist and channel import
-- (specs/006-worker-continuous-import/data-model.md). Adds playlist imports and their items, the
-- list_youtube_source job type, the per-device YouTube cool-down and the playlist daily counter.
-- Only additions; no data is changed or deleted. A production run needs human approval
-- (constitution workflow).

-- CreateEnum
CREATE TYPE "playlist_source_kind" AS ENUM ('playlist', 'channel');

-- CreateEnum
CREATE TYPE "playlist_import_state" AS ENUM ('listing', 'list_failed', 'awaiting_confirmation', 'queued', 'running', 'paused', 'done', 'cancelled');

-- CreateEnum
CREATE TYPE "playlist_item_state" AS ENUM ('waiting', 'processing', 'ready', 'failed', 'left_out', 'dropped');

-- AlterEnum (§1; the new values are not used in this migration)
ALTER TYPE "audit_kind" ADD VALUE 'playlist_import_create';
ALTER TYPE "audit_kind" ADD VALUE 'playlist_import_confirm';
ALTER TYPE "audit_kind" ADD VALUE 'playlist_import_pause';
ALTER TYPE "audit_kind" ADD VALUE 'playlist_import_resume';
ALTER TYPE "audit_kind" ADD VALUE 'playlist_import_cancel';
ALTER TYPE "audit_kind" ADD VALUE 'playlist_import_delete';

-- AlterEnum
ALTER TYPE "lesson_origin" ADD VALUE 'admin_playlist';

-- AlterEnum
ALTER TYPE "job_type" ADD VALUE 'list_youtube_source';

-- AlterTable
ALTER TABLE "devices" ADD COLUMN     "youtube_cooldown_starts" TIMESTAMPTZ(6)[] NOT NULL DEFAULT ARRAY[]::TIMESTAMPTZ(6)[],
ADD COLUMN     "youtube_cooldown_until" TIMESTAMPTZ(6);

-- AlterTable
ALTER TABLE "jobs" ADD COLUMN     "playlist_item_id" UUID;

-- AlterTable
ALTER TABLE "worker_day_counts" ADD COLUMN     "playlist_claimed" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "playlist_imports" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "source_kind" "playlist_source_kind" NOT NULL,
    "source_id" TEXT NOT NULL,
    "source_url" TEXT NOT NULL,
    "title" TEXT,
    "category_id" UUID NOT NULL,
    "state" "playlist_import_state" NOT NULL DEFAULT 'listing',
    "list_error" TEXT,
    "found_count" INTEGER NOT NULL DEFAULT 0,
    "truncated" BOOLEAN NOT NULL DEFAULT false,
    "created_by_admin_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmed_at" TIMESTAMPTZ(6),
    "finished_at" TIMESTAMPTZ(6),
    "failures_seen_at" TIMESTAMPTZ(6),

    CONSTRAINT "playlist_imports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "playlist_import_items" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "import_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "youtube_id" TEXT NOT NULL,
    "title" TEXT,
    "duration_s" DOUBLE PRECISION,
    "state" "playlist_item_state" NOT NULL,
    "reason_code" TEXT,
    "reason" TEXT,
    "video_id" UUID,
    "started_at" TIMESTAMPTZ(6),
    "finished_at" TIMESTAMPTZ(6),

    CONSTRAINT "playlist_import_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "playlist_imports_state_confirmed_at_idx" ON "playlist_imports"("state", "confirmed_at");

-- CreateIndex
CREATE INDEX "playlist_import_items_import_id_state_position_idx" ON "playlist_import_items"("import_id", "state", "position");

-- CreateIndex
CREATE UNIQUE INDEX "playlist_import_items_import_id_youtube_id_key" ON "playlist_import_items"("import_id", "youtube_id");

-- AddForeignKey
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_playlist_item_id_fkey" FOREIGN KEY ("playlist_item_id") REFERENCES "playlist_import_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "playlist_imports" ADD CONSTRAINT "playlist_imports_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "playlist_imports" ADD CONSTRAINT "playlist_imports_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "library_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "playlist_import_items" ADD CONSTRAINT "playlist_import_items_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "playlist_import_items" ADD CONSTRAINT "playlist_import_items_import_id_fkey" FOREIGN KEY ("import_id") REFERENCES "playlist_imports"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "playlist_import_items" ADD CONSTRAINT "playlist_import_items_video_id_fkey" FOREIGN KEY ("video_id") REFERENCES "videos"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- One active import per list (§2, research R8)
CREATE UNIQUE INDEX "playlist_imports_active_source_key" ON "playlist_imports"("source_kind", "source_id")
    WHERE "state" IN ('listing', 'awaiting_confirmation', 'queued', 'running', 'paused');

-- Item state follows its job (§5)
CREATE INDEX "jobs_playlist_item_id_idx" ON "jobs"("playlist_item_id") WHERE "playlist_item_id" IS NOT NULL;
