# Feature requirement: Lesson review

- **Status**: Approved by the owner on 2026-12-26, including the rules marked [Proposed], without the
  task "type the 3 hardest sentences again"
- **Kind**: product requirement (what and why). Technical notes are only in section 9, because the
  owner asked for them.
- **Name in the app**: "Tổng kết" [Proposed]

Rules are marked **[Decided]** (the owner chose it) or **[Proposed]** (a suggestion the owner can
change). The PRD describes only a short report after each lesson (F-34, F-36); this document replaces
that report with a review step.

## 1. Problem and goal

After a lesson, results are spread out: the quiz result in the quiz, dictation in statistics and
reports, writing in its own page, words inside each sentence. Learners do not see how they did, whether
they are getting better, or what to do next.

**Goals**

1. Show the learner how they did in the whole lesson and how they are developing over time. [Decided]
2. Help them keep the lesson's words and collocations. [Decided]
3. Give them one or two small things to do next. [Decided]

It is **not** a new exercise that repeats old mistakes. [Decided]

## 2. The review step

- **LR1** The review is the last step of a lesson, after listening, dictation, shadowing and writing.
  [Decided]
- **LR2** It opens when the dictation is finished for the first time. The other exercises are not
  needed; one that is not done is shown as "chưa làm", without a warning. [Proposed]

  Reason: writing is optional, shadowing and dictation need a computer, and some lessons have no quiz.
  If all four were needed, many learners would never see the review.
- **LR3** Before that, the step is visible and says what is needed to open it. [Proposed]
- **LR4** The review is always up to date: when an exercise is done later, its result appears.
  [Proposed]
- **LR5** The review can be read on a phone and a computer. [Proposed]
- **LR6** It replaces today's lesson report, so there are not two reviews of one lesson. Old lesson
  reports can still be read. Weekly and monthly reports do not change. [Proposed]

```
TỔNG KẾT: A library of things (B1)

Kết quả     Nghe 80 · Nghe chép 72 · Shadowing 6 phút · Viết 65 Khá
Tiến bộ     Nghe chép 72, trung bình 5 bài trước 66
Lỗi chính   Thiếu a/the/to: 9 · Sai đuôi -s, -ed: 5
Nhận xét    Điểm mạnh, lỗi hay lặp lại
Từ của bài  ☐ borrow   ☐ throw away   ☐ sewing machine      [Lưu từ đã chọn]
Việc cần làm (0/2)
```

## 3. Results

- **LR7** Each exercise shows its own result: [Proposed]

  | Exercise | Shown |
  |---|---|
  | Listening quiz | First-listen score and final score of the latest try |
  | Dictation | Average sentence score, and share correct at the first check |
  | Shadowing | Minutes practised. There is no score, because the app cannot score speech yet |
  | Writing | Latest score of each kind, in the form of the writing exercise |

- **LR8** There is no single score for the whole lesson. Shadowing has no score and essays use another
  scale, so one number would mislead. [Proposed]

## 4. Progress and mistakes

- **LR9** The dictation result is compared with the average of the last 5 finished lessons before this
  one. With fewer than 2 earlier lessons, there is no comparison. [Proposed]
- **LR10** The two most frequent kinds of mistake are shown with their number and, compared with the
  same earlier lessons, whether they happen less or more often for the same amount of words. [Proposed]
- **LR11** When the lesson level is higher than that of the earlier lessons, the page says so, because a
  lower result is then normal. A lower number has no red colour or warning words. [Proposed]
- **LR12** The comments of today's lesson report stay: strengths, repeated mistakes, and the existing
  AI comments on word pairs. No new AI is used. Numbers always come from the app, not from AI.
  [Proposed]
- **LR13** Writing results are shown only to the learner in this review. They are not sent to the AI of
  the reports and are not in the statistics, as decided for the writing exercise. [Proposed]

## 5. Words and collocations

- **LR14** All words, collocations, phrasal verbs and idioms of the lesson are in one list, with their
  meaning and the sentence they come from. The same item appears once. [Decided: review the lesson's
  words; the details are Proposed]
- **LR15** Collocations, phrasal verbs and idioms come first, then words at or above the lesson level.
  The first 10 are shown, the rest with "Xem tất cả". [Proposed]
- **LR16** The learner chooses several items and saves them in one action to the notebook. They become
  flashcards as today. Items already saved are marked. Nothing is chosen in advance, so the learner does
  not collect cards they do not want. [Decided: saving; the rest is Proposed]

## 6. Assignment

- **LR17** The app gives at most 2 tasks, at most one from each group: new words, exercise not done. A
  group with nothing suitable is left out. The owner first chose a third group, "weak point", and then
  removed its only task (typing the 3 hardest sentences again). [Decided]

  | Group | Task | Given when | Done when |
  |---|---|---|---|
  | New words | A. Write or rewrite the lesson's text with at least 2 of its phrases | Writing is available, and the lesson has at least 2 phrases | A text sent for review contains 2 of the phrases |
  | New words | B. Review the words saved from this lesson | A is not possible, and words were saved | Each of these cards was answered "Nhớ" once |
  | Not done | C. Do the listening quiz, else shadowing | That exercise is not done | The quiz was sent, or shadowing was practised for 1 minute |

  The table is [Proposed].
- **LR18** Tasks are chosen by fixed rules from the learner's own results, not by AI, and each says why
  it was given, for example "Bạn chưa làm quiz nghe của bài này". [Proposed]
- **LR19** The app notices by itself when a task is done. The learner does not tick it. [Proposed]
- **LR20** Tasks are optional. The learner can skip one. Not doing them has no effect on scores, study
  days or the fire. [Proposed]
- **LR21** Tasks are given once per lesson and do not change afterwards. The one exception: if no new-word
  task was possible at first, B is added when the learner saves words. [Proposed]
- **LR22** An open task is hidden after 7 days, without words such as "late". The learner never has to
  clear old tasks. [Proposed]
- **LR23** A task opens the right exercise of the lesson, or its cards. [Proposed]
- **LR24** On a phone, a task that needs a computer says so. [Proposed]

## 7. Study day, home page and privacy

- **LR25** Time on the review page counts as active time with the usual rule for pauses. Opening the
  review does not count a study day by itself. [Proposed]
- **LR26** The home page does not show tasks in this version. It may come later, after we see whether
  learners do them. [Proposed]
- **LR27** Only the learner sees their review and tasks. Moderators and administrators do not.
  [Proposed; follows the project rules]

## 8. Acceptance criteria

1. A learner who finished only the dictation can open the review; the others show "chưa làm".
2. A quiz sent after that appears in the review the next time it is opened.
3. Every number is the same as on the page of its exercise.
4. In the first finished lesson there is no comparison and no error.
5. A word that appears in three sentences is once in the list. Saving 4 chosen items adds 4 cards.
6. Never more than 2 tasks, and never 2 of the same group.
7. A text with "threw away" counts as using "throw away".
8. After 7 days an open task is no longer shown, and the study days are unchanged.
9. If the AI is off, the whole review works, without the AI comments.

## 9. Technical notes (for the plan, to be checked there)

- **Shadowing is not known per lesson today.** Recordings stay on the learner's device, and the server
  keeps only the total active time of the day. LR7 and task C need the practised minutes of each lesson.
  This adds a little to spec 008. No audio is sent.
- **Tasks** can work like the comments of today's reports: a fixed list of task codes, chosen by code
  rules. One new table for learner, lesson, task, its target (cards or phrases), dates given, done
  and skipped.
- **Done** can be worked out from data the app already keeps (card reviews, quiz tries,
  writing reviews) when the page is opened. No worker, queue or new service is needed.
- **Phrases in a text** (task A) must be found in other forms too ("threw away"). This is checked by
  code.
- The numbers 2, 5, 7 days, 10 and 1 minute are design choices, not proven values. They must be easy to
  change.
- No change to the project rules is needed, because no new data goes to an AI.

## 10. Depends on

- Writing exercise (spec 011) for its result and task A. Without it, the review works with task B.
- Shadowing (spec 008) for its minutes.
- Listening quiz (spec 007), dictation, notebook and reports (spec 001), which exist today.

## 11. Not in this version

Tasks that repeat weak sentences, tasks made or marked by AI, a score for speech, one score for the
whole lesson, tasks on the home page, reminders, sharing results, a teacher who gives tasks.

## 12. How we know it works [Proposed]

- Share of finished lessons whose review is opened.
- Share of reviews in which at least one word is saved.
- Share of tasks done, for each kind. **This decides whether AI-made tasks are worth building.**

## 13. Options considered

| Topic | Options | Chosen |
|---|---|---|
| Reviewing mistakes | Repeat exercises (fill words, whole sentence, by mistake type) / a review step | Review step |
| First version | Review only / review and tasks by rules / tasks by AI | Review and tasks by rules |
| Focus of tasks | New words only / mix / none yet | Mix; without the weak-point task, at most 2 |
