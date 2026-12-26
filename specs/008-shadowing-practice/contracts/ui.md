# Contract: user interface

## Names

- Menu item and page heading: "Luyện tập" (was "Luyện nghe"), also the label of the
  "Thư viện" / "File của tôi" navigation. The dictation phone message does not change.
- Lesson tabs, numbered in the order shown: "Nghe hiểu", "Nghe chép", "Shadowing". With the quiz
  on: "3 · Shadowing". With the quiz off: "1 · Nghe chép", "2 · Shadowing".
- Address: `?tab=shadowing`.

## Shadowing tab

| Element | Before recording | Recording / paused | Saved recording |
|---|---|---|---|
| Player (no overlay on YouTube) | shown | shown | shown |
| Start position (slider, default 0:00) | enabled | disabled | enabled |
| Speed 0.5 / 0.75 / 1 | enabled | enabled only when paused | enabled |
| Buttons | "Ghi" | "Tạm dừng" / "Tiếp tục", "Dừng" | audio player, "Ghi lại", "Xóa" |
| Recorded time and limit | — | shown | length and part (from–to) |
| "Hiện transcript" (off by default) | enabled | enabled | enabled |
| "Nên đeo tai nghe để kết quả chính xác hơn" | shown | shown | shown |

Messages (Vietnamese, final wording in tasks): microphone refused or missing; browser cannot
record; storage full; limit reached; confirm "Ghi lại"; confirm "Xóa".

## Phone

"Hãy dùng máy tính để luyện shadowing", no player, no microphone request, not saved as last tab.

## Accessibility

Buttons work with the keyboard. The recording state is shown with text and an icon, not colour
alone, and announced to screen readers.
