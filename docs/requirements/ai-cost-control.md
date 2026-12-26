# Feature requirement: AI cost control

- **Status**: Approved by the owner on 2026-12-26, including the rules marked [Proposed]
- **Kind**: product requirement (what and why). Technical notes are only in section 9.

Rules are marked **[Decided]** (the owner chose it) or **[Proposed]** (a suggestion the owner can
change). The PRD does not describe this.

## 1. Problem and goal

The app is a proof of concept (POC) that the owner pays for. Each writing review will call an online AI,
and more such features may follow. Today nobody can see what this costs, and not every use is limited.

**Goals [Decided]**

1. Keep the cost under control: every feature that uses an online AI has a limit for each user, so nobody
   can misuse it.
2. See what the AI costs, and be warned in time.
3. Collect the numbers needed to design subscription plans later.

**Not a goal**: stopping the AI by itself when a budget is reached. [Decided]

## 2. Where online AI is used

| Feature | Online AI | Limit today | Use kept today |
|---|---|---|---|
| AI comments in learning reports | Yes | None for each user | Only in the log file |
| Writing review (spec 011, planned) | Yes | 4 a day, but failed reviews are not counted | Planned: tokens and cost |
| Vocabulary, translation, level, quiz, questions | No, on the owner's machine | Lesson quota | Not needed |

**Two gaps found.** (1) A failed writing review gives the review back, but the calls may still cost money,
so a user could try again without end. (2) A learner can finish many library lessons quickly by skipping
sentences, and each may ask for AI comments.

## 3. Limits for each user

- **CC1** Every feature that uses an online AI has a limit for each user and day. A feature without one
  cannot be switched on. [Decided]
- **CC2** Default limits: [Proposed; the writing limit is already approved]

  | Feature | Limit for each user | When it is reached |
  |---|---|---|
  | Writing review | 4 a day | The learner is told when they can send again. Writing and saving still work |
  | AI comments in reports | 3 reports a day | The report is made without AI comments. No message is needed |
  | All features together, failed calls included | 20 calls a day | As above, for each feature |

- **CC3** The last limit closes the gaps. Normal use stays far below it: a normal day needs at most about
  7 calls. A failed review still does not use up one of the 4 reviews. [Proposed]
- **CC4** An administrator can change the limits of one person, as for the lesson quota today: default, or
  another number, 0 included. There is no "unlimited". [Proposed]
- **CC5** The learner sees how many reviews are left. They do not see costs. [Proposed]
- **CC6** Deleting a text, starting a text again, using two devices or changing the time zone does not give
  more uses. [Proposed]

## 4. The page "Chi phí AI"

Only administrators see it. Moderators do not. [Proposed]

```
CHI PHÍ AI                                        [Tháng 1/2027 ▾]
Tháng này   $4.20 / ngân sách $20   21%      Dự kiến cả tháng  ~$6.80
Nếu mọi người dùng hết giới hạn              ~$37 / tháng

Theo việc          Số lần   Token vào / ra    Chi phí   TB mỗi lần   Lỗi
Chấm writing          310   620k / 250k         $3.90      $0.013     5
Nhận xét báo cáo       95   80k / 12k           $0.30      $0.003     1

Theo người dùng (24 người có dùng AI)
Ở giữa $0.12 · 10% dùng nhiều nhất từ $0.45 · cao nhất $0.71

Người dùng           Chấm bài   Nhận xét   Chi phí   Số ngày hết lượt
Windy H                    42         11     $0.71                  6
...
```

*The numbers are only examples.*

- **CC7** For the chosen month: total cost, cost for each day and each feature, number of calls, tokens in
  and out, average cost of one use, and failed calls. [Proposed]
- **CC8** An expected cost for the whole month, from day 7 on. Before that there is too little data.
  [Proposed]
- **CC9** The highest possible cost of a month, if every active account uses all its limits. This shows the
  risk before more people are let in. [Proposed]
- **CC10** For each account: number of uses of each feature, cost, and days on which a limit was reached.
  **Never** a text, score, comment or lesson. [Decided; changes rule W20 of the writing exercise, which
  allowed only totals]
- **CC11** How the cost is spread over users: the middle user, the top 10%, and the highest. This is the
  main number for a plan price, because an average hides heavy users. [Proposed]
- **CC12** The table can be downloaded as a CSV file with a number instead of name and email. [Proposed]

## 5. Budget and warnings

- **CC13** The owner sets a monthly budget. Warnings appear on the admin overview and on this page at 80%
  and at 100%. The AI keeps running. [Decided: warn, do not stop; the details are Proposed]
- **CC14** A warning also appears when the expected cost of the month is over the budget. [Proposed]
- **CC15** Each AI feature can be switched off by the owner in the settings of the app, so the owner can
  act after a warning. [Proposed]
- **CC16** There is no email or phone message in this version; the warning is seen only when an
  administrator opens the admin area. For a hard stop, the owner should also set a spending limit in the AI
  provider's account, if the provider offers one. [Proposed]

## 6. How the cost is worked out

- **CC17** The owner enters the price of each model in the settings. Without a price, the page shows tokens
  only and says that the price is missing. It never guesses. [Proposed]
- **CC18** The cost is fixed when the AI is called. A later price change does not change earlier months.
  [Proposed]
- **CC19** The page says that costs are estimates. Failed calls often report no tokens, so the invoice can be
  higher. The owner compares the two each month. [Proposed]

## 7. For subscription plans later

No plans, payments or prices are built now; the project rules exclude payments. The data should answer
these questions after some weeks of the POC:

1. What does a normal, a heavy and a light user cost in a month?
2. How many users reach the limit, and how often? They may be willing to pay for more.
3. Which feature costs the most for each use?
4. What would a limit of, for example, 2, 4 or 10 reviews a day cost at most?

A later plan can then be a set of limits. That is why limits are kept for each feature and can differ for
each person (CC4). [Proposed]

## 8. Privacy and acceptance criteria

- **CC20** For each use the app keeps: account, feature, model, tokens, cost, time, and whether it worked.
  No text and no lesson. When an account is deleted, its records stay without the account, so that past
  months stay correct. [Proposed]

**Acceptance criteria**

1. A user who already used 4 reviews today cannot get a fifth, also with a second device or after deleting a
   text.
2. When the AI provider fails all the time, one user causes at most 20 calls a day.
3. The fourth report of a day is complete, but without AI comments.
4. An AI feature without a limit in the settings does not start.
5. The sum over features, the sum over users and the total of the month are the same.
6. After a price change, last month's cost is the same as before.
7. At 80% of the budget the admin overview shows a warning, and reviews still work.
8. Without a price, no money value is shown.
9. A moderator cannot open the page. No page shows a learner's text or lesson next to the cost.

## 9. Technical notes (for the plan, to be checked there)

- One record for each call, shared by all AI features, is simpler than separate totals for each feature.
  Today only writing plans to keep tokens and cost (spec 011: totals and price settings). That part should
  move to the shared record, or be read by this page. **Agree on this before spec 011 is built.**
- All AI calls already go through one common interface, so the check of the limit and the record can be in
  one place. A new feature then cannot forget them.
- The use must be counted before the call, so that parallel requests cannot pass the limit.
- Prices and budget are settings. The limit of one person can work like the lesson quota (spec 004).

## 10. Changes to other rules

1. **Project rules** (`.specify/memory/constitution.md`): add that every feature that uses an online AI MUST
   have a limit for each user and MUST record its use. Done in v10.1.0 on 2026-12-26.
2. **Writing exercise** (W20, spec 011 FR-043): administrators may also see the number of reviews and the
   cost for each account. The project rules already allow counts.
3. **Writing exercise** (W14, W15): the limit of all calls is added. A failed review still does not use up a
   review.

## 11. Not in this version

Subscription plans, payments, stopping the AI at a budget, messages by email or phone, reading the real
invoice from the provider, costs of the owner's machine, server or storage.

## 12. Risks

- **New accounts.** Limits are for each account. While sign-up is open, one person with several Google
  accounts gets several limits. The budget warning helps, and sign-up can be closed.
- **Low limits can hide demand.** With 4 reviews a day we see who reaches 4, not how many they want.
- **A small group is not the market.** Costs of POC users may differ from those of paying users.

## 13. Options considered

| Topic | Options | Chosen |
|---|---|---|
| Over the budget | Warn / stop the AI / only show numbers | Warn, with limits for each user |
| Users on the page | Totals only / spread without names / each account | Each account, numbers only |
| Unit of a limit | Uses a day / tokens / money | Uses a day: learners understand it, and a plan can sell it |
