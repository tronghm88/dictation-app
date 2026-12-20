# Spec Delta: admin-ui

## ADDED Requirements

### Requirement: Admin shell with sidebar navigation
The admin area SHALL show, on every signed-in admin page, a sidebar with the links "Người dùng",
"Thư viện", "Đề xuất", "Chủ đề" and "Báo lỗi bài học" (with the open-report count), and a topbar
with the current page name, a light/dark switch and the admin's email. The sidebar SHALL collapse
to icons and expand again; collapsed links keep their accessible names.

#### Scenario: Navigate with the sidebar
- **WHEN** a signed-in admin opens `/admin/library`
- **THEN** the navigation "Quản trị" shows the five links, "Thư viện" is marked as the current page, and the topbar shows "Thư viện"

#### Scenario: Collapse the sidebar
- **WHEN** the admin presses "Thu gọn thanh bên"
- **THEN** the sidebar shows icons only, the button reports it is collapsed, and every link still has its name for screen readers

### Requirement: Admin light and dark theme
The admin area SHALL use the light theme by default and SHALL let the admin switch to dark and
back; the choice SHALL be remembered on the device. The learner app SHALL NOT change.

#### Scenario: Switch to dark and reload
- **WHEN** the admin presses "Đổi giao diện sáng / tối" and opens the admin area again
- **THEN** the admin area is dark, and the learner pages keep their own light style

### Requirement: Status with icon and text
On admin pages, every status (for example account status, suggestion status, report status)
SHALL be shown with a semantic colour (green success, red error, amber waiting), an icon and
its text — never by colour alone. Brand colours SHALL NOT be used for status.

#### Scenario: Account status in the user list
- **WHEN** the user list shows an active, a pending and a disabled account
- **THEN** each status badge has its text and an icon, in green, amber and red

### Requirement: Admin pages follow the design system
Each admin page SHALL have one page title (h1) in a page header, its controls in a toolbar or
form card, and its lists in a table card that scrolls inside itself on small screens, as described
in `design-system/dictation-admin/MASTER.md`. Texts, actions and results of every page SHALL stay
as before.

#### Scenario: Existing behaviour kept
- **WHEN** the existing admin page tests run (users, library, suggestions, categories, reports, editor, login)
- **THEN** they pass without changing what they assert
