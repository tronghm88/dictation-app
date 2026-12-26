# UI contract: Learner home page

Existing look and tokens of the learner app (FR-004). Vietnamese text.

## Routes and menu

- `/` = home page (before: redirect to `/videos`). Sign-in and sign-up without a requested page go
  to `/`.
- Menu: "Trang chủ" first. "Chuỗi ngày học" / "Chuỗi" becomes "Ngày học"; its route stays
  `/streak`.

## Blocks

| Block | Computer | Phone | Hidden when |
|---|---|---|---|
| Fire, "N ngày đã học", today's message | right column | 1st | never |
| Week strip (T2…CN, study days marked) | right column | not shown | — |
| Today's progress and goal choice | right column | 2nd | never |
| Main task, or welcome/new-learner content above it | left column | 3rd | never |
| Cards | left column | 4th | 0 cards due |
| One more exercise | left column | not shown | none |
| Weekly numbers | below, full width | not shown | both weeks empty |

Each of the three data reads has its own loading and error state with "Thử lại".

## Links

- Suggestion → `/videos/{videoId}?tab=quiz|dictation`, with "back" returning to `/`.
- "Luyện tập" button → the same target as the menu item (library tab when visible).
- Cards → `/flashcards`.

## Text

| Situation | Text |
|---|---|
| Day not counted yet | "Còn {n} phút nữa, hoặc xong một bài." |
| Day counted | "Hôm nay đã được tính" |
| New learner | "Học {minActiveMinutes} phút hoặc xong một bài" |
| New learner, one line each | "Nghe hiểu: nghe cả bài rồi trả lời câu hỏi." · "Nghe chép: nghe từng câu và gõ lại." · "Shadowing: nói theo bài và ghi âm." |
| Back after a break | "Chào mừng bạn quay lại." |
| Lesson being prepared | "Bài học của bạn đang được chuẩn bị." |
| Phone, dictation waiting | "Bài nghe chép “{title}” đang chờ bạn trên máy tính." |
| Main task button | "Tiếp tục" |
| Goal | "Mục tiêu mỗi ngày" with "{m}/{goal} phút" |
| Weekly labels | "Câu đã làm" · "Độ chính xác lần đầu" · "Thẻ đã ôn" · "tuần trước: {value}" |

## Accessibility

The fire is shown as a number with a label, not only as a picture or colour. Progress uses
`<progress>` with a name. Study days in the week strip have a text alternative. A lower weekly
number uses the normal text colour.
