-- fast 20261219-113633: the learner's chosen name. Nullable: existing accounts and seed:user
-- accounts have none until the learner sets it in Settings. The rule is checked by the api.
ALTER TABLE "users" ADD COLUMN "display_name" VARCHAR(30);
