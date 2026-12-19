# Contract: UI text and routes (web)

The web app shows Vietnamese text written in the components (no i18n library). The spec's
English messages are the meaning; this table gives the text to use. The owner reviews the
data-handling note before release (spec Assumptions, research R10).

## Routes

| Route | Access | Page |
|---|---|---|
| `/signup` | public; a signed-in learner is sent to `/videos` | Sign-up form (closed message when `signupEnabled` is false) |
| `/login` | public (existing) | + link "Tạo tài khoản" when `signupEnabled` |
| `/admin/login` | public; lazy-loaded admin chunk | Admin sign-in |
| `/admin/users` | admin session; lazy-loaded | User management |
| `/settings/profile` | learner | Profile tab: the learner's name (FR-014; added 2026-12-19, #20261219-113633) |
| `/admin` | → `/admin/users` | |

No learner page links to `/admin/*` (US8).

## Messages

| Spec meaning (English) | Code / place | Text (vi) |
|---|---|---|
| Create an account (link) | `/login` | Tạo tài khoản |
| Already have an account? Sign in | `/signup` | Đã có tài khoản? Đăng nhập |
| Name (field label) | `/signup`, `/settings/profile` (FR-002a, #20261219-113633) | Tên |
| Name: letters without accents, digits and spaces, 1–30 characters | `/name` any keyword (FR-002a) | Tên chỉ gồm chữ cái không dấu, số và dấu cách, dài 1–30 ký tự. |
| Profile (settings tab) | `SettingsLayout` (FR-014) | Hồ sơ |
| Saved. | `/settings/profile` (FR-014) | Đã lưu. |
| Could not save the name | `/settings/profile` other error | Không lưu được tên. Hãy thử lại. |
| Hello, <name> | app header (FR-015) | Xin chào, {name} |
| Enter a valid email address | `/email` `format` or `maxLength` | Hãy nhập một địa chỉ email hợp lệ. |
| Password needs at least 8 characters | `/password` `minLength` | Mật khẩu cần ít nhất 8 ký tự. |
| Password is too long (over 256) | `/password` `maxLength` | Mật khẩu dài quá 256 ký tự. |
| Passwords do not match | web only | Hai mật khẩu không khớp. |
| Please read and accept the note to continue | `/acceptDataNote` `const`, or `required` | Hãy đọc và đồng ý với ghi chú để tiếp tục. |
| Thanks. Your account is waiting for approval… | `202 pending` | Cảm ơn bạn. Tài khoản đang chờ quản trị viên duyệt. Bạn có thể đăng nhập sau khi được duyệt. |
| Too many attempts, try again later | `429` | Bạn đã thử quá nhiều lần. Hãy thử lại sau {n} phút. |
| Sign-up is closed | `404 signup_closed` | Hiện chưa mở đăng ký. |
| Your account is waiting for approval. | `403 account_pending` | Tài khoản của bạn đang chờ duyệt. |
| This account is disabled. Contact the administrator. | `403 account_disabled` | Tài khoản này đã bị khóa. Hãy liên hệ quản trị viên. |
| You have 3 videos waiting… | `409 too_many_waiting` | Bạn đang có {limit} video chờ xử lý. Hãy thêm video mới khi một video đã sẵn sàng. |
| Lessons are prepared by the shared worker | `WorkersPage` note | Bài học của bạn được chuẩn bị bởi máy xử lý chung. Bạn không cần đăng ký máy riêng. |

## Data-handling note (sign-up page, FR-013) — draft for owner review

> Video bạn thêm và bản ghi lời (transcript) tạo từ video đó được xử lý trên một máy do chủ
> ứng dụng vận hành. Dữ liệu học tập của bạn chỉ tài khoản của bạn xem được. Báo cáo AI dùng
> số liệu thống kê đã ẩn danh, được gửi tới một nhà cung cấp AI trên cloud.
>
> ☐ Tôi đã hiểu và đồng ý.

(English meaning: videos you add, and the transcripts made from them, are processed on a
machine run by the app owner. Your learning data is visible only to your account. AI reports
use anonymised statistics sent to a cloud AI provider. ☐ I understand and agree.)

Version: `2026-12-1` (`SIGNUP_DATA_NOTE_VERSION`). Change the version when the text changes.

## Admin pages (vi)

| Element | Text |
|---|---|
| Admin sign-in title | Đăng nhập quản trị |
| Wrong credentials | Email hoặc mật khẩu không đúng. |
| Users page title | Quản lý người dùng |
| Status labels | Chờ duyệt / Đang hoạt động / Đã khóa |
| Last sign-in empty | Chưa từng |
| Name column / no name (FR-030, #20261219-113633) | Tên / — |
| Search label (FR-031, #20261219-113633) | Tìm email hoặc tên |
| Actions | Duyệt / Từ chối / Khóa / Mở khóa / Đặt mật khẩu mới |
| Reject confirm | Từ chối và xóa yêu cầu của {email}? |
| Disable confirm | Khóa tài khoản {email}? Người dùng sẽ bị đăng xuất trong tối đa 15 phút. |
| `409 status_changed` | Tài khoản vừa được thay đổi. Danh sách đã được tải lại. |
| Session expired | Phiên quản trị đã hết hạn. Hãy đăng nhập lại. |
| Sign out | Đăng xuất |
