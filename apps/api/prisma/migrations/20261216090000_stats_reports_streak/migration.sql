-- Spec 001 US5-US7: first lesson completions, daily activity and reports (data-model.md sections 4, 5).
-- CreateEnum
CREATE TYPE "report_scope" AS ENUM ('lesson', 'week', 'month');

-- CreateEnum
CREATE TYPE "report_status" AS ENUM ('ready');

-- CreateEnum
CREATE TYPE "report_ai_status" AS ENUM ('pending', 'ready', 'unavailable', 'disabled');

-- CreateTable
CREATE TABLE "lesson_completions" (
    "user_id" UUID NOT NULL,
    "video_id" UUID NOT NULL,
    "completed_at" TIMESTAMPTZ(6) NOT NULL,
    "local_date" DATE NOT NULL,

    CONSTRAINT "lesson_completions_pkey" PRIMARY KEY ("user_id","video_id")
);

-- CreateTable
CREATE TABLE "daily_activity" (
    "user_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "active_seconds" INTEGER NOT NULL DEFAULT 0,
    "lessons_completed" INTEGER NOT NULL DEFAULT 0,
    "sentences_done" INTEGER NOT NULL DEFAULT 0,
    "cards_reviewed" INTEGER NOT NULL DEFAULT 0,
    "qualified" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "daily_activity_pkey" PRIMARY KEY ("user_id","date")
);

-- CreateTable
CREATE TABLE "reports" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "scope" "report_scope" NOT NULL,
    "ref_id" UUID,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "input" JSONB NOT NULL,
    "rule_insights" JSONB NOT NULL,
    "ai_insights" JSONB,
    "status" "report_status" NOT NULL DEFAULT 'ready',
    "ai_status" "report_ai_status" NOT NULL,
    "provider" TEXT,
    "model" TEXT,
    "prompt_version" TEXT,
    "ai_attempts" SMALLINT NOT NULL DEFAULT 0,
    "ai_error" TEXT,
    "ai_next_attempt_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "reports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "reports_user_id_created_at_idx" ON "reports"("user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "reports_ai_status_ai_next_attempt_at_idx" ON "reports"("ai_status", "ai_next_attempt_at");

-- CreateIndex
CREATE UNIQUE INDEX "reports_user_id_scope_ref_id_period_start_key" ON "reports"("user_id", "scope", "ref_id", "period_start") NULLS NOT DISTINCT;

-- AddForeignKey
ALTER TABLE "lesson_completions" ADD CONSTRAINT "lesson_completions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lesson_completions" ADD CONSTRAINT "lesson_completions_video_id_fkey" FOREIGN KEY ("video_id") REFERENCES "videos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_activity" ADD CONSTRAINT "daily_activity_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reports" ADD CONSTRAINT "reports_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill (owner decision 2026-12-16): lessons completed and work done before this migration.
-- A lesson counts as first completed when every sentence had at least one finished attempt of
-- the learner, so redoing one old sentence later is not a new completed lesson. Active time was
-- not measured before, so it stays 0.
INSERT INTO "lesson_completions" ("user_id", "video_id", "completed_at", "local_date")
SELECT c.user_id, c.video_id, c.completed_at, (c.completed_at AT TIME ZONE u.timezone)::date
FROM (
  SELECT f.user_id, f.video_id, max(f.first_done) AS completed_at, count(*) AS done
  FROM (
    SELECT s.user_id, g.video_id, g.id, min(a.ended_at) AS first_done
    FROM "segment_attempts" a
    JOIN "practice_sessions" s ON s.id = a.session_id
    JOIN "segments" g ON g.id = a.segment_id
    WHERE a.status <> 'in_progress' AND a.ended_at IS NOT NULL
    GROUP BY s.user_id, g.video_id, g.id
  ) f
  GROUP BY f.user_id, f.video_id
) c
JOIN "users" u ON u.id = c.user_id
WHERE c.done = (SELECT count(*) FROM "segments" g WHERE g.video_id = c.video_id);

INSERT INTO "daily_activity" ("user_id", "date", "lessons_completed", "sentences_done", "cards_reviewed", "qualified")
SELECT d.user_id, d.day, sum(d.lessons), sum(d.sentences), sum(d.cards), sum(d.lessons) >= 1
FROM (
  SELECT user_id, local_date AS day, 1 AS lessons, 0 AS sentences, 0 AS cards FROM "lesson_completions"
  UNION ALL
  SELECT s.user_id, (a.ended_at AT TIME ZONE u.timezone)::date, 0, 1, 0
  FROM "segment_attempts" a
  JOIN "practice_sessions" s ON s.id = a.session_id
  JOIN "users" u ON u.id = s.user_id
  WHERE a.status <> 'in_progress' AND a.ended_at IS NOT NULL
  UNION ALL
  SELECT e.user_id, (r.reviewed_at AT TIME ZONE u.timezone)::date, 0, 0, 1
  FROM "reviews" r
  JOIN "cards" k ON k.id = r.card_id
  JOIN "notebook_entries" e ON e.id = k.entry_id
  JOIN "users" u ON u.id = e.user_id
) d
GROUP BY d.user_id, d.day;
