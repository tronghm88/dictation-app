-- fast 20261225-074000: Google's stable user id. Nullable: set at the first Google sign-in of an
-- account. Unique: one Google user opens one account.
ALTER TABLE "users" ADD COLUMN "google_sub" TEXT;
CREATE UNIQUE INDEX "users_google_sub_key" ON "users"("google_sub");
