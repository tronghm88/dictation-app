# Contract: web UI

Admin area only, following `design-system/dictation-admin/MASTER.md`. Text is Vietnamese.

## Page "Chi phí AI" (`/admin/ai-cost`, menu item after "Người dùng")

In this order:

1. Month choice (the current month first).
2. "Tháng này" with the budget and percent; "Dự kiến cả tháng" (from day 7); "Nếu mọi người dùng hết
   giới hạn".
3. Note "Chi phí là ước tính. Hoá đơn của nhà cung cấp có thể cao hơn." with the number of failed
   calls without tokens, and "Thiếu giá cho một số model" when `complete` is false.
4. Table "Theo việc": uses, tokens in / out, cost, average of one use, failed calls; a switched-off
   feature says why.
5. Table "Theo ngày": date and cost, with a bar; the number is always shown as text.
6. Spread line and table "Theo người dùng", sortable by cost, with "Tải CSV".

States: loading, error with retry, "Chưa có lượt dùng AI trong tháng này".

A money value that is not known is "—" with the reason, never "$0.00".

## Overview banners

Icon and text, `role="status"`: "Chi phí AI đã đạt 80% ngân sách tháng." (warning), "Đã dùng hết ngân
sách AI tháng này. AI vẫn đang chạy." (error), "Dự kiến chi phí AI tháng này vượt ngân sách."
(warning). Each links to the page.

## AI access

Users page: a column "AI" (icon and text "Được dùng" / "Chưa bật") and the row action "Bật AI" /
"Tắt AI". Banners on the overview: "Chưa có giá cho model …, chưa cảnh báo ngân sách được."
(warning) and "Hôm nay đã dùng hết giới hạn gọi AI của cả app. AI tạm dừng đến …" (warning).

## Users page

Row action "Giới hạn AI": for each limit the default or an own number (0 allowed), "Về mặc định", and
a warning when the writing limit is above the limit of all calls.

## Learner

No cost anywhere. A report that got no AI comments because of a limit shows no note about AI.
The sign-up data note adds: "Ứng dụng đếm số lần mỗi người dùng AI; quản trị viên xem được các con
số này, không xem được nội dung qua đó."
