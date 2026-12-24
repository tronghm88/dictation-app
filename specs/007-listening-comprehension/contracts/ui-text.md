# Contract: screens and Vietnamese UI text

## Lesson page `/videos/:videoId`

Header (title, level badge, back link) above two ARIA tabs `1 · Nghe hiểu`, `2 · Nghe chép`
(arrow/Home/End keys, as `EditorPage`). `?tab=quiz|dictation` overrides the default tab.
Library lessons show the confirmed level in the badge.

## Quiz tab

| State | Content |
|---|---|
| preparing | "Quiz đang được tạo. Hãy quay lại sau." |
| unavailable | "Bài học này chưa có quiz." + (own lesson) "Tạo quiz mới" |
| before listen 1 | questions and options; "Nghe lượt 1"; "Bạn được nghe toàn bài 2 lượt, không tua được." |
| listening | player, "Tạm dừng" / "Nghe tiếp", time elapsed / total, "Lượt 1/2" |
| after listen 1 | "Nghe lượt 2" (speed 0.75x / 1x), "Nộp bài" |
| after listen 2 | list of short parts by time ("0:00–0:32"), "Còn 3 lần nghe đoạn ngắn", "Nộp bài" |
| confirm blanks | "Còn {n} câu chưa trả lời. Nộp bài?" |
| result | "Điểm lần nghe đầu" / "Điểm cuối", "Đã nghe {n} lượt", per question "Đúng"/"Sai" with icon, "Đáp án đúng", "Câu trong bài", "Nghe đoạn này", "Transcript", "Báo câu hỏi lỗi" (library), "Làm lại" |
| quiz changed | "Quiz đã được cập nhật. Hãy làm lại từ đầu." |
| tries | "Lần đầu", "Làm lại" |

Report reasons: "Đáp án đúng bị sai", "Câu hỏi khó hiểu", "Không có trong bài nghe", "Khác".

No transcript, translation or vocabulary before submit. The quiz puts no layer over the YouTube
player, also no caption cover (owner decision 2026-12-24; YouTube terms, research R6): captions
are loaded off, and a learner whose YouTube settings force them turns them off there. There are
no controls, and a jump is undone by the player code. On audio lessons the shared placeholder is
shown. When the quiz state is `off`, the lesson page has no tabs and looks as before.

## Lesson tiles

"Nghe hiểu: chưa làm | đang làm | {score}" and "Nghe chép: chưa làm | đang làm | xong".

## Lesson editor (moderator and admin)

Third section `?section=quiz` "Câu hỏi": list with correct option marked, evidence, "Sửa", "Xoá",
"Tạo lại quiz"; notices "Bài đã được sửa sau khi tạo quiz." and "Trình độ quiz khác trình độ đã
xác nhận." Admin styles follow `design-system/dictation-admin/MASTER.md`.

## Reports view

Second group "Câu hỏi quiz": "Chấp nhận (xoá câu hỏi)" with a confirm dialog, "Bỏ qua".
