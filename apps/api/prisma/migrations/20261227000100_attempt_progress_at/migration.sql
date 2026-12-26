-- Spec 010: "worked on most recently" includes progress on a sentence that is not finished yet.
ALTER TABLE "segment_attempts" ADD COLUMN "progress_at" TIMESTAMPTZ(6);
