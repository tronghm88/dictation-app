# Contract: web UI

The learner UI is in Vietnamese. New folder `apps/web/src/features/writing/`.

## Lesson page

- Fourth tab `4 · Viết`, after the others (FR-001). Shown when writing is on.
- Phone: tabs are shown when there is a quiz or writing (research R12).
- The tab never loads or shows the transcript or translations (FR-013).
- The player can play any part, any number of times (FR-012). Playing counts as activity.

## Writing tab states

| State | Shown |
|---|---|
| preparing | "Câu hỏi đang được chuẩn bị." |
| unavailable | "Bài này chưa có bài tập viết." Other tabs work |
| one kind unavailable | that kind is named as not available; the other kind works |
| writing | kind choice, question, word target, word count, save state ("Đã lưu" / "Chưa lưu"), reviews left |
| no agreement | notice dialog on first send; "Không đồng ý" keeps writing and saving |
| review running | progress text; the learner may leave the page |
| not scored | reason and next step, never a 0 |
| failed | "Chưa chấm được. Lượt của bạn không bị trừ." with retry |
| done | score, four criteria, the text with marks, suggestions, strength, next step; "Viết lại" |
| rewritten | note about progress, first and latest score together, one tab per review |
| limit used | time of the next reviews; writing still saves |
| own limit 0 | "Tài khoản của bạn hiện chưa được chấm bài."; writing still saves |
| call limit | "Hôm nay đã hết lượt dùng AI. Bạn có thể gửi lại lúc …"; writing still saves |

Essay on a phone: named, not writable ("Bài luận cần máy tính"); written essays are read-only.

Essay result: "khoảng 5.5–6.5" with "Ước lượng để luyện tập, không phải điểm IELTS chính thức".
Short result: score with "Cần luyện thêm", "Khá" or "Tốt".

## Result: the text with marks (FR-032 to FR-034)

- Tabs "Lần 1", "Lần 2"… choose a review; the latest is selected.
- The learner's text, unchanged. A mistake: wrong words red and struck through, the correction in
  green right after. Hover, focus or tap shows a tooltip with the kind and the explanation.
- Screen readers hear "sai: go, sửa thành: went". Colour is never the only sign.
- Switch "Ẩn đáp án, tôi tự sửa" (off at first, remembered): the words stay marked, the correction is
  hidden until the learner opens it in the tooltip.
- "Gợi ý viết tự nhiên hơn": a list with quote, better wording and reason, in a different colour.
  Choosing one highlights its quote in the text.
- Mistakes without a place are listed under the text.
- Four criteria, each "mức/5" (short) or "mức/9" (essay) with its reason. Short: "Trả lời câu hỏi",
  "Mạch lạc", "Từ vựng", "Ngữ pháp". Essay: "Đáp ứng đề bài", "Mạch lạc và liên kết", "Từ vựng",
  "Ngữ pháp". A lowered level says "Bài còn ngắn nên tiêu chí này bị giới hạn".
- No button copies a corrected text.

## Notice (FR-017)

Says: the text you write, the question, the lesson level, a few main ideas of the lesson and, when you send a new version, the earlier comments on that text are sent
to **{company}** to review your writing; "Không viết thông tin riêng tư về bạn hoặc người khác.";
your name, email and audio are not sent; your texts are kept in the app until you delete them; you can
withdraw in settings.

## Comment report dialog (FR-036)

Says before sending:

> Quản trị viên và người kiểm duyệt sẽ đọc được nhận xét này và câu được trích. Họ không biết bạn là
> ai. Hệ thống vẫn ghi nhận báo cáo này thuộc tài khoản của bạn. Báo cáo vẫn được giữ lại nếu bạn
> xoá bài viết.

## Saving (FR-014)

Save 2 s after typing stops, on tab change and on leaving. Offline: keep the text on the page, show
"Chưa lưu", save when the connection is back, and warn before the page closes. Nothing is kept in
browser storage.

## Other pages

- `/settings/writing`: agreement state, withdraw, link to "Bài viết của bạn".
- `/writing`: list of all texts; open one to read it or delete it (confirm).
- Deleting an own lesson warns that its texts are deleted too.
- Home "one more exercise": "Viết về bài này" → `/videos/{id}?tab=writing`. Computer only.

## Staff

- Lesson editor (moderator and admin): section "Câu hỏi viết" with edit, new question, main ideas
  read-only.
- Reports views: groups "Câu hỏi viết" and "Nhận xét bị đánh dấu sai". Admin also: totals.
- Admin screens follow `design-system/dictation-admin/MASTER.md`.

## Accessibility

Labelled text area, word count and save state announced politely, dialogs keyboard operable, status
with icon and text.
