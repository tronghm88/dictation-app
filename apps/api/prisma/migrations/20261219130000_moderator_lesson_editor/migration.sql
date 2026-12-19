-- Feature 005: moderators and the lesson editor (specs/005-moderator-lesson-editor/data-model.md).
-- Runs after learner_name. Adds the moderator role, retired sentences and timeline versions,
-- report status with a sentence snapshot, and the enrich_sentences job type. No data is deleted;
-- existing reports are backfilled from today's sentence rows. A production run needs human
-- approval (constitution workflow).

-- AlterEnum (§7; the new values are not used in this migration)
ALTER TYPE "audit_kind" ADD VALUE 'moderator_on';
ALTER TYPE "audit_kind" ADD VALUE 'moderator_off';
ALTER TYPE "audit_kind" ADD VALUE 'lesson_info_set';
ALTER TYPE "audit_kind" ADD VALUE 'timeline_save';
ALTER TYPE "audit_kind" ADD VALUE 'timeline_restore';
ALTER TYPE "audit_kind" ADD VALUE 'report_status_set';

-- AlterEnum (§8)
ALTER TYPE "job_type" ADD VALUE 'enrich_sentences';

-- CreateEnum (§5)
CREATE TYPE "segment_report_status" AS ENUM ('open', 'resolved', 'dismissed');

-- §1 users: the moderator role. The library account never has it.
ALTER TABLE "users" ADD COLUMN "is_moderator" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "users" ADD CONSTRAINT "users_moderator_learner_check" CHECK ("kind" = 'learner' OR NOT "is_moderator");
CREATE INDEX "users_moderator_idx" ON "users" ("id") WHERE "is_moderator";

-- §2 videos: timeline version and last saves
ALTER TABLE "videos" ADD COLUMN "timeline_version" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "timeline_saved_at" TIMESTAMPTZ(6),
ADD COLUMN "timeline_saved_by_admin_id" UUID,
ADD COLUMN "timeline_saved_by_user_id" UUID,
ADD COLUMN "info_updated_at" TIMESTAMPTZ(6);

-- §3 segments: retired rows, editor words, enrichment flag
ALTER TABLE "segments" ADD COLUMN "retired_at" TIMESTAMPTZ(6),
ADD COLUMN "timeline_version" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "words" JSONB,
ADD COLUMN "enrich_pending" BOOLEAN NOT NULL DEFAULT false;

-- The unique (video_id, idx) holds for active sentences only (no retired rows exist yet, so no
-- data change). A plain index keeps lookups of all rows of a lesson fast (cascade, history).
DROP INDEX "segments_video_id_idx_key";
CREATE UNIQUE INDEX "segments_video_id_idx_active_key" ON "segments" ("video_id", "idx") WHERE "retired_at" IS NULL;
CREATE INDEX "segments_video_id_idx" ON "segments" ("video_id");
CREATE INDEX "segments_enrich_pending_idx" ON "segments" ("video_id") WHERE "enrich_pending" AND "retired_at" IS NULL;

-- §3a lesson_progress: the timeline version of current_segment_idx (0 = original timeline)
ALTER TABLE "lesson_progress" ADD COLUMN "timeline_version" INTEGER NOT NULL DEFAULT 0;

-- §5 segment_reports: status, lesson and sentence snapshot
ALTER TABLE "segment_reports" ADD COLUMN "status" "segment_report_status" NOT NULL DEFAULT 'open',
ADD COLUMN "video_id" UUID,
ADD COLUMN "snapshot_text" TEXT,
ADD COLUMN "snapshot_start" REAL,
ADD COLUMN "snapshot_end" REAL,
ADD COLUMN "status_changed_at" TIMESTAMPTZ(6),
ADD COLUMN "status_changed_by_admin_id" UUID,
ADD COLUMN "status_changed_by_user_id" UUID,
ADD COLUMN "status_note" TEXT;

-- Backfill (§10): existing reports take the lesson and today's text and times of their sentence
UPDATE "segment_reports" AS r
SET "video_id" = g."video_id",
    "snapshot_text" = coalesce(g."edited_text", g."text"),
    "snapshot_start" = g."start",
    "snapshot_end" = g."end"
FROM "segments" AS g
WHERE g."id" = r."segment_id" AND r."video_id" IS NULL;

ALTER TABLE "segment_reports" ALTER COLUMN "video_id" SET NOT NULL,
ALTER COLUMN "snapshot_text" SET NOT NULL,
ALTER COLUMN "snapshot_start" SET NOT NULL,
ALTER COLUMN "snapshot_end" SET NOT NULL;
-- End backfill

ALTER TABLE "segment_reports" ADD CONSTRAINT "segment_reports_video_id_fkey" FOREIGN KEY ("video_id") REFERENCES "videos"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "segment_reports" ADD CONSTRAINT "segment_reports_status_note_check" CHECK (char_length("status_note") <= 500);
CREATE INDEX "segment_reports_video_id_status_created_at_idx" ON "segment_reports" ("video_id", "status", "created_at" DESC);

-- §6 timeline_versions (lesson content, no user id)
CREATE TABLE "timeline_versions" (
    "id" UUID NOT NULL,
    "video_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "saved_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "saved_by_admin_id" UUID,
    "saved_by_user_id" UUID,
    "restored_from" INTEGER,
    "summary" JSONB NOT NULL,
    "sentences_before" INTEGER NOT NULL,
    "sentences_after" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,

    CONSTRAINT "timeline_versions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "timeline_versions_video_id_version_key" ON "timeline_versions" ("video_id", "version");
ALTER TABLE "timeline_versions" ADD CONSTRAINT "timeline_versions_video_id_fkey" FOREIGN KEY ("video_id") REFERENCES "videos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- §7 audit_events: the moderator who acted (no foreign key, like admin_id)
ALTER TABLE "audit_events" ADD COLUMN "actor_user_id" UUID;
