# Spec Delta: admin-ui

## MODIFIED Requirements

### Requirement: Admin pages follow the design system
Each admin page SHALL have one page title (h1) in a page header, its controls in a toolbar or form card, and its lists in a table card that scrolls inside itself on small screens. The page area SHALL use the full width next to the sidebar (no fixed maximum width). Where a table row has more than two actions, the row SHALL show at most its main action and one "Thao tác" menu button that holds the other actions. Texts, actions and results of every page SHALL stay as before.
Replaces: "Each admin page MUST have one page title (h1) in a page header, its controls in a toolbar or form card, and its lists in a table card that scrolls inside itself on small screens. Texts, actions and results of every page MUST stay as before." (specs/003-sign-up-user-admin/spec.md, FR-054)

#### Scenario: Row actions of a user in a menu
- **WHEN** the admin looks at an active account in the user list
- **THEN** the row shows the button "Thao tác cho <email>" and none of the row actions; after pressing it, "Khóa", "Đặt mật khẩu mới", "Đặt số bài mỗi ngày", "Chuyển bài vào thư viện" (and the library and moderator actions that apply) are shown and work as before

#### Scenario: Pending account keeps "Duyệt" visible
- **WHEN** the list shows a pending account
- **THEN** "Duyệt <email>" is a visible button in the row, and "Từ chối" and the other actions are in the menu

#### Scenario: Menu by keyboard
- **WHEN** the admin opens the menu with the keyboard, moves with the arrow keys and presses Esc
- **THEN** focus goes to the first action when it opens, arrows move between actions, and Esc closes the menu and returns focus to "Thao tác"

#### Scenario: Full width
- **WHEN** the admin opens any admin page on a 1920px wide screen
- **THEN** the page header, cards and tables reach the right edge of the page area (with the normal page padding)

## ADDED Requirements

### Requirement: Select boxes follow the design system
Every select box in the admin area SHALL use the design-system tokens: panel background, line border, 8px radius, 36px height, its own chevron icon, a hover border, the visible focus ring, a disabled look, and correct colours in light and dark.

#### Scenario: Status filter in dark mode
- **WHEN** the admin switches to dark mode and opens the user page
- **THEN** the "Trạng thái" select has the dark panel background, light text and a light chevron, like the other inputs
