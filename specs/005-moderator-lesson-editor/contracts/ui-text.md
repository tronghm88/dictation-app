# Contract: Routes and UI text (Vietnamese, as the rest of the app)

## Routes

| App | Route | Who |
|---|---|---|
| learner | `/videos/:videoId/edit?section=info\|timeline&sentence=N` | moderator |
| learner | `/moderation/reports` | moderator |
| admin | `/admin/library/:id/edit?section=…&sentence=N` | admin |
| admin | `/admin/reports` | admin |

Desktop only (existing `DesktopOnly`, text: "Trình sửa bài học cần màn hình lớn hơn. Hãy dùng
máy tính.").

## Entry

| Place | Text |
|---|---|
| Lesson page header, library tile menu, admin library row | "Sửa bài học" + badge with open report count |
| Learner nav (moderator only) | "Báo lỗi bài học" (the existing "/reports" page is the AI evaluation reports; do not reuse its name) |
| Admin nav | "Báo lỗi bài học" |
| Admin users: column / filter / action | "Moderator" / "Chỉ moderator" / "Đặt làm moderator", "Bỏ quyền moderator" |
| Confirm on | "Cho {email} quyền sửa bài trong thư viện và xem báo cáo?" |

## Editor

| Element | Text |
|---|---|
| Tabs | "Thông tin bài học", "Timeline" |
| Info fields | "Tiêu đề", "Trình độ (CEFR)", "AI ước lượng: {level}", "Chủ đề", "Thẻ" |
| Buttons | "Lưu", "Bỏ thay đổi", "Hoàn tác", "Làm lại" |
| Unsaved guard | "Bạn có thay đổi chưa lưu." → "Lưu" / "Bỏ thay đổi" / "Ở lại" |
| Flag chips | "Trống", "Có đoạn im lặng", "Quá dài", "Chồng lên câu sau", "Khoảng trống dài", "{n} báo cáo" |
| Filter | "Chỉ hiện câu cần xem" |
| Sentence actions | "Nghe", "Nghe 2 giây trước", "Nghe 2 giây sau", "Tách câu tại đây", "Gộp với câu sau", "Chuyển từ đầu lên câu trước", "Chuyển từ cuối xuống câu sau", "Sửa từ", "Xoá câu", "Đặt đầu câu = vị trí đang phát", "Đặt cuối câu = vị trí đang phát" |
| Split hint | "Bấm vào khoảng giữa hai từ để tách câu" |
| Word chips (side panel) | "+ từ"; icon buttons with aria-label "Sửa từ {w}", "Xoá từ {w}", "Chuyển từ đầu lên câu trước", "Chuyển từ cuối xuống câu sau" |
| Cut-word warning | "Mốc thời gian này cắt ngang từ “{w}”." |
| Word-outside warning | "Từ “{w}” nằm ngoài thời gian của câu. Hãy sửa câu nếu cần." |
| Save refused | "Chưa lưu được: {n} câu cần sửa." + list "Câu {i}: {problem}" |
| Problems | "Kết thúc trước khi bắt đầu", "Chồng lên câu khác", "Ngoài độ dài bài", "Câu không có từ", "Bài phải có ít nhất 1 câu", "Từ dài quá 50 ký tự" |
| Conflict | "Bài này vừa được {savedBy} sửa lúc {time}. Thay đổi của bạn vẫn còn ở đây; hãy tải lại và làm lại." |
| Saved | "Đã lưu. Học viên sẽ thấy câu mới khi mở lại bài." |
| Translation pending | "Đang tạo bản dịch…" |
| Role removed | "Bạn không còn quyền sửa bài học." |
| Lesson removed | "Bài học này không còn tồn tại." |
| History (admin) | "Lịch sử", "Khôi phục phiên bản {n}" |

## Reports view

| Element | Text |
|---|---|
| Filters | "Đang mở", "Đã xử lý", "Bỏ qua", "Bài học" |
| Row | "Câu {n}", "{count} báo cáo", "Người báo: {name or masked email}" |
| Actions | "Mở trong trình sửa", "Đánh dấu đã xử lý", "Bỏ qua", "Mở lại", "Ghi chú" |
| Retired sentence | "Câu này đã được sửa; mở câu hiện tại ở cùng thời điểm." |

## Learner

| Event | Text |
|---|---|
| `409 lesson_updated` | "Bài học vừa được cập nhật. Đang tải lại…" |

## Added at implementation (2026-12-19)

| Where | Text |
|---|---|
| Info tab, after save | Đã lưu. |
| Info tab, title check | Tiêu đề phải có từ 1 đến 200 ký tự. |
| Info tab, level estimate | Dùng trình độ này |
| Info tab, tags | Thêm thẻ |
| Info tab, conflict (`info_conflict` has no `savedBy`) | Bài này vừa được sửa lúc {time}. Thay đổi của bạn vẫn còn ở đây; hãy tải lại và làm lại. |

Moderators choose a category from `GET /library/filters` (categories used by readable library
lessons); an empty category is not offered to moderators.

Timeline section texts added at implementation: "← Về bài học", "Các từ không theo thứ tự thời
gian" (`words_out_of_order`), "Từ phải có chữ hoặc số.", "Từ mới" (input label), "Chọn một câu ở
danh sách bên trái để sửa.", "Lùi/Tiến đầu câu 0,1 giây" and "Lùi/Tiến cuối câu 0,1 giây",
"Tách câu tại đây: sau “{w}”", "Không lưu được. Hãy thử lại.".

Reports and admin texts added at implementation: "Đã thay đổi", "Trạng thái", "Tất cả bài học",
"Ghi chú: ", "Không có báo cáo nào.", "Đang tải báo cáo…", "Không tải được danh sách báo cáo.",
"Trang trước", "Trang sau", "Trang {p} / {n}", nav short label "Báo lỗi"; history panel "Phiên
bản {n}", "Đang dùng", "Bản gốc", "Lưu hoặc bỏ thay đổi trước khi khôi phục.", "Chưa có thẻ".
Editor links: `?section=timeline&segment=<id>` (active reported sentence) or `&at=<seconds>`
(retired sentence: the active sentence containing that time, else the next, else the last);
`?sentence=N` still works.
