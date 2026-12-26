# PRD – YouTube Dictation App

Nov 16, 2026 · @Trong Hoang Minh · Trạng thái: Draft v0.1

## 1. Tổng quan

Ứng dụng biến video YouTube thành bài luyện nghe chép chính tả (dictation) theo từng câu, có mốc thời gian chính xác tới từng từ, kèm từ vựng, thống kê lỗi và đánh giá bằng AI. Giai đoạn đầu chỉ phục vụ một người dùng (chủ dự án), kiến trúc thiết kế sẵn để mở rộng nhiều người dùng sau.

### Vấn đề

- Luyện dictation với video thật mất nhiều thời gian chuẩn bị: tìm transcript, tua đi tua lại thủ công.
- Phụ đề YouTube thường lệch mốc thời gian, phụ đề tự động thiếu dấu câu, không chia theo câu.
- Sau khi luyện không có dữ liệu để biết mình hay sai ở đâu (sót mạo từ, đuôi -ed, nối âm...).

### Mục tiêu

1. Dán link YouTube → có bài dictation chia câu, mốc thời gian chính xác tới từng từ, không cần chuẩn bị thủ công.
2. Học được mọi lúc, mọi nơi trên web và điện thoại.
3. Biến mỗi video thành nguồn từ vựng và collocation để ôn lại bằng flashcard.
4. Ghi nhận dữ liệu luyện tập để AI chỉ ra điểm yếu theo bài và theo kỳ.
5. Duy trì thói quen học hằng ngày (số ngày đã học và fire).

### Ngoài phạm vi (giai đoạn hiện tại)

- Phân phối hoặc chia sẻ transcript giữa nhiều người dùng.
- Thu phí, quảng cáo.
- Ngôn ngữ khác ngoài tiếng Anh.
- Luyện nói, shadowing, chấm phát âm.
- Native mobile app (dùng PWA trước).

## 2. Phạm vi theo giai đoạn

Sản phẩm đi từ dùng cá nhân sang mở rộng có kiểm soát; mỗi bước chuyển giai đoạn có điều kiện rõ ràng. Ngay từ giai đoạn A, mọi bảng dữ liệu đã có `user_id` và token theo thiết bị để không phải refactor khi mở rộng.

| Giai đoạn | Người dùng | Nguồn xử lý video | Điều kiện để sang giai đoạn sau |
| --- | --- | --- | --- |
| A. Cá nhân | Chỉ chủ dự án | Worker trên Mac mini M4 của chủ dự án | Dùng đều hằng ngày, pipeline ổn định |
| B. Closed beta | Một nhóm nhỏ người quen có kỹ thuật, miễn phí | Mỗi người tự chạy worker (repo/tool) trên máy mình, dữ liệu riêng từng người | Có nhu cầu thật, đã có ý kiến pháp lý |
| C. Công khai (chưa cam kết) | Người dùng bên ngoài | Chọn giữa host tập trung hoặc open-source tự host | Quyết định sau giai đoạn B |

Trọng tâm của PRD này là giai đoạn A; các yêu cầu cho B và C ghi ở mục bảo mật và rủi ro.

## 3. Người dùng và user stories

Người dùng chính: người đi làm tự học tiếng Anh, muốn luyện nghe từ nội dung thật, học rải rác trên máy tính và điện thoại.

| ID | Là người học, tôi muốn… | Để… |
| --- | --- | --- |
| US-01 | Thêm link YouTube vào hàng chờ từ web hoặc điện thoại | Không cần ngồi ở máy local mới thêm được bài |
| US-02 | Nghe từng câu, phát lại bao nhiêu lần tùy ý | Tập trung vào đúng đoạn mình chưa nghe ra |
| US-03 | Bôi đen vài từ trong câu dài để chỉ phát lại đoạn đó | Không phải nghe lại cả câu |
| US-04 | Gõ lại nội dung và biết chính xác từ nào đúng, sai, thiếu | Biết mình sai ở đâu, không chỉ đúng/sai |
| US-05 | Sửa đáp án khi AI nghe sai | Không bị kẹt ở câu mà chính đáp án bị sai |
| US-06 | Xem từ vựng và collocation của câu vừa làm, lưu vào sổ tay | Nhặt từ mới ngay trong ngữ cảnh |
| US-07 | Ôn sổ tay bằng flashcard đơn giản | Nhớ lâu từ và collocation đã gặp trong bài |
| US-08 | Nhận đánh giá của AI sau mỗi bài và theo tuần/tháng | Biết điểm yếu lặp lại và cách cải thiện |
| US-09 | Thấy số ngày đã học, fire và lịch học dạng heatmap | Giữ động lực học hằng ngày |

## 4. Tính năng lõi: luyện dictation

Người học nghe từng câu qua YouTube player nhúng, gõ lại, được chấm từng từ, đạt ngưỡng thì sang câu tiếp theo.

### 4.1 Thêm video

- F-01: Dán URL YouTube trên web/PWA; hệ thống tách `youtube_id`, tạo job trạng thái `queued`.
- F-02: Video đã có (cùng người dùng) thì mở bài học ngay, không tạo job mới.
- F-03: Danh sách video hiển thị trạng thái `queued / processing / ready / failed` và lý do lỗi.

### 4.1a Audio file lessons (note, owner to review)

A lesson can also come from an audio file, not only from YouTube. Details are in
`specs/002-audio-file-dictation/spec.md` (changed by `specs/004-master-library/research.md` R14).

- The operator imports a folder of audio files on the worker machine
  (`worker import-audio <folder>`); the files become master library lessons.
- A learner can upload one audio file on the add page (size and length limits from the api).
- The worker prepares the lesson on the owner's machine, as for YouTube. A playback copy is kept
  in a private third-party storage bucket; the browser plays it through short-lived links.
- Audio lessons work the same as YouTube lessons in practice, notebook, flashcards and reports.
  A learner can delete their own lessons.
- The sign-up data note says that uploaded audio is stored with a third-party storage provider
  and is not sent to any AI service (note version `2026-12-2`).

### 4.1b Master library and limits (note, owner to review)

A shared library of lessons for a private group of learners. Details are in
`specs/004-master-library/spec.md`. It is off by default (`LIBRARY_ENABLED=false`); legal
advice is needed before it is opened to everyone.

- The admin adds and removes library lessons (YouTube links, folder import), gives library
  access per learner, sets each lesson's category, CEFR level and tags, and approves or rejects
  learners' suggestions (approval copies the lesson into the library).
- Lesson content is shared; each learner's progress, notebook and statistics stay private.
- The lesson list shows "Library" and "Mine", with filters by category, level and tag.
- Limits (all in env): a daily quota of new lessons per learner (default 1, the admin can change
  it per learner), a worker cap of 50 jobs per day, YouTube up to 30 minutes, learner audio up to
  50 MB and 30 minutes, library lessons up to 90 minutes. A day starts at midnight Vietnam time.
- Learners see their lesson's stage and queue position, and can cancel while it is waiting.
- The worker estimates a CEFR level with the local model (code measures speed and sentence
  length, the AI judges word difficulty). The admin confirms the level of library lessons.

### 4.2 Player và phát lại

- F-04: Phát video bằng YouTube IFrame Player API (không phát từ file tải về).
- F-05: Phát câu hiện tại từ `start` đến `end`, tự dừng ở cuối câu; kiểm tra thời gian bằng `requestAnimationFrame` + `getCurrentTime()`.
- F-06: Chế độ lặp tự động (auto-repeat) câu hiện tại.
- F-07: Đánh dấu đoạn nhỏ: chọn một dải từ trên thanh mốc của câu, phát từ `start` từ đầu đến `end` từ cuối. Trong lúc làm bài, thanh mốc chỉ hiện ô trống theo số từ, không hiện chữ, để không lộ đáp án.
- F-08: Tốc độ phát 0.5–1x theo `getAvailablePlaybackRates()`.
- F-09: Phím tắt trên web (phát lại câu, phát lại đoạn đánh dấu, câu trước/sau, nộp); nút lớn dễ bấm trên điện thoại.
- F-10: Đệm 150–250 ms hai đầu mỗi câu để bù độ trễ player (±100–250 ms); với đoạn nhỏ, đệm theo khoảng lặng giữa hai từ.

### 4.3 Nhập và chấm bài

- F-11: Chuẩn hóa trước khi so: hoa/thường, dấu câu, dạng viết tắt (I'm = I am), số (20 = twenty), chính tả Anh–Mỹ.
- F-12: So từng từ (diff LCS/Levenshtein), tô màu từ đúng, sai, thiếu, thừa.
- F-13: Qua câu khi đúng 100% sau chuẩn hóa (F-11). Câu bị kẹt do đáp án sai thì dùng F-15 hoặc F-16.
- F-14: Gợi ý mở dần theo số lần nghe lại, chi tiết ở mục 4.4; mỗi lần dùng gợi ý được ghi lại.
- F-15: Nút bỏ qua câu và nút báo đáp án sai.
- F-16: Sửa đáp án: lưu vào `edited_text`; hệ thống chấm theo `edited_text` nếu có.
- F-17: Từ có độ tin cậy ASR thấp được đánh dấu mờ sau khi hoàn thành câu.
- F-18: Lưu vị trí đang học, mở lại bài tiếp tục đúng câu, đồng bộ giữa web và điện thoại.

### 4.4 Thang gợi ý khi nghe chép

Gợi ý của mỗi câu mở dần theo **số lần nghe lại**, không theo số lần kiểm tra. Ô nhập luôn là gõ tự do, không có placeholder; mọi gợi ý nằm trong khung riêng dưới ô nhập. Prototype đã duyệt: [Dictation Prototype v6.2](https://claude.ai/artifact/Lbr9hmLgP2NRgTMJFHfM3x).

| Bậc | Gợi ý được mở | Mở khi nghe lại đủ (tạm, để test) | Màu số "nghe lại" |
| --- | --- | --- | --- |
| 0. Gõ tự do | Chỉ có hint tên riêng | Ngay từ đầu | Xanh lá |
| 1. Khung từ | Placeholder `____` theo độ dài từng từ; từ gõ đúng và đúng thứ tự được điền vào vị trí; bấm placeholder để hiện từ | 5 lần | Vàng nhạt |
| 2. Từ bất kỳ vị trí | Từ gõ đúng ở bất kỳ vị trí nào cũng hiện ở chỗ của nó trong câu | 8 lần | Vàng |
| 3. Chữ cái đầu | Placeholder hiện chữ cái đầu (`d__________`) | 11 lần | Vàng đậm |
| 4. Xem đáp án | Mở nút "Xem cả câu" (bỏ qua luôn có sẵn) | 14 lần | Đỏ |

Số lần nghe của từng bậc (5 / 3 / 3 / 3) nằm trong một cấu hình duy nhất, sau này cho tùy chỉnh theo bậc hoặc trình độ. Người học không thấy các mốc này.

**Quy tắc**

- H-01 Đếm nghe lại: lần nghe đầu của mỗi câu không tính; mỗi lần phát lại (cả câu hoặc 0.75x) tính 1 lần. Nghe lại đủ mốc thì bậc kế tiếp tự mở.
- H-02 Bộ đếm: ở góc phải dòng Hint, dạng "nghe lại **N** lần / kiểm tra **Y** lần", hai số in đậm; số nghe lại đổi màu theo bậc đúng lúc bậc đó mở. Không hiển thị thanh tiến độ, phần trăm, tên bậc hay số lần còn lại; khi mở bậc mới chỉ báo "Đã mở thêm gợi ý".
- H-03 Kiểm tra thủ công bằng Enter (Shift+Enter xuống dòng). Đúng 100% sau chuẩn hóa (F-11) thì hoàn thành câu và hiện bản dịch; Enter lần nữa sang câu tiếp. Ở bậc 0 chỉ báo đúng hoặc sai, không có chi tiết.
- H-04 Khung gợi ý cập nhật khi nhấn Enter hoặc ngay khi mở bậc mới (tính từ nội dung đang gõ). Sửa câu sau khi kiểm tra thì khung mờ đi và báo "Enter để kiểm tra lại".
- H-05 Khớp có thứ tự (bậc ≥ 1): căn chỉnh theo từ, ưu tiên giữ nhiều từ đúng thứ tự nhất, nên vài từ rời rạc gõ đúng thứ tự vẫn được điền. Chỉ xét tới vị trí từ cuối cùng người dùng đã gõ; các ô sau đó là "chưa có", không tính là sai. Không tô đỏ ô bị bỏ sót.
- H-06 Từ gần đúng (sai 1–2 ký tự tùy độ dài từ) hiện màu vàng: đánh dấu ký tự sai, `‸` ở chỗ thiếu ký tự, không lộ ký tự đúng.
- H-07 Từ bất kỳ vị trí (bậc ≥ 2): từ gõ đúng nhưng không khớp thứ tự vẫn hiện ở vị trí của nó, có gạch chấm để phân biệt. Từ lặp ("a", "the"…) chỉ hiện đúng số lần người dùng đã gõ: từ khớp được theo thứ tự đặt theo thứ tự, phần còn lại ưu tiên vị trí xuất hiện sớm nhất.
- H-08 Hiện từ lẻ (bậc ≥ 1): rê chuột vào placeholder thì hiện icon con mắt rộng đúng 1 ký tự, nằm phía trên gạch ngang, không che placeholder; bấm vào placeholder thì từ hiện màu xanh dương. Không có tooltip hay nút "Hiện từ" riêng; trên điện thoại chạm để hiện. Từ đã hiện vẫn phải gõ để qua câu.
- H-09 Hint tên riêng hiện dạng chip ngay từ bậc 0. Vì phụ thuộc chất lượng transcript (vd. "Iemon" bị nhận thành "lemon"), cần cách báo hint sai (F-15).
- H-10 Phụ đề tắt mặc định trong lúc làm câu, chỉ hiện sau khi xong câu; cần che dải dưới player YouTube hoặc có nút ẩn video vì app không chặn được CC của YouTube.
- H-11 Điểm câu (tạm): 100 − 3 × số lần nghe lại − 10 × số từ phải hiện, tối thiểu 10; xem cả câu hoặc bỏ qua được 0 điểm.

Lựa chọn đã loại qua prototype: placeholder trong ô nhập và phản hồi theo ký tự khi đang gõ (dễ dò chữ thay vì nghe), gợi ý theo số lần kiểm tra, bậc nghe từng từ chậm, thanh tiến độ theo %, tự kiểm tra sau mỗi phím.

### Tiêu chí chấp nhận

- [ ] Thêm một video tiếng Anh 10 phút → bài học `ready` sau lượt chạy kế tiếp của worker.
- [ ] Phát câu không nghe lẫn chữ của câu kế bên ở trên 90% số câu (kiểm tra thủ công trên 3 video).
- [ ] Đoạn đánh dấu 2–3 từ phát đúng các từ đó.
- [ ] Nhập "I'm twenty" được chấm đúng với đáp án "I am 20".
- [ ] Bài đang làm dở trên web mở tiếp đúng câu trên điện thoại.
- [ ] Ở bậc 1, gõ "professor whit" rồi Enter: chỉ "Professor" được điền, các ô sau là "chưa có" và không báo sai.
- [ ] Ở bậc 2, câu có 3 chữ "the": gõ "story ship person the" thì hiện đủ 4 từ đúng vị trí; gõ thêm một "the" thì hiện đúng 2 chữ "the", chữ thứ ba vẫn là placeholder.
- [ ] Rê chuột vào placeholder 2 ký tự: giữ nguyên 2 gạch, icon con mắt hiện phía trên; bấm vào thì từ hiện màu xanh dương.
- [ ] Số "nghe lại" đổi màu đúng lúc mở từng bậc (mốc test 5 / 8 / 11 / 14) và giao diện không hiện mốc hay tên bậc.

## 5. Tính năng bổ trợ

Nguyên tắc chung: phần tính được bằng code thì code tính; AI chỉ làm phần cần hiểu ngữ nghĩa và không bao giờ tự tạo số liệu.

### 5.1 Từ vựng và collocation theo câu

- F-20: Worker trích xuất cho mỗi câu: từ vựng, collocation, phrasal verb, idiom; kèm nghĩa theo ngữ cảnh (Anh, Việt), từ loại, CEFR ước lượng, `wordRange` (chỉ số từ trong câu).
- F-21: Quy trình lai: code lọc trước (lemma hóa, bỏ stopword, lọc theo tần suất từ so với trình độ cài đặt) → LLM local xử lý → code kiểm tra lại.
- F-22: Chốt chặn chống bịa: mỗi mục phải khớp với từ có trong câu gốc theo `wordRange`; không khớp thì loại.
- F-23: Chỉ hiển thị từ vựng sau khi hoàn thành (hoặc bỏ qua) câu.

### 5.2 Sổ tay và flashcard

Flashcard giữ ở mức đơn giản: một loại thẻ, chỉ văn bản, không phát audio và không lưu thêm tài nguyên.

- F-24: Bấm `+` để lưu mục vào sổ tay; mục giữ liên kết tới câu gốc.
- F-25: Thêm mục thủ công (bôi đen cụm từ bất kỳ trong câu).
- F-26: Ôn theo hộp Leitner (5 hộp, ôn lại sau 1, 2, 4, 8, 16 ngày; chỉnh được). Mỗi lần ôn có 2 nút: Nhớ thì thẻ lên một hộp (hộp 5 giữ nguyên), Quên thì về hộp 1. Thẻ mới bắt đầu ở hộp 1.
- F-27: Một loại thẻ duy nhất: mặt trước là từ hoặc collocation, mặt sau là nghĩa (Anh, Việt) và câu gốc dạng văn bản.
- F-28: Đã bỏ (thẻ nghe điền).

### 5.3 Thống kê luyện tập

- F-30: Ghi log từ bản MVP cho mỗi câu: số lần phát lại cả câu, số lần phát đoạn nhỏ (kèm dải từ), số lần nộp, gợi ý đã dùng, thời gian, độ chính xác lần nộp đầu.
- F-31: Phân loại lỗi bằng code:

| `error_type` | Cách nhận biết | Ví dụ |
| --- | --- | --- |
| `spelling` | Khoảng cách chỉnh sửa ≤ 2, cùng âm | recieve / receive |
| `missing_function_word` | Thiếu a, the, of, to… | go store |
| `inflection` | Cùng lemma, sai đuôi | want / wanted |
| `word_boundary` | Gộp hoặc tách từ sai | alot / a lot |
| `sound_alike` | Âm gần nhau (metaphone/CMUdict) | their / there |
| `missing` / `wrong_word` | Các trường hợp còn lại |  |

- F-32: Tính tốc độ nói mỗi câu (từ/giây từ mốc thời gian) để đối chiếu lỗi với tốc độ nói.
- F-33: Màn hình thống kê: tỉ lệ từng loại lỗi, câu khó nhất, xu hướng theo tuần.

### 5.4 AI đánh giá

- F-34: Báo cáo ngắn sau mỗi bài; báo cáo theo tuần và tháng.
- F-35: Đầu vào là số liệu đã tổng hợp bằng code (không gửi log thô); AI chỉ diễn giải và đưa khuyến nghị, không tính số.
- F-36: Nội dung: điểm mạnh, lỗi lặp lại, so với kỳ trước, gợi ý loại video và danh sách câu nên luyện lại.
- F-37: Hệ thống online tạo job `evaluation`; worker trên Mac mini lấy về xử lý bằng LLM local (hỏi job mỗi 5–10 phút).

### 5.5 Ngày học và fire

Sửa ngày 2026-12-26 theo `specs/010-learner-home-page/spec.md` (thay quy tắc streak cũ).


- F-38: Một ngày được tính là có học khi học tích cực ≥ 10 phút hoặc hoàn thành ≥ 1 bài dictation. Thời gian học tích cực gồm mọi dạng bài và ôn flashcard; khoảng không tương tác quá 2 phút không được tính (mặc định, chỉnh được). Một bài hoàn thành khi mọi câu của video ở trạng thái hoàn thành hoặc bỏ qua; tính cho ngày của câu cuối cùng. Các ngày cũ được tính lại theo quy tắc này.
- F-39: Ngày tính theo múi giờ của người học (mặc định Asia/Ho\_Chi\_Minh), tính phía server. Hiện app chưa có chỗ để người học đổi múi giờ.
- F-40: Hiển thị tổng số ngày đã học (không bao giờ giảm), fire 0–100 và heatmap theo ngày. Không còn streak hiện tại và streak dài nhất. Fire: mỗi ngày học lấp 10% phần còn trống; nghỉ n ngày thì mất (n ÷ 7)² độ mạnh của ngày học cuối (tính từ số nguyên đang hiển thị); nghỉ đủ 7 ngày thì tắt. Hôm nay chưa hết thì chưa tính là ngày nghỉ. Người học chọn mục tiêu 15, 30 hoặc 45 phút mỗi ngày (mặc định 30); mục tiêu chỉ là thanh tiến độ.
- F-41: Bỏ streak freeze; fire giảm dần thay cho việc mất streak.

### 5.6 Trang chủ người học (chờ owner review)

Sau khi đăng nhập, app mở trang chủ: tiếp tục bài đang dở, thẻ đến hạn, thêm một bài (chỉ trên máy tính), số ngày học và fire, mục tiêu ngày, số liệu tuần này (chỉ trên máy tính). Khi không còn bài dở, một nút mở trang "Luyện tập"; trang chủ không gợi ý bài mới. Lượt vào trang chỉ được lưu dạng tổng theo ngày, không gắn tài khoản. Chi tiết: `specs/010-learner-home-page/spec.md` và `docs/requirements/learner-home-page.md`.

## 6. Kiến trúc hệ thống

Hệ thống chia hai luồng: worker trên Mac mini M4 ở nhà chuẩn bị dữ liệu (IP dân dụng, ít bị YouTube chặn); hệ thống online phục vụ việc học trên web và điện thoại.

&#91;embedded content: kiến trúc · worker local + hệ thống online\]

Worker chỉ mở kết nối ra ngoài tới API; database không nhận kết nối nào từ Internet.

### Quyết định kiến trúc

- AD-01: Worker **kéo job** từ API (pull), không ghi thẳng vào database. Không cần mở port hay tunnel về nhà.
- AD-02: Danh sách link nằm ở hệ thống online, thêm được từ điện thoại.
- AD-03: Hàng đợi = bảng `jobs` trong Postgres (trạng thái + `locked_at`). Chưa dùng RabbitMQ hay Redis.
- AD-04: Backend là một monolith NestJS; worker viết bằng Python vì hệ sinh thái ASR.
- AD-05: Frontend là PWA (một codebase cho web và điện thoại); native app chỉ cân nhắc khi PWA không đáp ứng.
- AD-06: Phát video bằng YouTube IFrame Player; file audio chỉ tồn tại tạm trên máy nhà và bị xoá sau khi xử lý.
- AD-07: Mọi bảng có `user_id`; mỗi worker có token riêng, thu hồi được (sẵn sàng cho giai đoạn B).

## 7. Pipeline xử lý của worker

Mỗi video đi qua 7 bước tuần tự trên Mac mini M4; audio tồn tại tạm thời và bị xoá ở bước cuối, kể cả khi lỗi.

1. **Lấy job:** `POST /ingest/jobs/next` → `{jobId, youtubeId}` hoặc 204 khi hàng chờ trống. Job chuyển sang `processing`, ghi `locked_at`.
2. **Tải audio:** `yt-dlp -f bestaudio -x --audio-format wav` + ffmpeg chuyển mono 16 kHz. Cần Deno làm JS runtime; cập nhật yt-dlp hằng tuần.
3. **Chép lời:** `mlx-whisper` với `whisper-large-v3-turbo`, `language=en`, chạy trên GPU M4.
4. **Căn thời gian từng từ:** `whisperx.align()` (wav2vec2, CPU). Từ không căn được (thường là con số) được nội suy mốc từ từ bên cạnh.
5. **Tách câu theo quy tắc:** tách ở dấu câu; tách thêm ở khoảng ngắt > 0.6 s; tối đa \~15 từ hoặc 8 s mỗi câu (cắt ở dấu phẩy hoặc từ nối); đệm 150–250 ms hai đầu. Mọi tham số nằm trong config.
6. **Trích từ vựng:** lọc bằng code (spaCy, danh sách tần suất) → LLM local qua `mlx-lm` (model 7–8B, 4-bit; chọn sau khi thử 2–3 model) → kiểm tra `wordRange` và JSON schema.
7. **Đẩy kết quả và dọn dẹp:** `POST /ingest/jobs/:id/result` gồm `words` thô, `segments`, `vocab_items`, `pipeline_version`; sau đó xoá audio. Lỗi → `POST /ingest/jobs/:id/fail` kèm thông báo.

### Lịch chạy và chịu lỗi

- LaunchAgent với `RunAtLoad` và `StartInterval = 3600`. Mỗi lần chạy kiểm tra "hôm nay đã đủ N video chưa", đủ thì thoát. Mặc định N = 1, chỉnh được; thêm độ trễ ngẫu nhiên.
- Job `evaluation` không chạm YouTube nên không tính vào giới hạn N; kiểm tra mỗi 5–10 phút.
- Job kẹt ở `processing` quá 2 giờ tự quay về `queued`; tối đa 3 lần thử rồi chuyển `failed`.
- Ghi kết quả kiểu upsert theo `(user_id, youtube_id)`: chạy lại không sinh dữ liệu trùng.
- Lưu `words` thô và `pipeline_version` để tách câu lại khi cải thiện thuật toán mà không phải tải lại audio.
- Mac mini bật "Prevent automatic sleeping"; launchd chạy bù khi máy thức dậy.
- Python 3.11 trong venv riêng (`uv`); cài công cụ qua Homebrew: `yt-dlp`, `ffmpeg`, `deno`.

## 8. Data model và API chính

Postgres là nơi lưu duy nhất; mọi bảng nghiệp vụ có `user_id`. Mốc thời gian tính bằng giây (số thực).

### 8.1 Bảng dữ liệu

| Bảng | Cột chính | Ghi chú |
| --- | --- | --- |
| `users` | id, email, password\_hash, timezone, settings JSONB | settings: ngưỡng chấm, ngưỡng streak, trình độ |
| `devices` | id, user\_id, name, token\_hash, last\_seen\_at, revoked\_at | Token riêng mỗi worker |
| `videos` | id, user\_id, youtube\_id, title, duration\_s, pipeline\_version | Duy nhất theo (user\_id, youtube\_id) |
| `jobs` | id, user\_id, type (transcribe, evaluation), ref\_id, status, attempts, error, locked\_at, device\_id | Hàng đợi |
| `words` | video\_id, data JSONB | Danh sách từ thô {w, start, end, score} |
| `segments` | id, video\_id, idx, start, end, text, edited\_text, word\_from, word\_to, speech\_rate | word\_from/to trỏ vào `words` |
| `vocab_items` | id, segment\_id, type, text, lemma, word\_range, pos, meaning\_en, meaning\_vi, cefr | Kết quả AI đã kiểm tra |
| `notebook_entries` | id, user\_id, vocab\_item\_id NULL, segment\_id, text, note, created\_at | Mục tự thêm có vocab\_item\_id rỗng |
| `cards` | id, entry\_id, box (1–5), due\_at | Lịch ôn Leitner |
| `reviews` | id, card\_id, remembered BOOLEAN, reviewed\_at | Lịch sử ôn |
| `practice_sessions` | id, user\_id, video\_id, started\_at, ended\_at |  |
| `segment_attempts` | id, session\_id, segment\_id, replays\_full, replays\_partial, partial\_ranges JSONB, submits, hints\_used, time\_spent\_ms, first\_submit\_accuracy, completed, skipped |  |
| `word_errors` | id, attempt\_id, word\_index, expected, typed, error\_type | Phân loại bằng code |
| `daily_activity` | user\_id, date, active\_minutes, lessons\_completed, sentences\_done, cards\_reviewed, qualified | Ngày theo múi giờ của user; ngày được tính khi active\_minutes ≥ 10 hoặc lessons\_completed ≥ 1, áp dụng cả cho ngày cũ |
| `reports` | id, user\_id, scope (lesson, week, month), ref\_id, input JSONB, content, created\_at | Lưu cả đầu vào để đối chứng |

### 8.2 API

| Nhóm | Endpoint | Ai gọi |
| --- | --- | --- |
| Auth | `POST /auth/login`, `POST /auth/device/start`, `POST /auth/device/confirm` | Người dùng, worker (device flow) |
| Video | `POST /videos` (URL), `GET /videos`, `GET /videos/:id/lesson` | Web/PWA |
| Học | `POST /sessions`, `POST /attempts`, `PATCH /segments/:id` (edited\_text) | Web/PWA |
| Sổ tay | `POST /notebook`, `GET /cards/due`, `POST /reviews` | Web/PWA |
| Thống kê | `GET /stats`, `GET /streak`, `GET /reports` | Web/PWA |
| Ingest | `POST /ingest/jobs/next`, `POST /ingest/jobs/:id/result`, `POST /ingest/jobs/:id/fail` | Chỉ worker, token thiết bị |

## 9. Yêu cầu phi chức năng

| ID | Nhóm | Yêu cầu |
| --- | --- | --- |
| NFR-01 | Bảo mật | Đăng nhập bắt buộc (JWT); token thiết bị chỉ có quyền `/ingest/*`, lưu dạng hash, thu hồi được. |
| NFR-02 | Bảo mật | API ingest kiểm tra JSON schema, giới hạn kích thước payload và tần suất; coi dữ liệu từ worker là không đáng tin. |
| NFR-03 | Bảo mật | Database chỉ nhận kết nối từ backend; không có secret trong repository (dùng biến môi trường). VPS chỉ mở cổng 80, 443 và SSH bằng key; HTTPS qua reverse proxy. |
| NFR-04 | Quyền riêng tư | Transcript và dữ liệu học chỉ chủ tài khoản xem được; không chia sẻ hoặc cache chung giữa người dùng. |
| NFR-05 | Quyền riêng tư | Audio không bao giờ rời máy nhà và bị xoá sau xử lý; LLM chạy local, không gửi dữ liệu ra dịch vụ AI bên ngoài. |
| NFR-06 | Quyền riêng tư (giai đoạn B) | Chính sách quyền riêng tư, chức năng xuất và xoá toàn bộ dữ liệu của một người dùng. |
| NFR-07 | Hiệu năng | Mở bài học (video 10 phút) dưới 1 s trên mạng 4G; chấm bài chạy phía client, phản hồi tức thì. |
| NFR-08 | Hiệu năng | Thời gian xử lý một video trên M4 cần đo thực tế trong giai đoạn MVP; chưa đặt ngưỡng. |
| NFR-09 | Khả dụng | Việc học không phụ thuộc worker: Mac mini tắt thì chỉ video mới bị chậm. |
| NFR-10 | Vận hành | Worker ghi log ra file theo ngày; màn hình danh sách video hiển thị lỗi gần nhất của job. |
| NFR-11 | Vận hành | Sao lưu database hằng ngày (pg\_dump), giữ bản sao bên ngoài VPS. |
| NFR-12 | Khả năng dùng | PWA cài được lên màn hình chính; trên điện thoại player ở trên, ô nhập ở dưới, không bị bàn phím ảo che. |

## 10. Pháp lý và rủi ro

Điều khoản YouTube chỉ cho phép xem và nghe nội dung cho mục đích cá nhân, phi thương mại, và cấm tải xuống hoặc truy cập tự động khi không được cho phép ([YouTube Terms of Service](https://www.youtube.com/static?gl=EN&template=terms)). API chính thức `captions.download` chỉ dùng được với video mà người dùng có quyền sửa ([YouTube Data API](https://developers.google.com/youtube/data/reference/rest/v3/captions/download)). Giai đoạn A là dùng cá nhân; chủ dự án tự chấp nhận phần rủi ro còn lại. Trước giai đoạn B cần ý kiến pháp lý chuyên môn.

| ID | Rủi ro | Mức | Giảm thiểu |
| --- | --- | --- | --- |
| R-01 | Tải audio vi phạm điều khoản YouTube | Thấp (A), cao hơn (B, C) | Dùng cá nhân, xoá audio sau xử lý, không phân phối nội dung |
| R-02 | Lưu và phục vụ transcript (nội dung phái sinh) cho nhiều người | Cao nếu chia sẻ | Dữ liệu riêng từng người, không cache chung, không thu phí trước khi có ý kiến pháp lý |
| R-03 | Phát hành tool bọc yt-dlp (giai đoạn B) | Trung bình | Closed beta, không quảng bá; cân nhắc phương án open-source tự host |
| R-04 | YouTube đổi cơ chế, yt-dlp hỏng | Cao (định kỳ) | Cập nhật yt-dlp hằng tuần; job retry; việc học bài đã có không bị ảnh hưởng |
| R-05 | IP nhà bị YouTube đánh dấu | Thấp | Giới hạn N video/ngày, độ trễ ngẫu nhiên, không chạy song song |
| R-06 | ASR nghe sai, người học bị kẹt | Trung bình | Ngưỡng chấm chỉnh được, bỏ qua câu, sửa đáp án, đánh dấu từ độ tin cậy thấp |
| R-07 | LLM bịa từ vựng hoặc số liệu | Trung bình | Kiểm tra `wordRange`; mọi số liệu do code tính; lưu đầu vào báo cáo để đối chứng |
| R-08 | Mốc thời gian IFrame lệch ±100–250 ms | Trung bình | Đệm theo khoảng lặng, kiểm tra bằng `requestAnimationFrame` |
| R-09 | Quảng cáo chèn vào player, video bị tắt nhúng | Thấp | YouTube Premium (nếu có); báo lỗi khi video không nhúng được |
| R-10 | Máy nhà tắt hoặc ngủ | Thấp | launchd chạy bù; việc học vẫn chạy trên hệ thống online |

Tài liệu này không phải tư vấn pháp lý.

## 11. Lộ trình và tiêu chí hoàn thành

MVP làm lõi dictation và ghi log ngay từ đầu để dữ liệu tích lũy cho phần AI đánh giá về sau.

&#91;embedded content: lộ trình · 4 giai đoạn, chưa đặt ngày\]

Mỗi giai đoạn chỉ bắt đầu khi giai đoạn trước đạt tiêu chí dưới đường kẻ; mốc ngày sẽ đặt sau khi đo được tốc độ làm MVP.

## 12. Giả định và câu hỏi mở

### Giả định

- Video đầu vào là tiếng Anh, chủ yếu lời nói (không phải nhạc).
- Mac mini M4 có 16 GB RAM trở lên và bật gần như 24/7.
- Backend, frontend và Postgres chạy chung trên một VPS bằng Docker Compose; Postgres chỉ lắng nghe trong mạng nội bộ của Compose.
- Chấm bài chạy phía client; server chỉ lưu kết quả.

### Quyết định đã chốt

| Chủ đề | Quyết định |
| --- | --- |
| LLM | Chỉ chạy local trên Mac mini (trích từ vựng và đánh giá); không dùng API AI cloud |
| Sổ tay, flashcard | Xây trong app này |
| Ngày học | Học tích cực ≥ 10 phút hoặc hoàn thành ≥ 1 bài dictation mỗi ngày (sửa 2026-12-26) |
| Ngưỡng qua câu | 100% sau chuẩn hóa |
| Hosting | Một VPS chạy backend, frontend và Postgres |
| Giai đoạn C | Quyết định sau giai đoạn B |
| Thang gợi ý nghe chép | Mở theo số lần nghe lại, 4 bậc gợi ý + xem đáp án; kiểm tra bằng Enter; chỉ hiển thị số lần nghe lại và kiểm tra (mục 4.4) |

### Câu hỏi mở

Hiện không còn câu hỏi mở. Model LLM local cụ thể sẽ chọn khi làm giai đoạn 2, sau khi thử 2–3 model trên vài video mẫu.
