-- Security review 005 M1 (specs/005-moderator-lesson-editor/data-model.md §5): store whether a
-- report was made on a library lesson. Moving a learner's lesson to the library keeps the same
-- `videos` row and only changes `user_id`, so "the lesson is a library lesson now" also matched
-- the reports the learner made on their own lesson. Moderators and the admin list only reports
-- with `on_library = true` (FR-007, FR-037). Runs after moderator_lesson_editor. No data is
-- deleted. A production run needs human approval (constitution workflow).

ALTER TABLE "segment_reports" ADD COLUMN "on_library" BOOLEAN;

-- Backfill: existing rows do not record the owner at report time, so it is derived from today's
-- lesson row:
--   on_library = the lesson is owned by the library account now
--                AND the reporter is not the learner the lesson was moved from.
-- Why this is right for lessons moved before and after release 005: a learner's own lesson can
-- be read (and so reported) only by its owner, so before a move every report on it is the
-- owner's, and the move stores that owner in `moved_from_user_id`. Reports by anyone else on a
-- moved lesson were made after the move, on a library lesson. If the original learner was
-- deleted, `moved_from_user_id` is NULL but their reports were deleted with the account (cascade).
-- Known limits (both hide, never show): a report the original learner made after the move, and
-- reports made while a lesson was in the library that was later returned to its learner, get
-- `false`.
UPDATE "segment_reports" AS r
SET "on_library" = coalesce(
      v."user_id" = (SELECT u."id" FROM "users" AS u WHERE u."kind" = 'library' LIMIT 1)
      AND r."user_id" IS DISTINCT FROM v."moved_from_user_id",
      false)
FROM "videos" AS v
WHERE v."id" = r."video_id";

ALTER TABLE "segment_reports" ALTER COLUMN "on_library" SET NOT NULL;
-- End backfill
