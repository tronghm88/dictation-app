-- Feature 006: removing a category keeps the finished playlist imports that used it, as history.
-- Their category_id becomes NULL. An import that is not finished keeps its category: the api
-- refuses the delete (409 category_in_use_by_import) and this check is the last guard.

ALTER TABLE "playlist_imports" ALTER COLUMN "category_id" DROP NOT NULL;

ALTER TABLE "playlist_imports" DROP CONSTRAINT "playlist_imports_category_id_fkey";
ALTER TABLE "playlist_imports" ADD CONSTRAINT "playlist_imports_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "library_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "playlist_imports" ADD CONSTRAINT "playlist_imports_category_check"
  CHECK ("category_id" IS NOT NULL OR "state" IN ('done', 'cancelled', 'list_failed'));
