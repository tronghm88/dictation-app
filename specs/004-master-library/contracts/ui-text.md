# Contract: Routes and UI text

The web app UI is Vietnamese (no i18n, as in spec 003). The English text is the meaning from
the spec; the Vietnamese text is a draft the owner reviews before release.

## Learner routes (changed)

| Route | Change |
|---|---|
| `/` (lesson list) | "Library" / "Mine" labels and filter; library filters (category, level, tag); live stage, queue position, "Cancel"; quota line |
| `/videos/new` (add) | Tabs "YouTube link" / "Audio file" (one file); quota and limits shown before adding |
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
| label.mine | Mine | Của tôi |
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
| level.notSet | Level not set | Chưa có trình độ |
| category.none | Uncategorized | Chưa phân loại |
| library.readOnly | Library lessons cannot be corrected. Use "Report wrong answer". | Không sửa được câu trong bài thư viện. Hãy dùng "Báo đáp án sai". |
| admin.categoryInUse | {n} lessons use this category. Move them first. | {n} bài đang dùng mục này. Hãy chuyển chúng trước. |

## Sign-up data note (spec 003, version bump)

Add one sentence (spec 002 FR-028); `SIGNUP_DATA_NOTE_VERSION` becomes `2026-12-2`:
"Audio files you upload are stored with a third-party storage provider and are prepared on the
owner's computer; they are not sent to any AI service." — VI: "File audio bạn tải lên được lưu
ở một nhà cung cấp lưu trữ bên thứ ba và được xử lý trên máy tính của chủ ứng dụng; chúng không
được gửi tới dịch vụ AI nào."
