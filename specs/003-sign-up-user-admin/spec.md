# Feature Specification: Sign-Up and Admin User Management

**Feature Branch**: `003-sign-up-user-admin`  
**Created**: 2026-12-12  
**Status**: Draft  
**Input**: User description: "I want to implement simple sign-up feature" — extended in the same
session: "we need an administrator dashboard with different sign in page, for now we need to
have a user management page." Answers: "Q1 B, Q2 B, then change seed:owner to seed:user".

**Context**: Spec 001 (phase A) says: "The learner account is created by the owner during setup;
there is no public sign-up page." This feature changes that rule in three parts:

1. A new learner can ask for an account with an email address and a password. The account is
   **pending** until an administrator approves it; then the learner signs in with the existing
   learner sign-in page.
2. An administrator signs in ~~on a separate admin sign-in page~~ on the same sign-in page as learners
   (changed 2026-12-25, #20261225-074000) and uses an admin dashboard. In
   this feature the dashboard has one page: user management (see, find, approve, disable,
   enable learner accounts and set a new password for them).
3. Lessons of every learner are prepared by a **shared worker** that the server operator runs
   (today: the owner's home worker), so a new learner does not need their own worker.

Learner sign-in, session refresh and sign-out already exist and are not changed, except where
stated below. The existing owner account keeps working as a normal, active learner account.

## Clarifications

### Session 2026-12-12

- Q: Who may sign up? → A: Anyone can ask for an account, but it stays "Pending" and cannot
  sign in until an admin approves it on the user management page.
- Q: How does a new learner get lessons prepared? → A: The owner's worker (a shared worker)
  prepares lessons for all accounts; new learners do not register their own worker.
- Q: Does the owner setup command stay? → A: Yes, renamed from `seed:owner` to `seed:user`.
  It creates (or sets a new password for) any learner account, which is active at once.
  A separate setup command creates admin accounts.
- Q: Do approved learners get AI evaluation reports (paid cloud AI)? → A: Yes, all approved
  learners get them with no limit; the owner pays the provider cost.
- Q: How are learners told that the shared worker (owner's machine) handles their videos? →
  A: A short note on the sign-up page plus a required "I understand and agree" checkbox; the
  agreement date is saved with the account.
- Q: What happens to pending requests that nobody approves? → A: The admin can "Reject" a
  pending account, which removes it at once; there is no automatic removal.
- Q: May approved learners register their own worker? → A: Yes, optional for any active
  learner, as today; their own worker prepares only their own videos.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Ask for a learner account (Priority: P1)

A person who has no account opens the app, goes to the sign-up page, enters a name, an email
address, a password and the password again, and submits (the name was added 2026-12-19, #20261219-113633). The account is created with status "Pending".
The page says the request was received and that they can sign in after an administrator
approves it.

**Why this priority**: this is the start of the feature. Without it, only accounts made with
the setup command exist.

**Independent Test**: on a system with only the owner account, sign up with a new email; check
the "waiting for approval" message, that sign-in is refused while pending, and that the admin
list shows the account as Pending.

**Acceptance Scenarios**:

1. **Given** no account uses `new@example.com`, **When** the person signs up with that email
   and a valid password typed twice the same, **Then** a learner account with status Pending
   is created, the person is NOT signed in, and the page shows "Thanks. Your account is
   waiting for approval. You can sign in after an administrator approves it."
2. **Given** a pending account, **When** the person signs in with the right email and
   password, **Then** sign-in is refused with "Your account is waiting for approval." and no
   learner page opens.
3. **Given** the person types the email as `New@Example.com `, **When** they sign up, **Then**
   the account is stored as `new@example.com` and later sign-in works with any letter case.
4. **Given** the person types the name `  Windy H `, **When** they sign up, **Then** the
   pending account has the name `Windy H`; another account may use the same name.
   (added 2026-12-19, #20261219-113633)

**Google sign-up** (added 2026-12-25, #20261225-074000; capability google-sign-in)

- The sign-in page shows "Sign in with Google" next to the email and password form when
  `GOOGLE_CLIENT_ID` is set, and not otherwise.
- The api accepts a Google sign-in only with an ID token Google signed for this app, not expired,
  with a verified email, sent from the web app's origin.
- While sign-up is open (`SIGNUP_ENABLED=true`), a new Google user accepts the data note and gets
  an **active** account at once, without approval. While it is closed, no account is created.
- A Google email that already has an account opens that account, never a second one; Google's user
  id (`sub`) is remembered. A disabled account is refused. A pending account becomes active only
  while sign-up is open, and the password typed at sign-up stops working.
- An address Google does not run (not `@gmail.com`, not Google Workspace), or an account linked to
  another Google user, is refused, and no account is created: the person uses the password.
- Setting an account's password again (admin, `seed:user` or `seed:admin`) forgets its linked
  Google user.

---

### User Story 2 - Clear feedback when sign-up input is wrong (Priority: P1)

When the person makes a mistake (name outside the rule of FR-002a, bad email, short password,
passwords do not match, email already used), the sign-up page shows a clear message next to the field, keeps what they typed
(except the passwords), and does not create an account.

**Why this priority**: without clear errors, people get stuck and cannot finish sign-up.

**Independent Test**: submit the form with each kind of wrong input and check the message and
that no account was created.

**Acceptance Scenarios**:

1. **Given** the sign-up page, **When** the email is not a valid email address, **Then** the
   page shows "Enter a valid email address" and no account is created.
2. **Given** the sign-up page, **When** the password is shorter than 8 characters, **Then** the
   page shows that the password needs at least 8 characters and no account is created.
3. **Given** the sign-up page, **When** the two password fields are different, **Then** the
   page shows "Passwords do not match" and no account is created.
4. **Given** the sign-up page with valid email and passwords, **When** the "I understand and
   agree" checkbox is not ticked, **Then** the page shows "Please read and accept the note to
   continue" and no account is created.
5. **Given** an account (active, pending or disabled) already uses `owner@example.com`,
   **When** someone signs up with that email, **Then** no second account is created, the
   existing account is not changed, and the page shows the neutral message of FR-010.
6. **Given** the sign-up page, **When** the name is empty, longer than 30 characters, or has a
   letter with an accent, a symbol or two spaces in a row (e.g. `Hoàng`, `Windy_H`), **Then**
   the page shows "Name: letters without accents, digits and spaces, 1–30 characters" and no
   account is created. (added 2026-12-19, #20261219-113633)

---

### User Story 3 - Administrator signs in on the one sign-in page (Priority: P1)

(changed 2026-12-25, #20261225-074000; was: "Administrator signs in on a separate page". The old text is struck through
below.)

An administrator signs in on the same page as learners, with Google or with the admin password,
and can use both the lessons and the admin dashboard. A "Quản trị" button at the top right opens
the dashboard.

**Acceptance Scenarios** (added 2026-12-25, #20261225-074000):

1. **Given** an account with the admin role, **When** that person signs in with Google or its
   password, **Then** a learner session and an admin session start, and the "Quản trị" button is
   shown.
2. **Given** an account that loses the admin role, **When** it opens an admin page, **Then** the
   admin session no longer works.
3. **Given** a signed-in learner who is not an admin, **When** they open an admin address,
   **Then** they are sent to their lessons and see no admin data.
4. **Given** an admin whose admin session ended (30 minutes idle or 8 hours), **When** they open an
   admin page, **Then** the sign-in page asks to sign in again and then opens that page.
5. **Given** anyone signed in, **When** they sign out from the learner or the admin pages, **Then**
   both sessions end on this device.
6. **Given** the address `/admin/login`, **When** someone opens it, **Then** they get the one
   sign-in page.

**Before 2026-12-25, #20261225-074000** (removed):

~~An administrator opens the admin sign-in page (a different address from the learner sign-in~~
~~page), enters their admin email and password, and lands on the admin dashboard. Learner~~
~~accounts cannot sign in there, and admin accounts cannot sign in on the learner page.~~

~~**Why this priority**: every admin function, including approval, depends on it.~~

~~**Independent Test**: with one admin account and one learner account, try each account on both~~
~~sign-in pages, and open admin pages without signing in.~~

~~**Acceptance Scenarios**:~~

1. ~~**Given** an admin account, **When** the admin signs in on the admin sign-in page with the~~
   ~~right email and password, **Then** the admin dashboard opens on the user management page.~~
2. ~~**Given** a learner account, **When** the learner tries the admin sign-in page with their~~
   ~~correct learner email and password, **Then** sign-in fails with the same message as a wrong~~
   ~~password, and no admin page opens.~~
3. ~~**Given** an admin account, **When** someone uses the admin email and password on the~~
   ~~learner sign-in page, **Then** sign-in fails with the normal wrong-password message.~~
4. ~~**Given** a person who is not signed in as admin (including a signed-in learner), **When**~~
   ~~they open any admin page address, **Then** they are sent to the admin sign-in page and see~~
   ~~no admin data.~~
5. ~~**Given** a signed-in admin, **When** they click "Sign out", **Then** the admin session ends~~
   ~~and admin pages need a new sign-in.~~

---

### User Story 4 - See, find, approve and reject learner accounts (Priority: P1)

On the user management page the admin sees all learner accounts: name, email, created date,
last sign-in date and status (Pending, Active or Disabled). The admin can filter by status,
search by part of the email or the name (name added 2026-12-19, #20261219-113633), and move through the list page by page. For a pending account, the admin
clicks "Approve" (the account becomes Active and the learner can sign in) or "Reject" (the
request is removed at once and the email can be used to sign up again).

**Why this priority**: with approval-based sign-up, no new learner can use the app until an
admin approves them.

**Independent Test**: with the owner (active) and 2 pending sign-ups, sign in as admin, filter
"Pending", approve one and reject the other; check that the approved learner can sign in and
sees an empty lesson list, and the rejected request is gone from the list and cannot sign in.

**Acceptance Scenarios**:

1. **Given** 4 learner accounts, **When** the admin opens user management, **Then** 4 rows
   show, newest account first, each with name (or "—"), email, created date, last sign-in date
   (or "Never") and status; the page shows how many accounts are pending.
   (changed 2026-12-19, #20261219-113633; was: "each with email, created date, last sign-in date (or "Never") and status")
2. **Given** accounts `anna@example.com` and `ben@example.com`, **When** the admin searches
   for `ann`, **Then** only `anna@example.com` shows; letter case does not matter.
2a. **Given** `mai@example.com` named `Windy H` and `ben@example.com` named `Ben`, **When** the
   admin searches for `WIND`, **Then** only `mai@example.com` shows. (added 2026-12-19, #20261219-113633)
3. **Given** 120 learner accounts, **When** the admin opens the list, **Then** it shows 50 per
   page with next and previous page controls and the total count.
4. **Given** a pending account, **When** the admin clicks "Approve", **Then** the status
   becomes Active, and the learner can sign in and sees an empty lesson list.
5. **Given** a pending account for `spam@example.com`, **When** the admin clicks "Reject" and
   confirms, **Then** the account is removed and no longer listed, signing in with it gets the
   normal wrong-email-or-password message, and a new sign-up with `spam@example.com` is
   possible.
6. **Given** an approved account, **When** the new learner looks at lessons, notebook,
   statistics and reports, **Then** they see only their own (empty) data and nothing from any
   other account.
7. **Given** any learner account, **When** the admin views it, **Then** no lessons,
   transcripts, notebook items, statistics, reports or audio of that learner are shown.

---

### User Story 5 - Approved learner gets lessons from the shared worker (Priority: P1)

An approved learner pastes a YouTube link, as the owner does today. The lesson is prepared by
the shared worker, without the learner registering any worker, and the lesson appears only in
that learner's account.

**Why this priority**: an account that cannot get lessons has no value.

**Independent Test**: with the shared worker running, two learners (owner and a new learner)
each add a different YouTube video and also the same video; check that each lesson becomes
ready in the right account only, and that each learner has their own copy of the shared video.

**Acceptance Scenarios**:

1. **Given** an approved learner with no worker of their own, **When** they add a YouTube
   link, **Then** the lesson is prepared by the shared worker and becomes ready in their
   account, with the same status steps the owner sees today.
2. **Given** two learners add the same YouTube video, **When** both lessons are ready, **Then**
   each learner has a separate lesson; progress, notebook and statistics of one never show
   for the other.
3. **Given** a learner already has 3 videos waiting to be prepared, **When** they add a 4th,
   **Then** it is refused with "You have 3 videos waiting. Add more when one is ready." (see
   FR-043).
4. **Given** the shared worker is off, **When** a learner adds a video, **Then** the video
   stays "Waiting" and is prepared when the worker is back, as today.

---

### User Story 6 - Disable and enable a learner account (Priority: P2)

The admin can disable an active learner account, for example for abuse. (A pending request is
refused with "Reject", User Story 4.) A disabled learner cannot sign in and is signed out of all devices, and the shared
worker does not prepare their videos. The admin can enable the account again; the learner's
data is kept.

**Why this priority**: needed to stop a bad account, but rare.

**Independent Test**: disable a signed-in learner, check they are signed out, cannot sign in,
and their waiting video is not prepared; enable them and check sign-in and data are back.

**Acceptance Scenarios**:

1. **Given** an active learner signed in on a phone and a laptop, **When** the admin disables
   the account and confirms, **Then** the status shows "Disabled", and both devices lose
   access within 15 minutes at most and cannot refresh the session.
2. **Given** a disabled learner, **When** they try to sign in with the right password,
   **Then** sign-in fails with "This account is disabled. Contact the administrator."
3. **Given** a disabled learner with lessons and notebook items, **When** the admin enables
   the account and the learner signs in, **Then** all their lessons and notebook items are
   there.
4. **Given** a disabled learner with a video waiting, **When** the shared worker asks for
   work, **Then** it does not get that video; after enabling, the video is prepared.
5. **Given** a pending account, **When** the admin looks at its actions, **Then** only
   "Approve" and "Reject" are offered, not "Disable".

---

### User Story 7 - Set a new password for a learner (Priority: P2)

A learner forgets their password. There is no "forgot password" email in this feature, so the
learner contacts the admin. The admin sets a new password for that learner and tells it to them
in a private way. Old sessions of that learner end.

**Why this priority**: without it, a learner who forgets the password loses the account; but
it happens rarely.

**Independent Test**: set a new password for a learner who is signed in; check the old session
ends, the old password fails and the new password works.

**Acceptance Scenarios**:

1. **Given** a learner signed in on one device, **When** the admin sets a new valid password
   (typed twice) for that learner, **Then** the old password no longer works, the new password
   works, and the old session cannot refresh.
2. **Given** the set-password form, **When** the password is shorter than 8 characters or the
   two fields differ, **Then** the password is not changed and a clear message shows.

---

### User Story 8 - Move between learner sign-in and sign-up (Priority: P3)

The learner sign-in page has a link "Create an account" to the sign-up page, and the sign-up
page has a link "Already have an account? Sign in". A signed-in learner who opens the sign-up
page is sent to their lesson list. ~~No learner page links to the admin sign-in page.~~ The header of an admin account has a "Quản trị" button; other learners see no link to the admin area. (changed 2026-12-25, #20261225-074000; was: "No learner page links to the admin sign-in page.")

**Why this priority**: helps people find the page, but the feature works without it.

**Independent Test**: follow both links; open the sign-up page while signed in; check that no
learner page of a non-admin shows a link to the admin area.

**Acceptance Scenarios**:

1. **Given** the learner sign-in page, **When** the person clicks "Create an account",
   **Then** the sign-up page opens.
2. **Given** a signed-in learner, **When** they open the sign-up page address, **Then** they
   are sent to their lesson list.

---

### Edge Cases

- Two sign-up requests with the same email arrive at the same time: exactly one account is
  created; the other gets the neutral "email already used" outcome.
- Many sign-up attempts from one network address in a short time: further attempts are
  refused for a while with "Too many attempts, try again later".
- Many pending requests (for example 500 from automated sign-up): the admin can filter
  "Pending" and reject them; the list stays usable; pending accounts use no worker time and
  cannot sign in. They stay until the admin rejects them (no automatic removal).
- The admin rejects a pending account at the same moment as another admin approves it: only
  one action wins; the other admin sees that the account has changed.
- Many failed admin sign-in attempts: refused for a while, with the same limit as learner
  sign-in. The sign-in page and the admin api share that limit (changed 2026-12-25, #20261225-074000).
- The email of an admin is also used to learn: ~~they are two separate accounts with their own
  passwords; signing in to one never signs in to the other.~~ It is one account with one password;
  signing in to it opens the lessons and the admin dashboard. (changed 2026-12-25, #20261225-074000)
- Password over 256 characters or email over 320 characters: refused with a clear message.
- Leading and trailing spaces in an email are removed; spaces inside a password are kept.
- The admin disables an account while that learner is in the middle of a dictation: the next
  save fails, and the learner sees that they were signed out.
- The admin disables an account while the shared worker is preparing one of its videos: the
  result is still saved to that account (it is the account's own data), but no new video of
  the account is started.
- Two admins change the same account at the same time: the last change wins, and both changes
  are in the admin action record.
- There is no admin account yet: ~~the admin sign-in page works, but nobody can sign in until an
  admin is created with the admin setup command (FR-021).~~ nobody has admin access until
  `ADMIN_EMAIL` is set or the setup command is run (FR-021). (changed 2026-12-25, #20261225-074000) Pending sign-ups wait.
- A learner (the owner or any approved learner) has their own registered worker: their videos
  may be prepared by their own worker or by the shared worker, whichever asks for work first;
  the result is the same.
- Audio file lessons (spec 002) are imported by a command on the worker machine, from files on
  that machine. Only the account the import is run for gets those lessons; other learners
  cannot add audio files in this feature.

## Requirements *(mandatory)*

### Functional Requirements

**Learner sign-up**

- **FR-001**: The system MUST let a person without an account ask for a learner account from a
  sign-up page. The new account MUST have status Pending and MUST NOT be able to sign in, use
  any learner function, or get videos prepared until an admin approves it. An account made with
  Google is active at once instead (changed 2026-12-25, #20261225-074000; was: every new account is pending).
- **FR-002**: The sign-up form MUST ask for: name, email address, password, password again,
  and a required "I understand and agree" checkbox under the data-handling note of FR-013. The
  name is required and MUST follow FR-002a. No other data is required.
  (changed 2026-12-19, #20261219-113633; was: "The sign-up form MUST ask for: email address, password,
  password again, and a required "I understand and agree" checkbox under the data-handling note
  of FR-013. No other data is required.")
- **FR-002a**: A learner's name (not a full name; any name the learner likes) MUST be 1 to 30
  characters after leading and trailing spaces are removed, and MUST contain only ASCII letters
  (A–Z, a–z), digits (0–9) and single spaces between words. The trimmed value is stored. Names
  are not unique. The web form and the api check the same rule. Accounts made before this rule
  or by the setup command (FR-050) have no name until the learner sets one (FR-014).
  (added 2026-12-19, #20261219-113633)
- **FR-003**: The system MUST check that the email is a valid address of at most 320
  characters, after removing leading and trailing spaces, and MUST store it in lower case.
- **FR-004**: The system MUST require a password of 8 to 256 characters (the same limits as
  sign-in), and the two password fields MUST match. This rule applies to every password set in
  this feature (sign-up, admin set-password, setup commands).
- **FR-005**: The system MUST NOT create a second learner account for an email that already has
  one (any status), ignoring letter case, and MUST NOT change the existing account in any way.
- **FR-006**: The system MUST store every password (learner and admin) only in the protected
  one-way hashed form already used today; no password MUST ever appear in logs, error messages,
  or the admin dashboard.
- **FR-007**: After a successful sign-up, the system MUST show the "waiting for approval"
  message and MUST NOT sign the person in. Signing in to a pending account MUST be refused with
  "Your account is waiting for approval."
- **FR-008**: A new account MUST start with the default settings (time zone
  Asia/Ho_Chi_Minh, default language), which the learner can change in settings after
  approval.
- **FR-009**: A new account MUST start with no lessons, no notebook items, no statistics and
  no reports, and MUST NOT see data of any other account.

**Sign-up abuse protection and privacy**

- **FR-010**: When the email already has an account, the sign-up page MUST show the same
  "waiting for approval" outcome as a new sign-up, and MUST take about the same time, so the
  page does not reveal which emails have accounts. The existing account MUST NOT be changed.
- **FR-011**: The system MUST limit sign-up attempts per network address. Default: at most 5
  per 15 minutes; after that, attempts are refused with "Too many attempts, try again later"
  and the time to wait.
- **FR-012**: The system MUST record each sign-up outcome (created, refused as duplicate,
  refused by the limit, refused as invalid) with time and network address, without the
  password and without the full email.
- **FR-013**: The sign-up page MUST show a short note that videos the learner adds, and the
  transcripts made from them, are processed on a machine run by the app owner, and that
  learning data stays private to the learner's account. Sign-up MUST be refused with "Please
  read and accept the note to continue" when the checkbox is not ticked. The date and time of
  agreement MUST be saved with the account. Accounts made by the setup command (FR-050) are not
  asked.

**Learner name** (added 2026-12-19, #20261219-113633)

- **FR-014**: An active learner MUST be able to see and change their name on the settings tab
  "Profile" (`/settings/profile`). The new name MUST follow FR-002a and cannot be cleared.
  After a save the page shows "Saved." and the header shows the new name at once.
- **FR-015**: The learner app header MUST show "Hello, <name>" when the learner has a name, and
  no greeting when the account has no name.
- **FR-016**: The name MUST NOT be part of any work sent to a worker (FR-042) and MUST NOT be
  written into audit records.

**Admin accounts and admin sign-in**

- **FR-020**: There MUST be one account per person, in one table, with exactly one role:
  `learner`, `moderator` or `admin`. An admin account also learns, with the same progress. Admin
  functions MUST need their own admin session, separate from the learner session: a learner
  session MUST NOT reach an admin function and an admin session MUST NOT reach a learner function.
  An admin session MUST be started only by signing in to an admin account with its password or
  with Google. An admin account does not have the moderator tools on the learner pages, and the
  user list MUST NOT disable it, set its password or change its role (409 `admin_account`).
  (changed 2026-12-25, #20261225-074000; was: "Admin accounts MUST be separate from learner accounts. An admin account can
  only use the admin dashboard; it has no lessons and cannot use learner functions. A learner
  account can never use admin functions.")
- **FR-021**: The admin role MUST be given only by the server operator: by the admin setup
  command (`seed:admin`), which also sets a new password for an existing admin, or by
  `ADMIN_EMAIL` at start-up. From `ADMIN_EMAIL` a new account has no password; an existing
  account keeps its learning data and loses its password, Google link and sessions; an account
  that is already admin is never changed. There is no admin sign-up page, and admins cannot
  create other admins in this feature.
  (changed 2026-12-25, #20261225-074000; was: "Admin accounts MUST be created only by an admin setup command run by the
  server operator; the same command MUST also set a new password for an existing admin.")
- **FR-022**: There MUST be one sign-in page, `/login`, for learners and admins. Opening an admin
  page without an admin session MUST show it and, after sign-in, the admin page asked for.
  (changed 2026-12-25, #20261225-074000; was: "The admin sign-in page MUST be at a different address from the learner
  sign-in page, and MUST accept only admin accounts. A wrong email, a wrong password and a learner
  account MUST all get the same message.")
- **FR-023**: Admin sign-in MUST use the same failed-attempt limit as learner sign-in (default
  5 failures per 15 minutes per email and network address).
- **FR-024**: An admin session MUST end after 30 minutes without activity and at most 8 hours
  after sign-in, and the admin MUST be able to sign out. An admin session MUST NOT give access
  to any learner function, and a learner session MUST NOT give access to any admin function.

**User management page**

- **FR-030**: The user management page MUST list all learner accounts with: name ("—" if
  none), email, created date, last sign-in date ("Never" if none) and status (Pending, Active,
  Disabled). Default order: newest first; 50 per page; total count and pending count shown.
  (changed 2026-12-19, #20261219-113633; was: "The user management page MUST list all learner accounts
  with: email, created date, last sign-in date ("Never" if none) and status (Pending, Active,
  Disabled). Default order: newest first; 50 per page; total count and pending count shown.")
- **FR-031**: The admin MUST be able to filter the list by status and search it by part of the
  email or part of the name, ignoring letter case.
  (changed 2026-12-19, #20261219-113633; was: "The admin MUST be able to filter the list by status and
  search it by part of the email, ignoring letter case.")
- **FR-032**: The admin dashboard MUST NOT show any learning content of a learner: no lessons,
  transcripts, audio, notebook items, statistics or reports.
- **FR-033**: The admin MUST be able to approve a pending account. It becomes Active, and the
  learner can sign in from then on.
- **FR-033a**: The admin MUST be able to reject a pending account after a confirmation step.
  The account MUST be removed at once (it has no learning data), it MUST no longer be listed,
  and its email MUST be free for a new sign-up. Only pending accounts can be rejected; there is
  no automatic removal of pending accounts.
- **FR-034**: The admin MUST be able to disable an active learner account after a
  confirmation step. A disabled account MUST NOT be able to sign in or refresh a session, all
  its sessions MUST end within 15 minutes at most, the shared worker MUST NOT start any of its
  videos, and its own registered workers MUST be refused. Sign-in MUST show "This account is
  disabled. Contact the administrator."
- **FR-035**: The admin MUST be able to enable a disabled account (it becomes Active). All
  data of the account MUST be kept while it is disabled and be available again after enabling.
- **FR-036**: The admin MUST be able to set a new password for a learner account (typed twice,
  rules of FR-004). This MUST end all existing sessions of that learner.
- **FR-037**: The system MUST record every admin action (sign-in, sign-in failure, approve,
  reject, disable, enable, set password) with time, which admin, which learner account and the
  result, without any password. The record MUST be kept for at least 1 year, also for rejected
  accounts that no longer exist (the record then keeps a masked email, such as `s***@example.com`).

**Shared worker**

- **FR-040**: The server operator MUST be able to mark a registered worker as a shared worker,
  and remove that mark, with a setup step. A shared worker MUST prepare YouTube videos added by
  any active learner account.
- **FR-041**: Every lesson prepared by a shared worker MUST be saved only to the account that
  added the video. Two accounts that add the same video MUST each get their own lesson; no
  prepared data is shared or reused between accounts.
- **FR-042**: The work sent to a shared worker MUST NOT contain the learner's email or other
  personal data; only what is needed to prepare the video and to send the result back.
- **FR-043**: Each learner MUST have at most 3 videos waiting or in preparation at a time;
  adding more is refused with a clear message. Waiting videos MUST be prepared in the order
  they were added, across all accounts. Retry and failure rules stay as today.
- **FR-044**: A learner MUST NOT need to register a worker to get lessons. The worker settings
  page MUST tell a learner without their own worker that lessons are prepared by the shared
  worker.
- **FR-044a**: Any active learner MAY register and revoke their own worker from the worker
  settings page, exactly as the owner does today (spec 001 FR-002). A learner's own worker
  MUST prepare only that learner's videos. Pending and disabled learners MUST NOT be able to
  register a worker.
- **FR-045**: A shared worker, like any worker, MUST only be able to fetch work, send results
  and report failures; it MUST NOT reach any learner or admin function.

**AI evaluation reports**

- **FR-046**: Every active learner MUST get AI evaluation reports exactly as the owner does
  today (spec 001 User Story 6), with no per-learner limit and no admin switch. The AI input
  MUST stay anonymised as spec 001 requires (no email, name, user ID, audio or sentences).

**Setup commands**

- **FR-050**: The learner setup command MUST be renamed from `seed:owner` to `seed:user`, with
  the same behaviour: it creates a learner account with the given email (status Active, no
  approval needed), or, when the email exists, sets a new password and ends all its sessions.
  The old name `seed:owner` MUST NOT remain. All setup guides that name the command MUST be
  updated.

**Admin area look and layout** (added 2026-12-20, #20261220-192028; design system
`design-system/dictation-admin/MASTER.md`, constitution 6.1.0 "Administration UI")

- **FR-051**: Every signed-in admin page MUST show a sidebar with the links "Người dùng",
  "Thư viện", "Đề xuất", "Chủ đề" and "Báo lỗi bài học" (with the open-report count), and a
  topbar with the current page name, a light/dark switch and the admin's email. The sidebar MUST
  collapse to icons and expand again; collapsed links keep their accessible names.
- **FR-052**: The admin area MUST use the light theme by default and MUST let the admin switch to
  dark and back; the choice MUST be remembered on the device. The learner app MUST NOT change.
- **FR-053**: On admin pages every status (account, suggestion, report) MUST be shown with a
  semantic colour (green success, red error, amber waiting), an icon and its text — never by
  colour alone. Brand colours MUST NOT be used for status.
- **FR-054**: Each admin page MUST have one page title (h1) in a page header, its controls in a
  toolbar or form card, and its lists in a table card that scrolls inside itself on small
  screens. The page area MUST use the full width next to the sidebar (no fixed maximum width).
  Where a table row has more than two actions, the row MUST show at most its main action and one
  "Thao tác" menu button that holds the other actions (user list: "Duyệt" stays in the row for
  pending accounts). Texts, actions and results of every page MUST stay as before.
  (changed 2026-12-25, #20261225-114838; was: "Each admin page MUST have one page title (h1) in a
  page header, its controls in a toolbar or form card, and its lists in a table card that scrolls
  inside itself on small screens. Texts, actions and results of every page MUST stay as before.")
- **FR-055**: Every select box in the admin area MUST use the design-system tokens (panel
  background, line border, 8px radius, 36px height, own chevron, hover border, visible focus,
  disabled look) in light and dark. (added 2026-12-25, #20261225-114838)

### Key Entities

- **Learner account**: a person who uses the dictation app. Has a role (`learner`, `moderator` or
  `admin`; added 2026-12-25, #20261225-074000), a name (FR-002a; empty for
  older and setup-command accounts; added 2026-12-19, #20261219-113633), an email (unique among learner
  accounts, ignoring case), a protected password, a status (Pending, Active, Disabled; Pending
  goes to Active by approval or is removed by rejection; Active and Disabled switch), a time
  zone, settings, a created date, a last sign-in date and the date they accepted the
  data-handling note (empty for accounts made by the setup command). Same entity as the existing owner
  account; the owner is simply the first learner, and is Active.
- **Admin account**: an account with the role `admin` (changed 2026-12-25, #20261225-074000; was:
  a separate record with its own email and password). It manages accounts and also learns.
- **Admin action record**: one admin action. Time, admin account, learner account (when
  relevant), action, result; no password.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A new person can send a sign-up request in under 1 minute, measured from opening
  the sign-up page.
- **SC-002**: At least 9 of 10 first-time testers finish sign-up on their first try without
  help.
- **SC-003**: An admin can find a pending account and approve it in under 30 seconds, with
  1,000 learner accounts in the list.
- **SC-004**: 0 pending or disabled accounts can sign in or get a video prepared, in a test
  that tries each learner page and adds a video.
- **SC-005**: 0 learner accounts can see another account's lessons, notebook, statistics or
  reports in the isolation test (owner plus 2 approved accounts adding the same and different
  videos, every learner page checked).
- **SC-006**: 0 duplicate accounts for the same email (ignoring case) after 20 sign-up
  requests with the same email sent at the same time.
- **SC-007**: The 6th sign-up attempt within 15 minutes from one network address is refused
  in 100% of test runs.
- **SC-008**: 0 admin pages or admin actions are reachable without an admin session, and 0 are
  reachable with a learner session, in a test that tries every admin page and action.
- **SC-009**: A disabled learner loses access on every device within 15 minutes in 100% of
  test runs.
- **SC-010**: A 10-minute YouTube video added by a new learner is ready in about the same time
  as the same video added by the owner today, when no other video is waiting.
- **SC-011**: Every admin action in the test run appears in the admin action record (100%),
  and no password text is found in any log or record after the full test run.
- **SC-012**: The owner account signs in and works exactly as before (all spec 001 and 002
  sign-in, access and lesson acceptance scenarios still pass).

## Assumptions

- "Simple" sign-up means email and password only. Out of scope: email confirmation by link,
  "forgot password" by email, sign-in with Google or other providers, user names or profile
  photos, learners changing their own password, and deletion of active or disabled accounts
  (NFR-06, phase B; rejecting a pending request, FR-033a, is the only removal). Without
  email confirmation, a person could sign up with an email they do not own; admin approval
  reduces this risk.
- There is no message to the learner when they are approved (no email in this feature). The
  admin tells them in another way, or the learner tries to sign in later.
- The admin dashboard has only the user management page in this feature. Other pages (system
  health, job queue, worker list, usage statistics) are later features.
- Admin accounts have a single role with full rights on the user management page. There are no
  admin levels and no two-step sign-in for admins in this feature. Two-step sign-in is
  recommended before the app is open to the public.
- The admin dashboard is a separate area of the same web app, with ~~its own sign-in page~~ no sign-in page of its own (changed 2026-12-25, #20261225-074000)
  address. Hiding it on a private network is not required.
- The shared worker is the owner's existing home worker. It has one machine's capacity, so
  waiting time grows when many learners add videos at once. This is accepted for a small group
  (closed beta); more shared workers can be added later.
- The shared worker machine (the owner's machine) will temporarily handle the videos other
  learners add and the transcripts made from them. YouTube videos are public, but which videos
  a learner adds is personal. Learners are told this and must agree on the sign-up page
  (FR-013). The exact note text is written in the plan and reviewed by the owner before
  release.
- Audio file lessons (spec 002) stay a feature of the account the import is run for; other
  learners cannot upload audio files in this feature.
- Learner and admin passwords follow the same rule as sign-in today (8 to 256 characters).
- The sign-up and sign-in attempt limits are kept by one running server and reset when it
  restarts; this is accepted at this scale.
- Payments, plans and limits on lessons per account (other than FR-043) are out of scope.
- The owner pays the AI provider cost for all learners (FR-046). With spec 001's estimate of a
  few US dollars per learner per month, the cost grows with the number of approved learners;
  the owner controls it through approval and by turning AI reports off in configuration (spec
  001 behaviour: rule-based reports still work).
- This feature changes earlier decisions, which need an update when this feature is planned:
  the spec 001 assumption "there is no public sign-up page"; the constitution text "phase A is
  single-user"; and the constitution rule that each worker belongs to one account and works
  only for it (Principle III). The constitution rule that learning data is visible only to the
  owning account still holds: the admin sees account data only (FR-032), and a shared worker
  saves results only to the account that added the video (FR-041).
- Renaming `seed:owner` to `seed:user` touches existing setup guides, tests and the lesson
  fixture command that mention the old name; they are updated in this feature.
