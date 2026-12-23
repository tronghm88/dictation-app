# Spec Delta: correct-answer-advance

## MODIFIED Requirements

### Requirement: Moving on after a correct answer
When Enter gives a correct answer, the app MUST stay on the sentence and show its result (score,
answer, translation). It MUST NOT open the next sentence by itself. When the learner then
presses Enter or "Tiếp theo", the app MUST open the next sentence and play it by itself after
1 s, as its first (uncounted) play; a play by the learner within that second replaces the
automatic one. The next sentence MUST show "Câu n chính xác · x điểm" until the learner types.
Skip, "Xem cả câu" and a sentence finished earlier stay until the learner moves, with no
automatic play; a failed save keeps the retry button; the last sentence stays.
Replaces: "When Enter gives a correct answer and its result is saved, the app MUST open the next sentence at once and play it by itself after 1 s, as its first (uncounted) play; a play by the learner within that second replaces the automatic one. The next sentence MUST show "Câu n chính xác · x điểm" until the learner types. Skip and "Xem cả câu" MUST stay on the sentence so its answer can be read; a failed save MUST stay with the retry button; the last sentence MUST stay." (specs/001-youtube-dictation-system/spec.md, FR-045a)

#### Scenario: A correct answer stays
- **WHEN** the learner presses Enter on a correct answer and the result is saved
- **THEN** the same sentence shows "Chính xác!", the score, the answer and the translation, and "Tiếp theo ⏎" has the focus

#### Scenario: Second Enter moves on and plays
- **WHEN** the learner presses Enter again
- **THEN** the next sentence opens, shows "Câu 1 chính xác · 100 điểm" and plays after 1 s

#### Scenario: Skipped sentence
- **WHEN** the learner skips a sentence and presses "Tiếp theo"
- **THEN** the next sentence opens and does not play by itself
