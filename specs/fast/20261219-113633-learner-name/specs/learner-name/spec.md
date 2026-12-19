# Spec Delta: learner-name

## ADDED Requirements

### Requirement: Name rule
A learner's name SHALL be 1 to 30 characters after leading and trailing spaces are removed, and
SHALL contain only ASCII letters (A–Z, a–z), digits (0–9) and single spaces between words. The
system MUST store the trimmed value. The name is not unique: two accounts MAY have the same name.
The same rule MUST be checked by the web form and by the api.

#### Scenario: Valid names are accepted
- **WHEN** a learner enters `Windy`, `windy88`, `Windy H` or `  Mai 2  `
- **THEN** the name is accepted and stored as `Windy`, `windy88`, `Windy H` and `Mai 2`

#### Scenario: Names outside the rule are refused
- **WHEN** a learner enters an empty name, only spaces, 31 characters, `Hoàng` (accent),
  `Windy_H` (symbol), `Windy  H` (two spaces in a row) or `ab😀` (emoji)
- **THEN** the name is refused with "Tên chỉ gồm chữ cái không dấu, số và dấu cách, dài 1–30 ký tự."
  and nothing is saved

#### Scenario: Same name on two accounts
- **WHEN** a second learner signs up with a name another account already has
- **THEN** the sign-up is accepted as usual

### Requirement: Change the name in Settings
An active learner SHALL be able to see their current name on a Settings tab **Hồ sơ**
(`/settings/profile`) and change it. The new name MUST follow the name rule; the name cannot be
cleared. After a save the page MUST show "Đã lưu." and the header MUST show the new name at once.
Accounts without a name (created before this change or by `seed:user`) see an empty field.

#### Scenario: Change the name
- **WHEN** a learner named `Windy` opens Settings → Hồ sơ, types `Windy H` and saves
- **THEN** the page shows "Đã lưu.", the header shows "Xin chào, Windy H", and after a reload the
  field still shows `Windy H`

#### Scenario: Account without a name sets one
- **WHEN** a learner whose account has no name opens Settings → Hồ sơ
- **THEN** the name field is empty, and saving `Mai` stores it

#### Scenario: Invalid name in Settings
- **WHEN** the learner saves an empty name or `Windy_H`
- **THEN** the name rule message is shown and the stored name does not change

### Requirement: Name in the app header
The learner app header SHALL show "Xin chào, <name>" when the signed-in learner has a name, and
SHALL show no greeting when the account has no name.

#### Scenario: Learner with a name
- **WHEN** a learner named `Windy` is signed in
- **THEN** the header shows "Xin chào, Windy"

#### Scenario: Learner without a name
- **WHEN** a learner whose account has no name is signed in
- **THEN** the header shows no greeting and the rest of the header is unchanged

### Requirement: Name is not shared with workers
The name MUST NOT be part of any work sent to a worker, and MUST NOT be written into audit
records (same protection as the email, spec 003 FR-042).

#### Scenario: Job payload
- **WHEN** a learner with a name adds a video and a worker fetches the job
- **THEN** the job envelope contains no name

## MODIFIED Requirements

### Requirement: Sign-up form fields
The sign-up form MUST ask for: name, email address, password, password again, and a required
"I understand and agree" checkbox under the data-handling note of FR-013. The name is required
and MUST follow the name rule. No other data is required.
Replaces: "The sign-up form MUST ask for: email address, password, password again, and a required "I understand and agree" checkbox under the data-handling note of FR-013. No other data is required." (specs/003-sign-up-user-admin/spec.md, FR-002)

#### Scenario: Sign-up with a name
- **WHEN** a person fills in name `Windy`, a new email, two matching valid passwords, ticks the
  checkbox and sends the form
- **THEN** the "waiting for approval" message is shown and the pending account has the name `Windy`

#### Scenario: Sign-up without a valid name
- **WHEN** the person leaves the name empty, or enters `Hoàng`, and sends the form
- **THEN** the name field shows the name rule message and no account is created
- **AND** an api request without `name`, or with a name outside the rule, gets `422 validation_error`
  with an error at path `/name`

#### Scenario: Existing email, any name
- **WHEN** the person signs up with an email that already has an account and a valid name
- **THEN** the page shows the same neutral message as today (FR-010) and the existing account,
  including its name, is not changed

### Requirement: User management list columns
The user management page MUST list all learner accounts with: name ("—" if none), email,
created date, last sign-in date ("Never" if none) and status (Pending, Active, Disabled).
Default order: newest first; 50 per page; total count and pending count shown.
Replaces: "The user management page MUST list all learner accounts with: email, created date, last sign-in date ("Never" if none) and status (Pending, Active, Disabled). Default order: newest first; 50 per page; total count and pending count shown." (specs/003-sign-up-user-admin/spec.md, FR-030)

#### Scenario: Name column
- **WHEN** the admin opens the user list with one learner named `Windy` and one without a name
- **THEN** the Tên column shows `Windy` for the first and "—" for the second

### Requirement: User management search
The admin MUST be able to filter the list by status and search it by part of the email or part
of the name, ignoring letter case.
Replaces: "The admin MUST be able to filter the list by status and search it by part of the email, ignoring letter case." (specs/003-sign-up-user-admin/spec.md, FR-031)

#### Scenario: Search by name
- **WHEN** the admin types `wind` in the search box
- **THEN** the list shows learners whose email or name contains `wind` in any letter case, e.g.
  the learner named `Windy H` with email `mai@example.com`

#### Scenario: Search by email still works
- **WHEN** the admin types part of an email
- **THEN** the matching learners are listed as before
