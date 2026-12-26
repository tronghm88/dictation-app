# Feature Specification: AI cost control

**Feature Branch**: `013-ai-cost-control`
**Created**: 2026-12-26
**Status**: Draft
**Input**: User description: "As the owner of a proof of concept that I pay for, I want every feature that
uses an online AI to have a limit for each user, and an admin page that shows AI use and cost for each
feature and account with budget warnings, so that nobody can raise my costs by misuse and I can design
fitting subscription plans later. The AI does not stop by itself at the budget."

**Source**: `docs/requirements/ai-cost-control.md` (approved by the owner on 2026-12-26). Tags like [CC3]
point to its rules and [AC-2] to its acceptance criteria.

**Problem**: nobody can see what the online AI costs, and not every use is limited. A failed writing review
gives the review back, so a user can try again without end. AI comments in reports have no limit for each
user, and a learner can finish many library lessons quickly by skipping sentences.

**Goals**: keep the cost under control, see it in time, and collect the numbers for subscription plans.

**Changes to earlier rules**

- Spec 011 FR-043 allowed administrators only totals. They may now also see the number of reviews and the
  cost for each account. Texts, scores and feedback stay hidden. [owner decision 2026-12-26]
- Spec 011 FR-037 and FR-030 stay: 4 reviews a day, and a failed review does not use one up. The limit of
  all calls (FR-004) is added.
- Spec 011 FR-050: the use and cost of reviews is kept in the shared record of this spec, not separately.
- Spec 001 FR-064 and FR-069: AI comments in reports get a limit for each user.

**Terms**: *Online AI* is an AI service outside the owner's machine that costs money for each call. A *use*
is one thing the user gets: one writing review, or the AI comments of one report. A *call* is one request
to the online AI; one use can need several calls.

## Clarifications

### Session 2026-12-26

- Q: The owner changes the model and forgets its price. What should happen? → A: The AI keeps running.
  The admin overview warns that the model has no price, so the budget warnings are not complete
  (option A).
- Q: A stranger can make many accounts, each with its own limit. What stops it? → A: Both: an account
  that registered by itself has no AI until an administrator turns it on, and a limit of calls a day
  for the whole app (options A and C).
- Q: Which accounts wait for an administrator? → A: Every account made after this feature is released,
  by any way: Google sign-in, a password sign-up (also after approval) or an operator tool. Accounts
  that exist at release keep online AI.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - No user can raise the cost without end (Priority: P1)

Every feature with online AI has a limit for each user and day. A user who reaches it can go on learning,
only without the AI part.

**Why this priority**: it protects the owner's money. It is needed before the writing review is opened to
learners.

**Independent Test**: use up each limit with one account, also with a second device, deleted texts and an
AI service that always fails, and count the calls that leave the app.

**Acceptance Scenarios**:

1. **Given** a user who used 4 writing reviews today, **When** they send another text, from another device
   or after deleting a text, **Then** it is refused with the time when they can send again, and they can
   still write and save. [CC2, CC6, AC-1]
2. **Given** an online AI that always fails, **When** a user tries again and again, **Then** at most 20
   calls leave the app for this user that day. [CC3, AC-2]
3. **Given** 3 reports with AI comments today, **When** a fourth report is made, **Then** it is complete but
   without AI comments, and no error is shown. [CC2, AC-3]
4. **Given** an AI feature that has no limit in the configuration, **When** the app starts, **Then** this
   feature is off, the reason is visible to the operator, and the rest of the app works. [CC1, AC-4]
5. **Given** 1 use left, **When** the same user starts two uses at the same moment, **Then** only one runs.
6. **Given** a new account that was not turned on for AI, also one the administrator approved, **When**
   they use the app, **Then** everything without online AI works, no call is made for them, and writing says that
   their account has no review yet. [Clarifications]
7. **Given** the app's limit of calls for the day is used up, **When** any user needs the AI, **Then**
   no call is made until the next day, nobody loses a use, and the admin overview says that the limit
   was reached. [Clarifications]

---

### User Story 2 - See what the AI costs (Priority: P1)

The administrator opens "Chi phí AI" and sees the cost of a month in total, for each day and for each
feature.

**Why this priority**: the owner wants these numbers from the first day of the writing review. Use that was
not recorded cannot be found later.

**Independent Test**: make a known number of uses with known tokens and prices, and compare the page with a
calculation by hand.

**Acceptance Scenarios**:

1. **Given** uses of both features this month, **When** the administrator opens the page, **Then** they see
   the total, each day, and for each feature the uses, tokens in and out, cost, average cost of one use and
   failed calls. [CC7]
2. **Given** any month, **When** the numbers are added up by feature and by account, **Then** both sums are
   the total of the month. [AC-5]
3. **Given** a price that was changed today, **When** last month is opened, **Then** its cost is the same as
   before. [CC18, AC-6]
4. **Given** a model without a price, **When** the page is open, **Then** its tokens are shown, no money
   value is shown for it, and the page says that the price is missing. The admin overview warns about
   it too. [CC17, AC-8, Clarifications]
5. **Given** a moderator or learner, **When** they try to open the page, **Then** they cannot. [AC-9]

---

### User Story 3 - Be warned about the budget (Priority: P2)

The owner sets a monthly budget and is warned in the admin area. The AI keeps running.

**Why this priority**: the limits already hold the cost down; the warning shows when they are not enough.

**Independent Test**: set a small budget, pass 80% and 100%, and check the warnings and that reviews still
work.

**Acceptance Scenarios**:

1. **Given** a budget of $20, **When** the month's cost reaches $16, **Then** the admin overview and the page
   show a warning, and reviews still work. **When** it reaches $20, **Then** the warning says that the
   budget is used up. [CC13, AC-7]
2. **Given** day 10 of the month and a cost of $10 with a budget of $20, **When** the page is open, **Then**
   it shows an expected cost over the budget and warns about it. [CC8, CC14]
3. **Given** day 3 of the month, **When** the page is open, **Then** no expected cost is shown. [CC8]
4. **Given** no budget is set, **When** the page is open, **Then** costs are shown without warnings.

---

### User Story 4 - Use and cost for each account (Priority: P2)

The administrator sees who uses how much, and how the cost is spread over the users.

**Why this priority**: it shows misuse and gives the numbers for later plans.

**Independent Test**: with prepared use of 20 accounts, check the table, the spread and the file.

**Acceptance Scenarios**:

1. **Given** 20 accounts with use this month, **When** the administrator opens the page, **Then** they see
   for each account the uses of each feature, the cost and the days on which a limit was reached. [CC10]
2. **Given** the same accounts, **When** the spread is shown, **Then** it has the cost of the middle user,
   the start of the top 10%, and the highest. [CC11]
3. **Given** this page, **When** all of it is read, **Then** there is no text, score, comment or lesson of
   any learner. [CC10, CC20, AC-9]
4. **Given** the table, **When** it is downloaded, **Then** the file has a number for each user and no name
   or email. [CC12]

---

### User Story 5 - Change the limits (Priority: P3)

The administrator changes the limits of one person, for example a tester or someone who misuses the app, and
sees what a month can cost at most.

**Why this priority**: the default limits are enough for the first weeks.

**Independent Test**: set one person's limit to 0 and another's to 10, use the feature with both, then reset
them.

**Acceptance Scenarios**:

1. **Given** a learner with the default limit, **When** the administrator sets their writing reviews to 10,
   **Then** it applies at once and the change is in the audit log. [CC4]
2. **Given** a learner with the limit 0, **When** they open the writing exercise, **Then** they can write and
   save but get no review. [CC4]
3. **Given** an empty or negative number, **When** the administrator saves, **Then** it is refused. There is
   no "unlimited". [CC4]
4. **Given** 30 active accounts, **When** the page is open, **Then** it shows the highest possible cost of a
   month if all of them use up their limits. [CC9]

### Edge Cases

- The time zone of a user changes: they get no new uses for a day already used. [CC6]
- A report cannot get AI comments because of a limit: it stays without them. They are not added later.
- The limit of all calls is reached while a use needs a second call: the use ends as failed. The user keeps
  the use, but can go on only the next day, and is told so.
- An administrator raises the writing limit above what the limit of all calls allows: the page says that the
  limit of all calls must be raised too.
- An administrator sets a limit below what was used today: nothing is taken back; no more uses today.
- A call ends without telling its tokens, for example after a break in the connection: it is recorded as
  failed "without tokens", and the page shows how many such calls there are.
- Calls that no user caused, for example tests of the scoring guide by the operator: they are in the total as
  "Không thuộc tài khoản nào", because they cost money too.
- A model gets its price later: earlier uses stay without a money value, and the total says that it is not
  complete.
- An account is disabled or removed: its past cost stays in the month. For a removed account it is shown as
  "Tài khoản đã xóa".
- The record of a use cannot be saved: the AI is not called.
- No use in the chosen month: the page says so.

## Requirements *(mandatory)*

### Functional Requirements

**Limits**

- **FR-001**: Every feature that calls an online AI for a user MUST have a limit for each user and day. This
  includes features built later. [CC1]
- **FR-002**: A feature without a limit in the configuration MUST stay off. The rest of the app MUST work.
  The operator MUST be able to see why it is off. [CC1, AC-4]
- **FR-003**: The default limits MUST be 4 writing reviews a day and AI comments for 3 reports a day. The
  reports of a lesson, a week and a month MUST count together. [CC2]
- **FR-004**: All features together MUST have a limit of 20 calls for each user and day. Failed and repeated
  calls MUST count. [CC2, CC3]
- **FR-005**: The limits MUST be checked before a call, and MUST hold when requests come at the same moment.
  [AC-1]
- **FR-006**: Deleting or restarting a text, another device, or another time zone MUST NOT give more uses.
  [CC6]
- **FR-007**: When a limit is reached, the learner MUST keep everything that needs no online AI. For writing,
  they MUST be told when they can send again. A report MUST be made without AI comments and without an error.
  [CC2]
- **FR-008**: The learner MUST see how many reviews are left, and MUST NOT see costs. [CC5]
- **FR-009**: An administrator MUST be able to set each limit for one account as a whole number from 0, or
  reset it to the default. There MUST NOT be "unlimited". Each change MUST apply at once and be in the audit
  log. [CC4]
- **FR-010**: The limits MUST apply to every account that can use the learner app, moderators included.
- **FR-011**: Each AI feature MUST be possible to switch off by configuration, without a new release. [CC15]
- **FR-035**: Every account made after this feature is released MUST have no online AI until an
  administrator turns it on, however it was made (Google sign-in, password sign-up also after
  approval, operator tool). Accounts that exist at release MUST keep online AI. Turning it on and off
  MUST apply at once and be in the audit log. [Clarifications]
- **FR-036**: All accounts together MUST have a limit of calls a day (300 by default, changeable by
  configuration). When it is reached, no call MUST be made until the next day, no use MUST be lost,
  learners MUST be told when to try again, and the admin overview MUST say so. Without this limit in
  the configuration, online AI MUST stay off. Calls that no user caused do not count. [Clarifications]

**Record of use**

- **FR-012**: Each call MUST be recorded with account, feature, use, model, tokens in and out, cost, time and
  result. This MUST start before the writing review is opened to learners. [CC20]
- **FR-013**: The record MUST NOT hold any text, score, comment, question or lesson. [CC20]
- **FR-014**: All features MUST use the same record, so that sums by feature, account and month agree. [AC-5]
- **FR-015**: Calls that no user caused MUST be recorded too, without an account.
- **FR-016**: When an account is removed, its records MUST stay without the account. [CC20]
- **FR-017**: The data note at sign-up MUST say that the app counts each user's use of AI and that
  administrators can see the numbers.

**Cost**

- **FR-018**: The operator MUST be able to set, for each model, a price for tokens in and out, in US dollars.
  [CC17]
- **FR-019**: The cost MUST be worked out by code when the call ends and MUST NOT change later. [CC18]
- **FR-020**: Without a price, no money value MUST be shown for these calls, only tokens and a note. The page
  MUST NOT guess. A total that misses such calls MUST say so. While the model of a switched-on AI
  feature has no price, or calls of this month have no money value for that reason, the admin
  overview MUST warn and name the model, and say that the budget warnings are not complete. The AI
  MUST keep running. [CC17, AC-8, Clarifications]
- **FR-021**: The page MUST say that costs are estimates, and how many failed calls have no tokens. [CC19]

**The page "Chi phí AI"**

- **FR-022**: Only administrators MUST be able to open the page and its data. [AC-9]
- **FR-023**: For a chosen month it MUST show the total cost, the cost of each day, and for each feature the
  uses, tokens in and out, cost, average cost of one use and failed calls. [CC7]
- **FR-024**: From day 7 of the current month it MUST show the expected cost of the month: the average of the
  full days so far, for all days of the month. [CC8]
- **FR-025**: It MUST show the highest possible cost of a month: for all active accounts that may use AI,
  their limits of each feature, times the average cost of one use in the last 30 days, times 30 days,
  and never more than the app's limit of calls allows (FR-036). Without enough use to know
  the average, it MUST say so. [CC9]
- **FR-026**: For each account with use in the month it MUST show the uses of each feature, the cost and the
  number of days on which a limit was reached. It MUST be possible to sort by cost. [CC10]
- **FR-027**: It MUST show the cost of the middle user, the start of the top 10% and the highest, among the
  users with use in the month. [CC11]
- **FR-028**: The table MUST be downloadable as a CSV file with a number instead of name and email. [CC12]
- **FR-029**: The page MUST NOT show or link to a learner's text, score, comment or lesson. [CC10]

**Budget**

- **FR-030**: The owner MUST be able to set a monthly budget by configuration. Without one, there are no
  warnings. [CC13]
- **FR-031**: At 80% and at 100% of the budget, a warning MUST be on the admin overview and on the page. If
  several apply, only the strongest MUST be shown. [CC13]
- **FR-032**: A warning MUST also appear when the expected cost of FR-024 is over the budget. [CC14]
- **FR-033**: Reaching the budget MUST NOT stop or limit the AI. [CC13, AC-7]
- **FR-034**: The limits, prices, budget, 80%, day 7 and 30 days MUST be changeable by configuration.
  [Principle VII]

### Key Entities

- **AI call**: one request to an online AI: account (or none), feature, use, model, tokens, cost, time,
  result. No content.
- **Limit**: the highest number of uses of a feature, or of all calls, for a user and day; a default and,
  for some accounts, an own value.
- **Model price**: price of tokens in and out of one model.
- **Budget**: the highest cost the owner plans for a month.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: In tests with a failing AI, two devices, deleted texts and a changed time zone, no account ever
  causes more uses or calls a day than its limits.
- **SC-002**: 100% of the calls to an online AI are in the record.
- **SC-003**: The month's total, the sum of the features and the sum of the accounts are always the same.
- **SC-004**: The month's cost on the page differs from the provider's invoice by at most 10%. This is a
  proposal; the owner compares them after the first full month.
- **SC-005**: An administrator can say what this month costs, and which feature and user cost most, within 30
  seconds of opening the page.
- **SC-006**: 0 pages, files or records of this feature hold a learner's text, score, comment or lesson.
- **SC-007**: After 4 weeks of use, the page answers the four questions for subscription plans in section 7 of
  the requirement.

## Assumptions

TECHVIFY assumptions (defaults chosen where the requirement is silent; please confirm):

- **Day of a limit**: the learner's own day for writing reviews, as in spec 011. The limits for reports and for
  all calls use the day of the lesson quota (00:00 in the configured time zone, Vietnam time by default).
- **Month**: the calendar month in the same configured time zone.
- **Order of reports**: AI comments go to the first 3 reports of the day.
- **Highest possible cost** is an estimate for normal calls. It does not include failed and repeated calls.
- **Active account** means an account that can sign in, also when it was not used lately.
- **How long records are kept**: as long as the app runs, because they are small and hold no content. The
  owner may choose a shorter time.
- **Numbers in the CSV file** are new in every file, so two files cannot be joined by them.
- **Name and place**: "Chi phí AI" in the menu of the admin area, in the look of the other admin pages.

## Dependencies

- **Writing exercise** (spec 011). Since 2026-12-26 it follows this spec: it keeps no cost or price
  settings of its own, and lists what it needs from here in
  `specs/011-writing-exercise/contracts/ai-usage.md`. **The record of calls and the limit of all calls
  must be built before its review part.** Its other totals (rewrites, marked comments) stay in spec
  011.
- **AI comments in reports** (spec 001 US6), which exist today and get a limit and a record.
- **Lesson review** (spec 012): its task to send a writing text must be given only to an account that
  may use AI, else it cannot be done.
- **User management and lesson quota** (specs 003, 004), used as the example for limits of one person.
- **Project rules** v10.1.0 (approved by the owner on 2026-12-26).
- **Prices** of the chosen models, entered by the owner from the provider's price list.

## Risks

- **Several accounts of one person** get several limits. A new account has no AI until an administrator turns it on (FR-035), and the app's daily limit caps the total (FR-036).
  An administrator can still turn on several accounts of one person.
- **One heavy user or many accounts can use up the app's limit**, and others then wait until the next
  day.
- **Warnings are seen only in the admin area.** If nobody opens it, the budget can be passed. A spending limit
  in the provider's account, if offered, is the only hard stop. [CC16]
- **The average cost can change** with longer texts, another model or a new price.
- **Low limits hide demand**: the page shows who reaches the limit, not how much they would use without it.
- **A small group is not the market**: later users may cost more or less.

## Out of Scope

Subscription plans, prices and payments (the project rules exclude payments), stopping the AI at a budget,
messages by email or phone, reading the invoice from the provider, costs of the owner's machine, server or
storage, "unlimited" use.
