-- CreateTable
CREATE TABLE "notebook_entries" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "vocab_item_id" UUID,
    "segment_id" UUID NOT NULL,
    "text" TEXT NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notebook_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cards" (
    "id" UUID NOT NULL,
    "entry_id" UUID NOT NULL,
    "box" SMALLINT NOT NULL DEFAULT 1,
    "due_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "cards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reviews" (
    "id" UUID NOT NULL,
    "card_id" UUID NOT NULL,
    "remembered" BOOLEAN NOT NULL,
    "reviewed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reviews_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "notebook_entries_user_id_created_at_idx" ON "notebook_entries"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "notebook_entries_segment_id_idx" ON "notebook_entries"("segment_id");

-- CreateIndex
CREATE UNIQUE INDEX "notebook_entries_user_id_vocab_item_id_key" ON "notebook_entries"("user_id", "vocab_item_id");

-- CreateIndex
CREATE UNIQUE INDEX "cards_entry_id_key" ON "cards"("entry_id");

-- CreateIndex
CREATE INDEX "cards_due_at_idx" ON "cards"("due_at");

-- CreateIndex
CREATE INDEX "reviews_card_id_reviewed_at_idx" ON "reviews"("card_id", "reviewed_at");

-- AddForeignKey
ALTER TABLE "notebook_entries" ADD CONSTRAINT "notebook_entries_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notebook_entries" ADD CONSTRAINT "notebook_entries_vocab_item_id_fkey" FOREIGN KEY ("vocab_item_id") REFERENCES "vocab_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notebook_entries" ADD CONSTRAINT "notebook_entries_segment_id_fkey" FOREIGN KEY ("segment_id") REFERENCES "segments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cards" ADD CONSTRAINT "cards_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "notebook_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_card_id_fkey" FOREIGN KEY ("card_id") REFERENCES "cards"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Leitner box 1–5 (F-26); not expressible in the Prisma schema
ALTER TABLE "cards" ADD CONSTRAINT "cards_box_check" CHECK ("box" BETWEEN 1 AND 5);
