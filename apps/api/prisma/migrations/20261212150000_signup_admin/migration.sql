-- Feature 003: learner status, admins, admin sessions, audit events, shared devices
-- (specs/003-sign-up-user-admin/data-model.md). No learner data is rewritten.

-- CreateEnum
CREATE TYPE "user_status" AS ENUM ('pending', 'active', 'disabled');

-- CreateEnum
CREATE TYPE "audit_kind" AS ENUM ('signup', 'admin_sign_in', 'admin_sign_in_failed', 'approve', 'reject', 'disable', 'enable', 'set_password');

-- AlterTable
ALTER TABLE "devices" ADD COLUMN     "is_shared" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "data_note_accepted_at" TIMESTAMPTZ(6),
ADD COLUMN     "data_note_version" TEXT,
ADD COLUMN     "last_sign_in_at" TIMESTAMPTZ(6),
ADD COLUMN     "status" "user_status" NOT NULL DEFAULT 'active';

-- Existing accounts (the owner) became 'active' through the default above; from now on a new
-- row is 'pending' unless the code sets the status (sign-up: pending, seed:user: active).
ALTER TABLE "users" ALTER COLUMN "status" SET DEFAULT 'pending';

-- CreateTable
CREATE TABLE "admins" (
    "id" UUID NOT NULL,
    "email" CITEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admins_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admin_sessions" (
    "id" UUID NOT NULL,
    "admin_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMPTZ(6),

    CONSTRAINT "admin_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_events" (
    "id" UUID NOT NULL,
    "at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "kind" "audit_kind" NOT NULL,
    "outcome" TEXT NOT NULL,
    "admin_id" UUID,
    "target_user_id" UUID,
    "target_email_masked" TEXT,
    "ip" INET,

    CONSTRAINT "audit_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "admins_email_key" ON "admins"("email");

-- CreateIndex
CREATE UNIQUE INDEX "admin_sessions_token_hash_key" ON "admin_sessions"("token_hash");

-- CreateIndex
CREATE INDEX "admin_sessions_admin_id_idx" ON "admin_sessions"("admin_id");

-- CreateIndex
CREATE INDEX "audit_events_at_idx" ON "audit_events"("at");

-- CreateIndex
CREATE INDEX "jobs_status_created_at_idx" ON "jobs"("status", "created_at");

-- CreateIndex
CREATE INDEX "users_status_created_at_idx" ON "users"("status", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "admin_sessions" ADD CONSTRAINT "admin_sessions_admin_id_fkey" FOREIGN KEY ("admin_id") REFERENCES "admins"("id") ON DELETE CASCADE ON UPDATE CASCADE;

