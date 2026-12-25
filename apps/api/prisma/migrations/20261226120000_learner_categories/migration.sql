-- fast 20261226-062710: learners' own lesson categories. Additive only, no backfill.

-- AlterTable
ALTER TABLE "videos" ADD COLUMN     "learner_category_id" UUID;

-- CreateTable
CREATE TABLE "learner_categories" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "name" CITEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "learner_categories_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "learner_categories_name_check" CHECK (char_length("name") BETWEEN 1 AND 60)
);

-- CreateIndex
CREATE UNIQUE INDEX "learner_categories_user_id_name_key" ON "learner_categories"("user_id", "name");

-- CreateIndex
CREATE INDEX "videos_learner_category_id_idx" ON "videos"("learner_category_id");

-- AddForeignKey
ALTER TABLE "learner_categories" ADD CONSTRAINT "learner_categories_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "videos" ADD CONSTRAINT "videos_learner_category_id_fkey" FOREIGN KEY ("learner_category_id") REFERENCES "learner_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;
