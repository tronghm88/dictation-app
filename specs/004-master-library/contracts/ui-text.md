# Contract: Routes and UI text

The web app UI is Vietnamese (no i18n, as in spec 003). The English text is the meaning from
the spec; the Vietnamese text is a draft the owner reviews before release.

## Learner routes (changed)

| Route | Change |
|---|---|
| `/videos` (changed 2026-12-17, #20261217-223000) | "Luyện nghe", tab "File của tôi": own lessons as tiles (thumbnail, name; live stage, queue position and error when not ready; cancel / delete), "Thêm bài học" opens the add modal. Was: one list with "Library" / "Mine" labels, filters and the add form |
| `/library` (new, 2026-12-14, #20261214-203557; changed 2026-12-17, #20261217-223000) | "Luyện nghe", tab "Thư viện" (only when the library is visible): category cards with ready-lesson counts, "Chưa phân loại" last |
| `/library/:categoryId` (new, 2026-12-14, #20261214-203557; changed 2026-12-17, #20261217-223000) | Ready lessons of the category (`none` = without category) as tiles (thumbnail, name); level and tag filters; back link |
| add modal on `/videos` | Tabs "YouTube link" / "Audio file" (one file); quota and limits shown before adding |
| `/lessons/:id` | No "correct" action on library lessons; "Suggest to library" on own ready lessons; "Estimated level" panel on own lessons |

## Admin routes (new, lazy admin chunk)

`/admin/library` (list, add YouTube link, edit meta, estimate, remove), `/admin/library/:id`
(sentences, suggested level), `/admin/categories`, `/admin/suggestions`,
`/admin/suggestions/:id`, and on `/admin/users` two new columns + actions (library access,
daily quota, "Move lessons to library").

## Messages

| Key | English (spec) | Vietnamese (draft) |
|---|---|---|
| label.library | Library | Thư viện |
| quota.reached | You can add {n} new lesson(s) per day. You can add another after 00:00 (Vietnam time). | Bạn chỉ thêm được {n} bài mới mỗi ngày. Bạn có thể thêm bài tiếp sau 00:00 (giờ Việt Nam). |
| quota.line | New lessons today: {used} of {n} | Bài mới hôm nay: {used}/{n} |
| quota.unlimited | No daily limit | Không giới hạn mỗi ngày |
| youtube.tooLong | This video is longer than {m} minutes. | Video này dài hơn {m} phút. |
| audio.tooLarge | This file is larger than {mb} MB. | File này lớn hơn {mb} MB. |
| audio.tooLong | This audio is longer than {m} minutes. | Audio này dài hơn {m} phút. |
| audio.notAudio | This is not a supported audio file. | Đây không phải file audio được hỗ trợ. |
| audio.duplicate | You already have this audio as a lesson. | Bạn đã có bài học từ audio này. |
| audio.unavailable | Uploads are not possible right now. Try again later. | Hiện chưa thể tải lên. Vui lòng thử lại sau. |
| audio.inProgress | You are uploading another file. Wait until it has finished. | Bạn đang tải lên một file khác. Hãy chờ file đó xong. |
| audio.busy | The server is busy. Try again in a few minutes. | Máy chủ đang bận. Hãy thử lại sau ít phút. |
| queue.waiting | Waiting: {n} lesson(s) before yours. | Đang chờ: còn {n} bài trước bài của bạn. |
| queue.cap | Waiting: today's preparation limit is reached. Your lesson will start tomorrow. | Đang chờ: hôm nay đã đạt giới hạn xử lý. Bài của bạn sẽ bắt đầu vào ngày mai. |
| stage.* | Preparing: transcribing / translating / … | Đang xử lý: chép lời / dịch / … |
| cancel.confirm | Cancel this lesson? You can add another lesson today. | Hủy bài này? Bạn có thể thêm bài khác trong hôm nay. |
| cancel.started | Preparation has started; it can no longer be cancelled. | Bài đã bắt đầu xử lý, không thể hủy nữa. |
| lesson.removed | This lesson was removed. | Bài học này đã bị gỡ. |
| suggest.action | Suggest to library | Đề xuất vào thư viện |
| suggest.pending | Suggested | Đã đề xuất |
| suggest.approved | Added to library | Đã được thêm vào thư viện |
| suggest.rejected | Not added to library | Không được thêm vào thư viện |
| suggest.duplicate | This video is already in the library. | Video này đã có trong thư viện. |
| level.estimate | Estimated level: {level} (AI estimate) | Trình độ ước lượng: {level} (AI ước lượng) |
| level.estimate.badge | {level} · AI estimate — badge under the lesson title; `level.estimate` is its accessible name (added 2026-12-23, #20261223-064848) | {level} · AI ước lượng |
| level.notSet | Level not set | Chưa có trình độ |
| category.none | Uncategorized | Chưa phân loại |
| library.readOnly | Library lessons cannot be corrected. Use "Report wrong answer". | Không sửa được câu trong bài thư viện. Hãy dùng "Báo đáp án sai". |
| listening.nav | Listening Practice | Luyện nghe |
| listening.mine | My files | File của tôi |
| listening.mineEmpty | You have no lessons yet. Press "Add lesson". | Bạn chưa có bài nào. Hãy bấm "Thêm bài học". |
| lesson.back | ← Lessons | ← Danh sách bài |
| modal.close | Close | Đóng |
| library.nav | Library | Thư viện |
| library.lessonCount | {n} lessons | {n} bài |
| library.empty | The library has no lessons yet. | Thư viện chưa có bài nào. |
| library.closed | The library is not open for your account. | Thư viện chưa mở cho tài khoản của bạn. |
| library.categoryEmpty | This category has no lessons yet. | Chủ đề này chưa có bài nào. |
| library.noMatch | No lesson matches the filters. | Không có bài nào khớp bộ lọc. |
| library.back | ← Library | ← Thư viện |
| library.loadError | The library could not be loaded. Try again. | Không tải được thư viện. Hãy thử lại. |
| library.lessonsLoadError | The lessons could not be loaded. Try again. | Không tải được danh sách bài. Hãy thử lại. |
| admin.categoryInUse | {n} lessons use this category. Move them first. | {n} bài đang dùng mục này. Hãy chuyển chúng trước. |

## Sign-up data note (spec 003, version bump)

Add one sentence (spec 002 FR-028); `SIGNUP_DATA_NOTE_VERSION` becomes `2026-12-2`:
"Audio files you upload are stored with a third-party storage provider and are prepared on the
owner's computer; they are not sent to any AI service." — VI: "File audio bạn tải lên được lưu
ở một nhà cung cấp lưu trữ bên thứ ba và được xử lý trên máy tính của chủ ứng dụng; chúng không
được gửi tới dịch vụ AI nào."

## Strings added during implementation (owner to review)

Vietnamese UI text that the 002 and 004 code added in `apps/web/src` and that is not in the
tables above or in `specs/003-sign-up-user-admin/contracts/ui-text.md` (spec 002 has no UI text
contract; its messages are in the tables above). The text is copied from the code as it is;
`{name}` is a value that the code fills in. Not listed: text that the app already used before
002/004 with the same words (for example "Đang tải…", "Lưu", "Hủy", "Trạng thái"), and labels
without Vietnamese letters ("Audio", "YouTube"). Two reused words have a second meaning now:
"Thẻ" is a lesson tag in the library filter and the admin pages, but a flashcard in the main
menu; "Bài học" is also the title shown for a lesson without a title.

The lower-case words at the top of the lesson list table are the stage names shown after
"Đang xử lý: " (the `stage.*` row above lists only "chép lời" and "dịch").

### Learner: lesson list (`/`)

| Text (vi) | File |
|---|---|
| kiểm tra | `apps/web/src/features/videos/VideoListPage.tsx` |
| tải về | `apps/web/src/features/videos/VideoListPage.tsx` |
| căn thời gian | `apps/web/src/features/videos/VideoListPage.tsx` |
| chia câu | `apps/web/src/features/videos/VideoListPage.tsx` |
| tìm từ vựng | `apps/web/src/features/videos/VideoListPage.tsx` |
| ước lượng trình độ | `apps/web/src/features/videos/VideoListPage.tsx` |
| lưu audio | `apps/web/src/features/videos/VideoListPage.tsx` |
| Xóa bài này? Bài học và tiến độ luyện tập của bài sẽ bị xóa, không khôi phục được. | `apps/web/src/features/videos/VideoListPage.tsx` |
| Hủy bài: {title} | `apps/web/src/features/videos/VideoListPage.tsx` |
| Xóa bài: {title} | `apps/web/src/features/videos/VideoListPage.tsx` |
| Không xóa được bài. Hãy thử lại. | `apps/web/src/features/videos/VideoListPage.tsx` |
| Không hủy được bài. Hãy thử lại. | `apps/web/src/features/videos/VideoListPage.tsx` |
| Xóa bài | `apps/web/src/features/videos/VideoListPage.tsx` |
| Hủy bài | `apps/web/src/features/videos/VideoListPage.tsx` |
| Không | `apps/web/src/features/videos/VideoListPage.tsx` |
| Lọc bài thư viện | `apps/web/src/features/videos/LibraryFilters.tsx` |
| Trình độ | `apps/web/src/features/videos/LibraryFilters.tsx` |
| Bỏ lọc | `apps/web/src/features/videos/LibraryFilters.tsx` |

### Learner: add a lesson (modal on `/videos`)

| Text (vi) | File |
|---|---|
| Mỗi lần chỉ tải lên được một file. | `apps/web/src/features/videos/AddVideoPage.tsx` |
| Không tải lên được file. Hãy thử lại. | `apps/web/src/features/videos/AddVideoPage.tsx` |
| Video dài tối đa {l.maxYoutubeMin} phút. | `apps/web/src/features/videos/AddVideoPage.tsx` |
| File tối đa {l.maxAudioMb} MB, dài tối đa {l.maxAudioMin} phút. | `apps/web/src/features/videos/AddVideoPage.tsx` |
| Thêm từ link YouTube | `apps/web/src/features/videos/AddVideoPage.tsx` |
| Đã tải lên. Bài học sẽ được xử lý ở lần chạy tiếp theo của worker. | `apps/web/src/features/videos/AddVideoPage.tsx` |
| Đã hủy tải lên. | `apps/web/src/features/videos/AddVideoPage.tsx` |
| Hãy chọn một file audio. | `apps/web/src/features/videos/AddVideoPage.tsx` |
| Thêm từ file audio | `apps/web/src/features/videos/AddVideoPage.tsx` |
| Hủy tải lên | `apps/web/src/features/videos/AddVideoPage.tsx` |
| Tải lên | `apps/web/src/features/videos/AddVideoPage.tsx` |
| Đang tải lên… {percent}% | `apps/web/src/features/videos/AddVideoPage.tsx` |
| Từ link YouTube | `apps/web/src/features/videos/AddVideoPage.tsx` |
| Từ file audio | `apps/web/src/features/videos/AddVideoPage.tsx` |
| Thêm bài học | `apps/web/src/features/videos/AddVideoPage.tsx` |
| Cách thêm bài học | `apps/web/src/features/videos/AddVideoPage.tsx` |

### Learner: lesson page (`/lessons/:id`)

| Text (vi) | File |
|---|---|
| Đang tải audio… | `apps/web/src/features/lesson/LessonPage.tsx` |
| Không phát được audio của bài học này. Hãy tải lại trang hoặc thử lại sau. | `apps/web/src/features/lesson/LessonPage.tsx` |
| Ảnh bài học đang ẩn | `apps/web/src/features/lesson/LessonPage.tsx` |
| Không gửi được đề xuất. Hãy thử lại. | `apps/web/src/features/lesson/SuggestToLibrary.tsx` |
| Trình độ ước lượng | `apps/web/src/features/lesson/LevelEstimatePanel.tsx` |

### Admin: menu

| Text (vi) | File |
|---|---|
| Quản trị | `apps/web/src/admin/AdminLayout.tsx` |
| Người dùng | `apps/web/src/admin/AdminLayout.tsx` |
| Đề xuất | `apps/web/src/admin/AdminLayout.tsx` |
| Chủ đề | `apps/web/src/admin/AdminLayout.tsx` |

### Admin: users (`/admin/users`)

| Text (vi) | File |
|---|---|
| Không giới hạn | `apps/web/src/admin/UsersPage.tsx` |
| Mặc định ({quota.value ?? '—'}) | `apps/web/src/admin/UsersPage.tsx` |
| Cho {u.email} xem thư viện? Các bài thư viện sẽ hiện trong danh sách của người này. | `apps/web/src/admin/UsersPage.tsx` |
| Tắt quyền xem thư viện của {u.email}? Các bài thư viện sẽ biến mất khỏi danh sách; tiến độ vẫn được giữ. | `apps/web/src/admin/UsersPage.tsx` |
| Đã cho {user.email} xem thư viện. | `apps/web/src/admin/UsersPage.tsx` |
| Đã tắt quyền xem thư viện của {user.email}. | `apps/web/src/admin/UsersPage.tsx` |
| Không đổi được quyền xem thư viện. Hãy thử lại. | `apps/web/src/admin/UsersPage.tsx` |
| Bài mới mỗi ngày | `apps/web/src/admin/UsersPage.tsx` |
| Có | `apps/web/src/admin/UsersPage.tsx` |
| Không | `apps/web/src/admin/UsersPage.tsx` |
| Đặt số bài mỗi ngày {u.email} | `apps/web/src/admin/UsersPage.tsx` |
| Đặt số bài mỗi ngày | `apps/web/src/admin/UsersPage.tsx` |
| {u.libraryAccess ? 'Tắt thư viện' : 'Bật thư viện'} {u.email} | `apps/web/src/admin/UsersPage.tsx` |
| Tắt thư viện | `apps/web/src/admin/UsersPage.tsx` |
| Bật thư viện | `apps/web/src/admin/UsersPage.tsx` |
| Chuyển bài vào thư viện {u.email} | `apps/web/src/admin/UsersPage.tsx` |
| Chuyển bài vào thư viện | `apps/web/src/admin/UsersPage.tsx` |
| Đã chuyển {moved} bài của {moveFor.email} vào thư viện. | `apps/web/src/admin/UsersPage.tsx` |
| Đã đặt số bài mới mỗi ngày cho {quotaFor.email}. | `apps/web/src/admin/UsersPage.tsx` |
| Có bài đã có trong thư viện. Không bài nào được chuyển. | `apps/web/src/admin/UsersPage.tsx` |
| Không chuyển được bài. Hãy thử lại. | `apps/web/src/admin/UsersPage.tsx` |
| Hãy chọn ít nhất một bài. | `apps/web/src/admin/UsersPage.tsx` |
| Chuyển bài của {user.email} vào thư viện | `apps/web/src/admin/UsersPage.tsx` |
| Không tải được danh sách bài. Hãy thử lại. | `apps/web/src/admin/UsersPage.tsx` |
| Người này chưa có bài nào sẵn sàng. | `apps/web/src/admin/UsersPage.tsx` |
| Bài sẵn sàng | `apps/web/src/admin/UsersPage.tsx` |
| Chuyển {chosen.length} bài | `apps/web/src/admin/UsersPage.tsx` |
| Số bài phải là số nguyên từ 0 đến {QUOTA_MAX}. | `apps/web/src/admin/UsersPage.tsx` |
| Không lưu được. Hãy thử lại. | `apps/web/src/admin/UsersPage.tsx` |
| Số bài mới mỗi ngày của {user.email} | `apps/web/src/admin/UsersPage.tsx` |
| Hạn mức | `apps/web/src/admin/UsersPage.tsx` |
| Số bài mỗi ngày (0–{QUOTA_MAX}) | `apps/web/src/admin/UsersPage.tsx` |

### Admin: library list (`/admin/library`)

| Text (vi) | File |
|---|---|
| Đã thêm vào thư viện. Video sẽ được xử lý ở lần chạy tiếp theo của worker. | `apps/web/src/admin/LibraryPage.tsx` |
| Thêm link YouTube | `apps/web/src/admin/LibraryPage.tsx` |
| Mở bài đã có | `apps/web/src/admin/LibraryPage.tsx` |
| Thêm vào thư viện | `apps/web/src/admin/LibraryPage.tsx` |
| Thư viện bài học | `apps/web/src/admin/LibraryPage.tsx` |
| Bài trong thư viện | `apps/web/src/admin/LibraryPage.tsx` |
| Không tải được thư viện. Hãy thử lại. | `apps/web/src/admin/LibraryPage.tsx` |
| Thư viện chưa có bài nào. | `apps/web/src/admin/LibraryPage.tsx` |
| Tiêu đề | `apps/web/src/admin/LibraryPage.tsx` |
| Loại | `apps/web/src/admin/LibraryPage.tsx` |
| Độ dài | `apps/web/src/admin/LibraryPage.tsx` |
| Chủ đề | `apps/web/src/admin/LibraryPage.tsx` |
| Trình độ | `apps/web/src/admin/LibraryPage.tsx` |
| Người học đã bắt đầu | `apps/web/src/admin/LibraryPage.tsx` |
| Ngày thêm | `apps/web/src/admin/LibraryPage.tsx` |
| (gợi ý {item.levelEstimate.level}) | `apps/web/src/admin/LibraryPage.tsx` |
| Đặt chủ đề cho nhiều bài | `apps/web/src/admin/LibraryPage.tsx` |
| Chủ đề cho các bài đã chọn | `apps/web/src/admin/LibraryPage.tsx` |
| Chọn chủ đề… | `apps/web/src/admin/LibraryPage.tsx` |
| Đặt chủ đề cho {n} bài | `apps/web/src/admin/LibraryPage.tsx` |
| Đã đặt chủ đề “{name}” cho {n} bài. | `apps/web/src/admin/LibraryPage.tsx` |
| Hãy chọn chủ đề. | `apps/web/src/admin/LibraryPage.tsx` |
| Chủ đề này không còn nữa. Hãy chọn chủ đề khác. | `apps/web/src/admin/LibraryPage.tsx` |
| Có bài không còn trong thư viện. Chưa có gì thay đổi; hãy chọn lại. | `apps/web/src/admin/LibraryPage.tsx` |
| Không đặt được chủ đề. Hãy thử lại. | `apps/web/src/admin/LibraryPage.tsx` |
| Không tải được danh sách chủ đề. Hãy thử lại. | `apps/web/src/admin/LibraryPage.tsx` |
| Chọn tất cả bài trong trang này | `apps/web/src/admin/LibraryPage.tsx` |
| Chọn {title} | `apps/web/src/admin/LibraryPage.tsx` |

### Admin: library lesson (`/admin/library/:id`)

| Text (vi) | File |
|---|---|
| Thẻ không hợp lệ: tối đa 10 thẻ, mỗi thẻ tối đa 40 ký tự. | `apps/web/src/admin/LibraryLessonPage.tsx` |
| Chủ đề này không còn. Hãy chọn chủ đề khác. | `apps/web/src/admin/LibraryLessonPage.tsx` |
| Không lưu được. Hãy thử lại. | `apps/web/src/admin/LibraryLessonPage.tsx` |
| Đã lưu chủ đề, trình độ và thẻ. | `apps/web/src/admin/LibraryLessonPage.tsx` |
| Đã yêu cầu ước lượng trình độ. Kết quả có sau lần chạy tiếp theo của worker. | `apps/web/src/admin/LibraryLessonPage.tsx` |
| Bài chưa sẵn sàng nên chưa ước lượng được. | `apps/web/src/admin/LibraryLessonPage.tsx` |
| Không yêu cầu được. Hãy thử lại. | `apps/web/src/admin/LibraryLessonPage.tsx` |
| Ước lượng trình độ | `apps/web/src/admin/LibraryLessonPage.tsx` |
| Chủ đề, trình độ và thẻ | `apps/web/src/admin/LibraryLessonPage.tsx` |
| Đã trả bài về cho người học. | `apps/web/src/admin/LibraryLessonPage.tsx` |
| Đã gỡ bài khỏi thư viện. | `apps/web/src/admin/LibraryLessonPage.tsx` |
| Không trả lại được: tài khoản người học không còn. Chỉ có thể xóa hẳn. | `apps/web/src/admin/LibraryLessonPage.tsx` |
| Không gỡ được bài. Hãy thử lại. | `apps/web/src/admin/LibraryLessonPage.tsx` |
| Gỡ “{libraryTitle(item)}” khỏi thư viện? | `apps/web/src/admin/LibraryLessonPage.tsx` |
| Cách gỡ | `apps/web/src/admin/LibraryLessonPage.tsx` |
| Bài và audio của bài sẽ bị xóa hẳn. Sổ từ vựng và thống kê của người học vẫn được giữ. | `apps/web/src/admin/LibraryLessonPage.tsx` |
| Trả lại cho người học | `apps/web/src/admin/LibraryLessonPage.tsx` |
| Xóa hẳn | `apps/web/src/admin/LibraryLessonPage.tsx` |
| ← Thư viện | `apps/web/src/admin/LibraryLessonPage.tsx` |
| Không tải được bài học. Hãy thử lại. | `apps/web/src/admin/LibraryLessonPage.tsx` |
| Loại | `apps/web/src/admin/LibraryLessonPage.tsx` |
| Độ dài | `apps/web/src/admin/LibraryLessonPage.tsx` |
| Đã gỡ | `apps/web/src/admin/LibraryLessonPage.tsx` |
| Người học đã bắt đầu | `apps/web/src/admin/LibraryLessonPage.tsx` |
| Chuyển từ | `apps/web/src/admin/LibraryLessonPage.tsx` |
| Gỡ khỏi thư viện | `apps/web/src/admin/LibraryLessonPage.tsx` |
| Các câu ({sentences.length}) | `apps/web/src/admin/LibraryLessonPage.tsx` |
| thấp | `apps/web/src/admin/LevelSuggestion.tsx` |
| trung bình | `apps/web/src/admin/LevelSuggestion.tsx` |
| cao | `apps/web/src/admin/LevelSuggestion.tsx` |
| Trình độ gợi ý: {estimate.level} | `apps/web/src/admin/LevelSuggestion.tsx` |
| Chưa có trình độ gợi ý | `apps/web/src/admin/LevelSuggestion.tsx` |
| Độ tin cậy: {CONFIDENCE_LABEL[estimate.confidence]} · AI ước lượng, cần quản trị viên xác nhận. | `apps/web/src/admin/LevelSuggestion.tsx` |
| Lý do | `apps/web/src/admin/LevelSuggestion.tsx` |
| Từ khó: | `apps/web/src/admin/LevelSuggestion.tsx` |
| Dùng trình độ này | `apps/web/src/admin/LevelSuggestion.tsx` |
| Mỗi thẻ tối đa {MAX_TAG_LENGTH} ký tự. | `apps/web/src/admin/MetaFields.tsx` |
| Mỗi bài có tối đa {MAX_TAGS} thẻ. | `apps/web/src/admin/MetaFields.tsx` |
| Chủ đề | `apps/web/src/admin/MetaFields.tsx` |
| Trình độ | `apps/web/src/admin/MetaFields.tsx` |
| Thẻ (tối đa {MAX_TAGS}) | `apps/web/src/admin/MetaFields.tsx` |
| Thêm thẻ | `apps/web/src/admin/MetaFields.tsx` |
| Thẻ đã có | `apps/web/src/admin/MetaFields.tsx` |
| Thẻ của bài | `apps/web/src/admin/MetaFields.tsx` |
| Bỏ thẻ {t} | `apps/web/src/admin/MetaFields.tsx` |

### Admin: categories (`/admin/categories`)

| Text (vi) | File |
|---|---|
| Đã có chủ đề với tên này. | `apps/web/src/admin/CategoriesPage.tsx` |
| Danh sách chủ đề vừa thay đổi. Đã tải lại, hãy thử lại. | `apps/web/src/admin/CategoriesPage.tsx` |
| Đã thêm chủ đề. | `apps/web/src/admin/CategoriesPage.tsx` |
| Đã đổi tên chủ đề. | `apps/web/src/admin/CategoriesPage.tsx` |
| Đã xóa chủ đề. | `apps/web/src/admin/CategoriesPage.tsx` |
| Hãy nhập tên chủ đề. | `apps/web/src/admin/CategoriesPage.tsx` |
| Chủ đề bài học | `apps/web/src/admin/CategoriesPage.tsx` |
| Thêm chủ đề | `apps/web/src/admin/CategoriesPage.tsx` |
| Tên chủ đề mới | `apps/web/src/admin/CategoriesPage.tsx` |
| Không tải được danh sách chủ đề. Hãy thử lại. | `apps/web/src/admin/CategoriesPage.tsx` |
| Chưa có chủ đề nào. | `apps/web/src/admin/CategoriesPage.tsx` |
| Thứ tự | `apps/web/src/admin/CategoriesPage.tsx` |
| Tên | `apps/web/src/admin/CategoriesPage.tsx` |
| Số bài | `apps/web/src/admin/CategoriesPage.tsx` |
| Tên mới của {c.name} | `apps/web/src/admin/CategoriesPage.tsx` |
| Đổi tên {c.name} | `apps/web/src/admin/CategoriesPage.tsx` |
| Đổi tên | `apps/web/src/admin/CategoriesPage.tsx` |
| Lên trên {c.name} | `apps/web/src/admin/CategoriesPage.tsx` |
| Xuống dưới {c.name} | `apps/web/src/admin/CategoriesPage.tsx` |
| Xóa {c.name} | `apps/web/src/admin/CategoriesPage.tsx` |
| Xóa | `apps/web/src/admin/CategoriesPage.tsx` |

### Admin: suggestion list (`/admin/suggestions`)

| Text (vi) | File |
|---|---|
| Đã duyệt | `apps/web/src/admin/SuggestionsPage.tsx` |
| Đã từ chối | `apps/web/src/admin/SuggestionsPage.tsx` |
| Đề xuất của người học | `apps/web/src/admin/SuggestionsPage.tsx` |
| Không tải được danh sách đề xuất. Hãy thử lại. | `apps/web/src/admin/SuggestionsPage.tsx` |
| Không có đề xuất nào. | `apps/web/src/admin/SuggestionsPage.tsx` |
| Tiêu đề | `apps/web/src/admin/SuggestionsPage.tsx` |
| Loại | `apps/web/src/admin/SuggestionsPage.tsx` |
| Độ dài | `apps/web/src/admin/SuggestionsPage.tsx` |
| Người đề xuất | `apps/web/src/admin/SuggestionsPage.tsx` |
| Trình độ gợi ý | `apps/web/src/admin/SuggestionsPage.tsx` |
| Ngày đề xuất | `apps/web/src/admin/SuggestionsPage.tsx` |

### Admin: one suggestion (`/admin/suggestions/:id`)

| Text (vi) | File |
|---|---|
| Đề xuất này vừa được xử lý. Đã tải lại. | `apps/web/src/admin/SuggestionPage.tsx` |
| {ALREADY_IN_LIBRARY} Đề xuất đã được từ chối tự động. | `apps/web/src/admin/SuggestionPage.tsx` |
| Thẻ không hợp lệ: tối đa 10 thẻ, mỗi thẻ tối đa 40 ký tự. | `apps/web/src/admin/SuggestionPage.tsx` |
| Chủ đề này không còn. Hãy chọn chủ đề khác. | `apps/web/src/admin/SuggestionPage.tsx` |
| {res.autoRejected} đề xuất khác của cùng video đã bị từ chối. | `apps/web/src/admin/SuggestionPage.tsx` |
| Đã thêm vào thư viện.{others} | `apps/web/src/admin/SuggestionPage.tsx` |
| Đã từ chối đề xuất. | `apps/web/src/admin/SuggestionPage.tsx` |
| ← Đề xuất | `apps/web/src/admin/SuggestionPage.tsx` |
| Không tìm thấy đề xuất này. | `apps/web/src/admin/SuggestionPage.tsx` |
| Không tải được đề xuất. Hãy thử lại. | `apps/web/src/admin/SuggestionPage.tsx` |
| Mở bài trong thư viện | `apps/web/src/admin/SuggestionPage.tsx` |
| Loại | `apps/web/src/admin/SuggestionPage.tsx` |
| Độ dài | `apps/web/src/admin/SuggestionPage.tsx` |
| Người đề xuất | `apps/web/src/admin/SuggestionPage.tsx` |
| Ngày đề xuất | `apps/web/src/admin/SuggestionPage.tsx` |
| Duyệt vào thư viện | `apps/web/src/admin/SuggestionPage.tsx` |
| Từ chối đề xuất này? Người học sẽ thấy bài không được thêm vào thư viện. | `apps/web/src/admin/SuggestionPage.tsx` |
| Các câu ({sentences.length}) | `apps/web/src/admin/SuggestionPage.tsx` |
