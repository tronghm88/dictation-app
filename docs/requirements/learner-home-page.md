# Feature requirement: Learner home page

- **Status**: Approved by the owner on 2026-12-26, including the rules marked [Proposed]. Updated on
  2026-12-26 with the owner's later answers; changed text is marked **[Changed]**
- **Date**: 2026-12-26
- **Kind**: product requirement (what and why). Technical design is out of this document.

Each rule is marked **[Decided]** (the owner chose it) or **[Proposed]** (a suggestion the owner can
change). PRD IDs are given where they exist.

## 1. Problem and goal

Today the app opens on the lesson list. The next lesson, the cards to review, the streak and the
statistics are on separate pages, so learners must work out what to do next by themselves. A study
day needs 30 minutes or a finished lesson, which is hard on a busy day, and one missed day sets the
streak back to 0.

**Goals [Decided]**

1. Help learners come back every day.
2. Help learners learn better, by leading them to the right next exercise.

**The page must not** make learners feel guilty, or show so many numbers that starting becomes
harder. [Proposed]

## 2. Who uses it

| Learner | What they need from the page |
|---|---|
| Studies regularly | Continue in one click and see their rhythm |
| New, no practice yet | Know how to start |
| Back after a break | Feel welcome and start again easily |
| On a phone | See only exercises that work on a phone |

Moderators see the same page as learners. Administrators keep their own area.

## 3. What the page shows

Layout: study tasks first, fire and day count beside them. [Decided]

```
Computer                                     Phone
┌───────────────────────────┬────────────┐   ┌──────────────────┐
│ Continue: lesson, 12/40   │   (fire)   │   │ fire · 42 days   │
│               [Continue]  │   77/100   │   │ 6/30 min today   │
├───────────────────────────┤  42 study  │   ├──────────────────┤
│ 8 cards to review         │    days    │   │ Continue         │
├───────────────────────────┤  M T W T.. │   ├──────────────────┤
│ One more exercise         │  12/30 min │   │ 8 cards          │
├───────────────────────────┴────────────┤   └──────────────────┘
│ This week: three small numbers         │
└────────────────────────────────────────┘
```

- **R1** After sign-in the app opens on the home page. A direct link to another page still opens that
  page. "Trang chủ" is the first item in the menu. [Proposed]
- **R2** This version uses the app's existing look. Animation and visual polish come later. [Decided]

## 4. Study day, day count and fire

This replaces the streak rules in PRD F-38 and F-40, and the optional streak freeze F-41.

- **R3 Study day.** A day counts when the learner has 10 active minutes in any exercise or in
  flashcards, or finishes a lesson. [Decided]
  - Time without activity is not counted, as today. Shadowing counts recorded time, as today.
  - "Finishes a lesson" keeps its meaning: every dictation sentence is done or skipped, the first
    time only. Submitting a listening quiz does not count a day by itself; its minutes do.
  - The day follows the learner's own time zone (F-39).
- **R4 Day count.** The total number of study days. It never goes down. It is shown as
  "ngày đã học", never as days in a row. [Decided]
- **R5 Fire.** A number from 0 to 100 that shows the learner's current rhythm. [Decided]
  - *Rise:* each study day fills 10% of the empty part.
  - *Fade:* missed days cost (missed days ÷ 7)² of the fire's strength on the last study day. After
    7 missed days in a row the fire is out.
  - *Rounding:* the fire is shown as a whole number. The fade starts from the whole number shown on
    the last study day. [Changed]
  - Today is not a missed day until it is over.

| Example | Fire |
|---|---|
| First study day | 10 |
| 7 / 14 / 30 study days in a row | 52 / 77 / 96 |
| Fire at 77, then 1 / 3 / 5 / 7 missed days | 75 / 63 / 38 / 0 |
| Fire at 38, then a study day | 44 |

- **R6 Past days.** Earlier days are counted again with the 10-minute rule, so learners start with
  credit for past work. [Proposed]
- **R7 Daily goal.** The learner chooses 15, 30 or 45 minutes; the default is 30. It is only a
  progress bar: missing it changes neither the day count nor the fire. A change applies from today.
  [Proposed]
- **R8 Message for today.** Before the day counts, the page says what is still needed. After it
  counts, it says "Hôm nay đã được tính". [Proposed]
- **R9 Streak page.** "Chuỗi ngày học" becomes "Ngày học". It shows the same day count and fire, and
  keeps the calendar. "Current streak" and "longest streak" are removed. [Proposed]

## 5. What the page suggests

Fixed rules choose the suggestions, not AI. [Proposed, all of this section]

- **R10 Main task.** The first match wins:
  1. The lesson used most recently that still has an unfinished exercise.
  2. Otherwise, one button that opens "Luyện tập", where the learner chooses. The page does not
     suggest a lesson that the learner has not started. [Changed]
- **R11 Which exercise.** For that lesson: the exercise the learner already started; otherwise
  listening quiz first, then dictation. A lesson without a quiz goes straight to dictation.
- **R12 Cards.** The number of cards due now, with a button to review them. Hidden when none are due.
- **R13 One more exercise** (computer only) **[Changed]**. The next unfinished exercise of another
  recent lesson. Hidden when there is none.
- **R14 Shadowing** is not suggested in this version, because it has no "finished" state. Learners
  open it from the lesson page.
- **R15 Phone.** Only the listening quiz and cards are suggested. If a dictation is unfinished, a
  short text says it is waiting on the computer. "Phone" means any device on which the app already
  blocks dictation, so a tablet without a mouse is included. [Changed]
- **R16 Weekly numbers** (computer only): sentences done, share correct at the first check (the same
  average accuracy as on the Statistics page **[Changed]**), cards reviewed. Each is compared with the same days of last week, so Monday is not compared with a full
  week. A lower number is shown without red or warning words. Hidden when both weeks are empty.

## 6. Special cases

- **R17 New learner.** The fire is not lit, with the text "Học 10 phút hoặc xong một bài". The page
  has a button to "Luyện tập" and explains the three exercises in one line each. No weekly numbers.
  The library appears on "Luyện tập" only for learners who have library access. [Changed]
- **R18 Lesson still being prepared.** If it is the learner's only lesson, the page says it is being
  prepared and does not offer to start it.
- **R19 Back after 3 or more missed days.** A welcome text, the unchanged day count, the fire as it
  is now, and the usual main task. No text about what was lost.
- **R20 Everything finished.** If no suggestion is left, the page shows the button to "Luyện tập".
  [Changed]
- **R21 Lesson no longer available.** It is never suggested. Study days already earned stay.
- **R22 Privacy.** Only the learner sees their own page.

## 7. Acceptance criteria

1. A learner with an unfinished dictation at sentence 12 opens the app and is at sentence 12 after
   one click.
2. A learner studies 9 active minutes: the day does not count. At 10 minutes it counts, and the day
   count goes up by one, only once that day.
3. A learner finishes a short lesson in 6 minutes: the day counts.
4. All examples in the fire table give the values shown, rounded to a whole number.
5. A learner who missed 10 days sees fire 0 and the same day count as before the break.
6. A learner who changes the goal from 30 to 15 minutes keeps the same fire and day count.
7. On a phone, no dictation or shadowing task is offered.
8. A new learner without library access is offered no library.
9. On Tuesday, weekly numbers are compared with Monday and Tuesday of last week.

## 8. Not in this version

Trophies, XP, Spirit Fire levels, stickers, animation, leaderboard, reminders or notifications,
mistake review, reading exercise, AI assistant, time per exercise. These are separate features.

## 9. How we know it works [Proposed]

Measure for 4 weeks before and after release. Targets are set after the first 4 weeks, because there
is no baseline yet.

- Study days per active learner per week.
- Share of learners who study again within 7 days after a missed day.
- Share of home page visits that lead to an exercise.

For the third one, the app records only daily totals for all learners together: the number of home
page visits and the number that led to an exercise. It does not store who visited. [Changed]

For the first two, count the weeks before release with the new 10-minute rule too; otherwise the
easier rule alone would look like an improvement.

## 10. Options considered

| Topic | Options | Chosen |
|---|---|---|
| Top of the page | Next step first / numbers first | Next step: learners start in one click |
| Layout | One big task / daily list / two columns | Two columns: the fire is easy to see |
| Study day | 10 minutes / finish a daily set / keep 30 minutes | 10 minutes: works for every exercise |
| Missed days | Streak with a freeze / fire that fades | Fire: past effort is never lost |
| Fire rise | Fast then slow / equal steps | Fast then slow: new learners see it early |

**Evidence.** From search summaries, not full papers: a small habit study found that one missed day
did not really hurt a habit, but being very irregular did
(<https://bps.org.uk/research-digest/how-form-habit>). Duolingo reported 3.3% higher 14-day retention
(relative) after separating the streak from the daily goal
(<https://blog.duolingo.com/improving-the-streak>), but fewer learners reached their daily goal. The
values 10 minutes, 10%, 7 days and the fade formula are design choices, not proven values; they
should be easy to change.

## 11. Effects on other features

- Weekly and monthly reports use the same study-day rule, so new reports will show more study days
  than old ones. Old reports do not change.
- PRD F-38, F-40 and F-41 were updated on 2026-12-26.
