-- AlterTable: meanings are copied from the vocabulary item when an entry is saved,
-- so they survive a new worker result (which replaces the vocabulary items).
ALTER TABLE "notebook_entries" ADD COLUMN "meaning_en" TEXT,
ADD COLUMN "meaning_vi" TEXT;

-- Entries saved before this migration: copy the meanings that are still reachable.
UPDATE "notebook_entries" e
SET "meaning_en" = v."meaning_en", "meaning_vi" = v."meaning_vi"
FROM "vocab_items" v
WHERE e."vocab_item_id" = v."id";
