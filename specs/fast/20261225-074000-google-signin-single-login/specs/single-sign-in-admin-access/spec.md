# Spec Delta: single-sign-in-admin-access

## ADDED Requirements

### Requirement: Admin button
The learner header SHALL show a "Quản trị" button at the top right when the signed-in account has the
role `admin`, and SHALL NOT show it otherwise.

#### Scenario: admin
- **WHEN** the admin signs in
- **THEN** the button is shown and opens the admin dashboard

#### Scenario: learner
- **WHEN** another learner is signed in
- **THEN** there is no button, and opening `/admin` sends them to their lessons with no admin data

### Requirement: One account table with one role
Every person SHALL have one account with exactly one role: `learner`, `moderator` or `admin`. An
admin account SHALL also learn, with the same progress. An admin account SHALL NOT have the
moderator tools on the learner pages; it has the admin dashboard.

#### Scenario: admin learns and administers
- **WHEN** the admin does a lesson and then opens the admin dashboard
- **THEN** both use the same account

#### Scenario: protected admin account
- **WHEN** an admin tries to disable an admin account, set its password or make it moderator on
  the user list
- **THEN** the api answers 409 `admin_account` and nothing changes; the page does not offer these

### Requirement: Admin account seeded at deployment
The api SHALL make the account of `ADMIN_EMAIL` an admin at start-up, creating it when needed, and
SHALL NOT change an account that is already admin.

#### Scenario: first start and restart
- **WHEN** the api starts twice with `ADMIN_EMAIL` set
- **THEN** exactly one account with role `admin` exists, with no usable password until `seed:admin`
  sets one

#### Scenario: the address already has an account
- **WHEN** the api starts and a learner or moderator account uses `ADMIN_EMAIL`
- **THEN** that account becomes admin with its learning data, and its password, Google link,
  sessions and workers not flagged shared or library stop working

### Requirement: Existing data is merged
The upgrade SHALL keep every account's learning data. Each former admin SHALL become an account
with role `admin`; when the email already had an account, that account SHALL get the admin
password and its earlier sessions SHALL end. Records of earlier admin actions SHALL point to the
merged account.

#### Scenario: person with a learner and an admin record
- **WHEN** the database is upgraded
- **THEN** one account remains, with the learner's progress, the admin role and the admin password

### Requirement: One sign-out
Signing out, from the learner pages or the admin pages, SHALL end both the learner session and the
admin session on this device.

#### Scenario: sign out on a shared computer
- **WHEN** the admin clicks "Đăng xuất"
- **THEN** the admin pages need a new sign-in

## MODIFIED Requirements

### Requirement: Admin and learner accounts (FR-020)
There SHALL be one account per person. Admin functions SHALL need their own admin session: a
learner session SHALL NOT reach an admin function and an admin session SHALL NOT reach a learner
function. An admin session SHALL be started only by signing in to an admin account with its
password or a Google-run, verified Google identity.
Replaces: "Admin accounts MUST be separate from learner accounts. An admin account can only use the admin dashboard; it has no lessons and cannot use learner functions. A learner account can never use admin functions." (`specs/003-sign-up-user-admin/spec.md`, FR-020)

#### Scenario: admin signs in once
- **WHEN** the admin signs in on the sign-in page with Google or the password
- **THEN** they can use the lessons and the admin dashboard without signing in again

#### Scenario: role taken away
- **WHEN** the account loses the role `admin`
- **THEN** its admin session stops working at the next request

### Requirement: One sign-in page (FR-022)
There SHALL be one sign-in page, `/login`, for learners and admins. Opening an admin page without an
admin session SHALL show this page and, after sign-in, the admin page asked for.
Replaces: "The admin sign-in page MUST be at a different address from the learner sign-in page, and MUST accept only admin accounts. A wrong email, a wrong password and a learner account MUST all get the same message." (`specs/003-sign-up-user-admin/spec.md`, FR-022)

#### Scenario: admin session ended
- **WHEN** the admin session ends after 30 minutes idle or 8 hours and the admin, still signed in as
  learner, opens an admin page
- **THEN** the sign-in page asks to sign in again, then opens that page

#### Scenario: old address
- **WHEN** someone opens `/admin/login`
- **THEN** they get the one sign-in page
