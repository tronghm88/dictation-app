-- One account table with one role (fast 20261225-074000): learner, moderator or admin.
-- `users.is_moderator` and the `admins` table are merged into `users.role`.
-- Not reversible: back up the database before it runs in production.
BEGIN;

CREATE TYPE "user_role" AS ENUM ('learner', 'moderator', 'admin');
ALTER TABLE "users" ADD COLUMN "role" "user_role" NOT NULL DEFAULT 'learner';
UPDATE "users" SET "role" = 'moderator' WHERE "is_moderator";

-- An admin who also has an account with the same email: that account stays, with its learning
-- data. The admin password wins (someone else may have signed up with the admin's email), and
-- the account's earlier sessions end.
UPDATE "refresh_tokens" SET "revoked_at" = now()
 WHERE "revoked_at" IS NULL
   AND "user_id" IN (SELECT u."id" FROM "users" u JOIN "admins" a ON a."email" = u."email");

-- Workers paired to such an account end too, except those the operator marked as shared or
-- library ones (only the server's command line sets those flags).
UPDATE "devices" SET "revoked_at" = now()
 WHERE "revoked_at" IS NULL AND NOT "is_shared" AND NOT "serves_library"
   AND "user_id" IN (SELECT u."id" FROM "users" u JOIN "admins" a ON a."email" = u."email");
UPDATE "device_auth_requests" SET "status" = 'expired'
 WHERE "status" IN ('pending', 'confirmed')
   AND "user_id" IN (SELECT u."id" FROM "users" u JOIN "admins" a ON a."email" = u."email");

-- A moderator who becomes admin keeps reading the library, which the moderator role gave.
UPDATE "users" u
   SET "role" = 'admin', "password_hash" = a."password_hash", "status" = 'active', "google_sub" = NULL,
       "library_access" = u."library_access" OR u."is_moderator"
  FROM "admins" a
 WHERE u."email" = a."email" AND u."kind" = 'learner';

-- An admin without an account becomes one, with the same id.
INSERT INTO "users" ("id", "email", "password_hash", "status", "role", "created_at")
SELECT a."id", a."email", a."password_hash", 'active', 'admin', a."created_at"
  FROM "admins" a
 WHERE NOT EXISTS (SELECT 1 FROM "users" u WHERE u."email" = a."email");

-- Admin sessions end: everyone signs in again.
DELETE FROM "admin_sessions";
ALTER TABLE "admin_sessions" DROP CONSTRAINT "admin_sessions_admin_id_fkey";
ALTER TABLE "library_suggestions" DROP CONSTRAINT "library_suggestions_decided_by_admin_id_fkey";

-- Point every earlier admin action at the account.
CREATE TEMPORARY TABLE "admin_account" ON COMMIT DROP AS
SELECT a."id" AS "admin_id", u."id" AS "user_id"
  FROM "admins" a JOIN "users" u ON u."email" = a."email"
 WHERE u."id" <> a."id";

UPDATE "audit_events" t SET "admin_id" = m."user_id" FROM "admin_account" m WHERE t."admin_id" = m."admin_id";
UPDATE "videos" t SET "timeline_saved_by_admin_id" = m."user_id" FROM "admin_account" m
 WHERE t."timeline_saved_by_admin_id" = m."admin_id";
UPDATE "segment_reports" t SET "status_changed_by_admin_id" = m."user_id" FROM "admin_account" m
 WHERE t."status_changed_by_admin_id" = m."admin_id";
UPDATE "playlist_imports" t SET "created_by_admin_id" = m."user_id" FROM "admin_account" m
 WHERE t."created_by_admin_id" = m."admin_id";
UPDATE "library_suggestions" t SET "decided_by_admin_id" = m."user_id" FROM "admin_account" m
 WHERE t."decided_by_admin_id" = m."admin_id";
UPDATE "timeline_versions" t SET "saved_by_admin_id" = m."user_id" FROM "admin_account" m
 WHERE t."saved_by_admin_id" = m."admin_id";
UPDATE "quiz_question_reports" t SET "status_changed_by_admin_id" = m."user_id" FROM "admin_account" m
 WHERE t."status_changed_by_admin_id" = m."admin_id";

ALTER TABLE "admin_sessions" ADD CONSTRAINT "admin_sessions_admin_id_fkey"
  FOREIGN KEY ("admin_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "library_suggestions" ADD CONSTRAINT "library_suggestions_decided_by_admin_id_fkey"
  FOREIGN KEY ("decided_by_admin_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

DROP TABLE "admins";

DROP INDEX "users_moderator_idx";
ALTER TABLE "users" DROP CONSTRAINT "users_moderator_learner_check";
ALTER TABLE "users" DROP COLUMN "is_moderator";
ALTER TABLE "users" ADD CONSTRAINT "users_role_learner_check" CHECK ("kind" = 'learner' OR "role" = 'learner');
CREATE INDEX "users_role_idx" ON "users" ("role") WHERE "role" <> 'learner';

COMMIT;
