-- Feature 013 (AI cost control), specs/013-ai-cost-control/data-model.md.
-- Additive only: four enums, enum values, users.ai_enabled and three tables. The CHECK at the end
-- is written by hand (Prisma cannot express it).

-- CreateEnum
CREATE TYPE "ai_feature" AS ENUM ('writing_review', 'report_comments');

-- CreateEnum
CREATE TYPE "ai_call_origin" AS ENUM ('user', 'operator');

-- CreateEnum
CREATE TYPE "ai_call_result" AS ENUM ('pending', 'ok', 'failed');

-- CreateEnum
CREATE TYPE "ai_limit_key" AS ENUM ('writing_review', 'report_comments', 'all_calls');

-- AlterEnum (the new values are not used in this migration)
ALTER TYPE "audit_kind" ADD VALUE 'ai_limit_set';
ALTER TYPE "audit_kind" ADD VALUE 'ai_access_set';

-- AlterEnum
ALTER TYPE "report_ai_status" ADD VALUE 'limit';

-- AI access (FR-035): accounts that exist keep AI; every later account starts without it.
ALTER TABLE "users" ADD COLUMN "ai_enabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "users" ALTER COLUMN "ai_enabled" SET DEFAULT false;
-- end of AI access

-- CreateTable
CREATE TABLE "ai_calls" (
    "id" UUID NOT NULL,
    "user_id" UUID,
    "origin" "ai_call_origin" NOT NULL,
    "feature" "ai_feature" NOT NULL,
    "use_id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "requested_model" TEXT NOT NULL,
    "model" TEXT,
    "tokens_in" INTEGER,
    "tokens_out" INTEGER,
    "price_in" DECIMAL(12,6),
    "price_out" DECIMAL(12,6),
    "cost_usd" DECIMAL(12,6),
    "result" "ai_call_result" NOT NULL,
    "day" DATE NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(6),

    CONSTRAINT "ai_calls_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_user_limits" (
    "user_id" UUID NOT NULL,
    "key" "ai_limit_key" NOT NULL,
    "value" INTEGER NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by_admin_id" UUID,

    CONSTRAINT "ai_user_limits_pkey" PRIMARY KEY ("user_id","key")
);

-- CreateTable
CREATE TABLE "ai_limit_days" (
    "user_id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "key" "ai_limit_key" NOT NULL,

    CONSTRAINT "ai_limit_days_pkey" PRIMARY KEY ("user_id","day","key")
);

-- CreateIndex
CREATE INDEX "ai_calls_user_id_day_idx" ON "ai_calls"("user_id", "day");

-- CreateIndex
CREATE INDEX "ai_calls_day_feature_idx" ON "ai_calls"("day", "feature");

-- CreateIndex
CREATE INDEX "ai_calls_use_id_idx" ON "ai_calls"("use_id");

-- AddForeignKey
ALTER TABLE "ai_calls" ADD CONSTRAINT "ai_calls_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_user_limits" ADD CONSTRAINT "ai_user_limits_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_limit_days" ADD CONSTRAINT "ai_limit_days_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CheckConstraint
ALTER TABLE "ai_user_limits" ADD CONSTRAINT "ai_user_limits_value_check" CHECK ("value" BETWEEN 0 AND 1000);
