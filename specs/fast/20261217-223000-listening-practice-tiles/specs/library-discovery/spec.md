# Spec Delta: library-discovery

Owning spec: `specs/004-master-library/spec.md`, User Story 6.

## MODIFIED Requirements

### Requirement: One menu item with two tabs
The main navigation SHALL have one item "Luyện nghe" in place of "Video" and "Thư viện". It SHALL
open a page with the tabs "Thư viện" and "File của tôi". The "Thư viện" tab SHALL be shown only to a
learner who can see the library (FR-004), and is then the tab the menu item opens. For any other
learner the menu item SHALL open "File của tôi", the category list SHALL answer "not found", and
opening `/library` directly SHALL show "Thư viện chưa mở cho tài khoản của bạn."
Replaces: "The "Thư viện" navigation item MUST be shown only to a learner who can see the library; for any other learner the category list MUST answer "not found" and the page MUST show "Thư viện chưa mở cho tài khoản của bạn."" (specs/004-master-library/spec.md, FR-038c)
Replaces: "The lesson list MUST show each lesson's label, "Library" or "Mine", and MUST let the learner filter the list by these labels." (specs/004-master-library/spec.md, FR-005)

#### Scenario: Learner with library access
- **WHEN** a learner with library access presses "Luyện nghe" in the menu
- **THEN** the "Thư viện" tab is open with the categories, **AND WHEN** they press "File của tôi"
  **THEN** only their own lessons are shown

#### Scenario: Learner without library access
- **WHEN** a learner without library access presses "Luyện nghe"
- **THEN** their own lessons are shown and there is no "Thư viện" tab

#### Scenario: A lesson moved to the library, without access
- **WHEN** the admin moved a learner's lesson to the library and the learner has no library access
- **THEN** the lesson is still in "File của tôi", with the label "Thư viện" and no delete action

### Requirement: Browse library categories
The "Thư viện" tab SHALL list the library categories in the admin's order, each with its name and
number of ready library lessons. A category without a ready lesson SHALL NOT be shown; ready lessons
without a category SHALL be gathered in "Chưa phân loại", shown last.
Replaces: "A learner who can see the library (FR-004) MUST have a "Thư viện" page, reached from the main navigation, that lists the library categories in the admin's order, each with its name and number of ready library lessons." (specs/004-master-library/spec.md, FR-038a)

#### Scenario: Categories, then "Chưa phân loại"
- **WHEN** "Business English" has 2 ready lessons, "Travel" 1, and 1 ready lesson has no category
- **THEN** the tab shows "Business English — 2 bài", "Travel — 1 bài", "Chưa phân loại — 1 bài"

### Requirement: Lessons of a category as tiles
Opening a category (or "Chưa phân loại") SHALL show its ready library lessons, newest first, as tiles
with a thumbnail and the lesson name only, at most 4 tiles in a row and fewer on a narrow screen.
A YouTube lesson SHALL show its YouTube thumbnail, an audio lesson the shared audio placeholder.
Pressing a tile SHALL open the lesson; the lesson's back link SHALL return to this category. The page
SHALL link back to the category list.
Replaces: "Opening a category (or "Chưa phân loại") MUST show its ready library lessons, newest first, YouTube and audio together, each with title, type, length, confirmed level (or "Level not set") and tags, and an action that opens the lesson for practice" (specs/004-master-library/spec.md, FR-038b)
Replaces: "Library lessons without a category or confirmed level MUST be shown as "Uncategorized" / "Level not set"." (specs/004-master-library/spec.md, FR-036)

#### Scenario: Video and audio tiles
- **WHEN** the learner opens a category with a YouTube lesson and an audio lesson
- **THEN** two tiles are shown with thumbnail and name, without length, level or tags

#### Scenario: Wide screen
- **WHEN** a category has 5 lessons and the window is 1600 px wide
- **THEN** 4 tiles are in the first row and 1 in the second

#### Scenario: Back to the category
- **WHEN** the learner opens a tile and then presses the back link of the lesson page
- **THEN** the same category is shown

### Requirement: Filter a category by level and tags
On the page of a category, the learner SHALL be able to filter its lessons by level and tags; several
filters together SHALL show only lessons that match all of them.
Replaces: "Learners with library access MUST be able to filter the library by category, level and tags; several filters together MUST show only lessons that match all of them." (specs/004-master-library/spec.md, FR-035)

#### Scenario: Level and tag together
- **WHEN** the learner opens "Business English" and chooses level "B1" and tag "interview"
- **THEN** only lessons of that category with both are shown; when there are none, the page shows
  "Không có bài nào khớp bộ lọc."
