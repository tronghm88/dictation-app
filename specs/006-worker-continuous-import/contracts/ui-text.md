# Admin UI: routes and Vietnamese text

Admin area only (`apps/web/src/admin`), design system `design-system/dictation-admin/MASTER.md`.

## Routes

| Route | Page | Notes |
|---|---|---|
| `/admin` (index), after login | → `/admin/dashboard` | was `/admin/users` |
| `/admin/dashboard` | `DashboardPage` | first nav item "Tổng quan" (new Lucide icon `home` in `admin/ui/Icon.tsx`) |
| `/admin/imports` | `ImportsPage` | nav item "Nhập từ YouTube" (new Lucide icon `list-video`), after "Thư viện" |
| `/admin/imports/:id` | `ImportPage` | |

## Dashboard page

| Element | Text |
|---|---|
| `<h1>` | Tổng quan |
| Empty state | Không có cảnh báo. |
| `worker_offline` (error alert) | Worker chưa liên lạc từ {dd/MM HH:mm}. Kiểm tra máy worker. / when never seen: Chưa có worker thư viện nào liên lạc. |
| `youtube_cooldown` (`alert-warning`) | YouTube đang tạm dừng trên máy worker đến {dd/MM HH:mm} vì bị giới hạn truy cập. Các bài khác vẫn được xử lý. |
| `import_failures` (error alert) | Import "{title}" có {n} video lỗi. **Xem import** (link) |


## Imports list

| Element | Text |
|---|---|
| `<h1>` | Nhập từ YouTube |
| Form label / help | Link playlist hoặc kênh YouTube / Ví dụ: youtube.com/playlist?list=… hoặc youtube.com/@ten-kenh |
| Category select label | Chủ đề (bắt buộc) — first option "— Chọn chủ đề —", last option "+ Tạo chủ đề mới…" which shows a name field "Tên chủ đề mới" |
| Submit | Đọc danh sách |
| Errors | Chọn chủ đề cho import này. / Link này không phải playlist hoặc kênh YouTube. / Danh sách này đang được nhập. **Mở import** |
| Budget line | Mỗi ngày nhập tối đa {budget} video từ playlist (hôm nay đã dùng {used}). Đổi trên server. |
| Table columns | Nguồn · Chủ đề · Trạng thái · Tiến độ · Dự kiến xong |
| Category removed (list and import page) | Chủ đề đã xoá *(added during implementation, owner to review)* |

State badges (icon + text): `listing` Đang đọc danh sách · `list_failed` Không đọc được · 
`awaiting_confirmation` Chờ xác nhận · `queued` Đang chờ (vị trí {n}) · `running` Đang nhập ·
`paused` Tạm dừng · `done` Xong · `cancelled` Đã huỷ.

## Import page

| Element | Text |
|---|---|
| Confirm step | Tìm thấy {found} video. Sẽ thêm {toAdd}, bỏ qua {leftOut}. Dự kiến {days} ngày (xong khoảng {date}). Buttons: **Bắt đầu nhập** · Huỷ bỏ (deletes) |
| Truncated note | Danh sách có hơn {max} video; chỉ lấy {max} video đầu. |
| Actions | Tạm dừng · Tiếp tục · Huỷ import (confirm dialog: "Huỷ import? Các bài đã tạo vẫn ở trong thư viện; video đang chờ sẽ bị bỏ.") |
| Paused at head note | Import này đang tạm dừng nên các import sau phải chờ. |
| Item states | Đang chờ · Đang xử lý · Xong · Lỗi · Bỏ qua · Đã bỏ |
| Left-out reasons | `already_in_library` Đã có trong thư viện · `live` Video trực tiếp · `unavailable` / `video_unavailable` Không xem được · `too_long` Quá dài (tối đa {n} phút) · `members_only` Chỉ cho hội viên · `age_restricted` Giới hạn độ tuổi · `not_embeddable` Không cho nhúng · `geo_blocked` Bị chặn theo quốc gia · `duplicate` Trùng trong danh sách · `unknown` Lý do khác *(last two added during implementation, owner to review)* |

## Categories page (changed)

| Element | Text |
|---|---|
| Delete refused, `409 category_in_use_by_import` | Một import đang dùng chủ đề này. **Mở import** *(added during implementation, owner to review)* |
