# Quickstart: Moderators and the Lesson Editor

For the operator (today: the owner) after the feature is merged, and as the manual check of the
main flows. Production steps need human approval (constitution workflow gate).

## 1. Migrate and configure

1. Back up the database (`pg_dump`). Run `npm run prisma:migrate -w apps/api` (dev) or
   `prisma:deploy` (production, after approval). Check:
   `SELECT count(*) FROM segment_reports WHERE snapshot_text IS NULL` = 0, and
   `\d segments` shows the partial unique index on `(video_id, idx) WHERE retired_at IS NULL`.
2. Add the `EDITOR_*` variables (data-model §9) to the api environment, or keep the defaults.
   Keep `EDITOR_LOW_CONFIDENCE_SCORE` equal to the worker's `lowConfidenceScore`. Check: a wrong
   value (for example `EDITOR_GAP_S=-1`) stops the api with the variable name.
3. Update the worker; the device that serves the library now also claims `enrich_sentences`.

## 2. Make a moderator

In `/admin/users`, open an active learner → "Đặt làm moderator". Check: the user list filter
"Chỉ moderator" shows the account; the learner (after a page reload, no new sign-in) sees
"Báo lỗi bài học" in the nav and "Sửa bài học" on library lessons, even with library access off.

## 3. Fix a timeline (as the moderator)

1. Open a library lesson → "Sửa bài học" → "Timeline". Turn on "Chỉ hiện câu cần xem".
2. Split a "Quá dài" sentence by clicking a gap between two words; trim a sentence with "Có đoạn
   im lặng" by dragging its start to the first word; delete an empty sentence; change one word
   with "Sửa từ". Press "Lưu".
3. Check as a learner with library access: the sentence count and words changed; playback of
   the trimmed sentence starts at the new time; a completed, unchanged sentence is still
   completed; the new sentences show "Đang tạo bản dịch…" until the worker runs, then a
   translation.

## 4. Conflict and restore

1. Open the same lesson's Timeline in two browsers (moderator and admin). Save in one, then in
   the other. Check: the second shows the conflict message and keeps its draft.
2. As admin, `/admin/library/:id/edit` → "Lịch sử" → restore the previous version. Check: the
   learner sees the old sentences again; the audit log has `timeline_restore`.

## 5. Reports

1. As two learners, use "Báo đáp án sai" on the same library sentence.
2. As the moderator, open "Báo lỗi bài học". Check: one row "2 báo cáo", reporter shown by
   name (or `xx***@domain` when they have no name); "Mở trong trình sửa" selects that sentence; "Đánh dấu đã xử lý" moves it out
   of "Đang mở". As admin, the same row shows full emails.

## 6. Remove the role

`/admin/users` → "Bỏ quyền moderator". Check: the moderator's open editor cannot save ("Bạn
không còn quyền sửa bài học."); `/moderation/*` answers `403`; the Library tab follows the
account's own access setting again.

## 7. Automated checks

`npm run lint && npm run typecheck && npm test` (all workspaces, including
`packages/timeline`); worker `uv run pytest`; Playwright editor flows (`apps/web` e2e).
