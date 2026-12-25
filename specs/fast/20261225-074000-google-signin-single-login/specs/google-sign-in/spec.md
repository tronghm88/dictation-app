# Spec Delta: google-sign-in

## ADDED Requirements

### Requirement: Google button on the sign-in page
The sign-in page SHALL show "Sign in with Google" next to the email and password form when the
server has a Google client ID, and SHALL NOT show it otherwise.

#### Scenario: configured
- **WHEN** `GOOGLE_CLIENT_ID` is set and a visitor opens the sign-in page
- **THEN** the Google button and the email/password form are both shown

#### Scenario: not configured
- **WHEN** `GOOGLE_CLIENT_ID` is not set
- **THEN** no Google button is shown and Google sign-in requests are refused

### Requirement: Only a verified Google identity signs in
The api SHALL accept a Google sign-in only with an ID token that Google signed for this app, is not
expired and has a verified email, sent from the web app's own origin.

#### Scenario: bad token
- **WHEN** the token is forged, expired, made for another app, or its email is not verified
- **THEN** sign-in is refused and no session or account is created

### Requirement: New Google user is active at once
While sign-up is open (`SIGNUP_ENABLED=true`), a Google user with no account SHALL accept the data
note and then SHALL get an **active** learner account and be signed in, without admin approval.
While sign-up is closed, no account SHALL be created.

#### Scenario: data note first
- **WHEN** a new Google user signs in and has not accepted the note
- **THEN** no account is created and the page shows the note with an "I understand and agree" checkbox

#### Scenario: accepted
- **WHEN** they tick the box and continue
- **THEN** an active account is created with the agreement date, and `/videos` opens

#### Scenario: sign-up closed
- **WHEN** sign-up is closed and the Google email has no account
- **THEN** sign-in is refused with a message and no account is created

### Requirement: Existing accounts keep their rules
A Google sign-in whose email already has an account SHALL open that account, never a second one.
Google's stable user id SHALL be remembered on the account.

#### Scenario: active account
- **WHEN** an active learner signs in with Google (a `@gmail.com` or Google Workspace address)
- **THEN** they see their own lessons; their password still works

#### Scenario: disabled account
- **WHEN** the account is disabled
- **THEN** sign-in is refused with the disabled message

#### Scenario: pending account
- **WHEN** the account is pending and sign-up is open
- **THEN** it becomes active, and the password typed at sign-up stops working (nobody had proved
  that its author owns the email)

#### Scenario: Google does not own the address
- **WHEN** the email is neither `@gmail.com` nor Google Workspace (with or without an account), or
  the account is already linked to a different Google user
- **THEN** sign-in is refused, no account is created, and the page asks to use the password

#### Scenario: password reset
- **WHEN** an account's password is set again by the admin or by `seed:user`
- **THEN** its linked Google user is forgotten, until the owner of the address signs in with Google
