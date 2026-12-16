# Spec Delta: library-discovery

Owning spec: `specs/004-master-library/spec.md`, User Story 6 (and FR-004 for access).

## ADDED Requirements

### Requirement: Browse library categories
A learner who can see the library (library switch on and access given, FR-004) SHALL have a
"Thư viện" page, reached from the main navigation, that lists the library categories in the
admin's order. Each category SHALL show its name and the number of ready library lessons in it
("{n} bài"). A category with no ready library lesson SHALL NOT be shown. When ready library
lessons without a category exist, a "Chưa phân loại" entry with their number SHALL be shown after
the categories.

#### Scenario: Categories with counts in the admin's order
- **WHEN** the admin's categories are "Business English" (first) with 2 ready lessons and
  "Travel" (second) with 1 ready lesson, and a learner with library access opens "Thư viện"
- **THEN** the page shows "Business English — 2 bài" before "Travel — 1 bài"

#### Scenario: A category with no ready lesson is hidden
- **WHEN** a category has only a lesson that is still being prepared, or no lesson at all
- **THEN** the category is not shown on the learner's "Thư viện" page

#### Scenario: Lessons without a category
- **WHEN** 1 ready library lesson has no category
- **THEN** the page shows "Chưa phân loại — 1 bài" after the categories

#### Scenario: Empty library
- **WHEN** the learner can see the library but it has no ready lesson
- **THEN** the page shows "Thư viện chưa có bài nào."

### Requirement: Choose a lesson in a category
Opening a category (or "Chưa phân loại") SHALL show the ready library lessons of that category,
newest first, YouTube videos and audio files together. Each lesson SHALL show its title, its type
("Video" or "Audio"), its length, its confirmed level (or "Chưa có trình độ") and its tags, and a
"Mở bài học" action that opens the lesson for dictation practice. The page SHALL have a way back
to the category list.

#### Scenario: Open a category and practise a lesson
- **WHEN** the learner opens "Business English", which has one ready YouTube lesson and one ready
  audio lesson
- **THEN** both are listed with their type, length, level and tags, **AND WHEN** the learner
  presses "Mở bài học" on the audio lesson **THEN** its practice page opens

#### Scenario: A category with no lessons left
- **WHEN** the learner opens a category that has no ready library lesson (for example all were
  removed after the list was loaded)
- **THEN** the page shows "Chủ đề này chưa có bài nào." and the link back to "Thư viện"

### Requirement: Library discovery only for learners who can see the library
The "Thư viện" navigation item SHALL be shown only to a learner who can see the library. For any
other learner the category list SHALL answer "not found" (404), and opening the "Thư viện" page
address directly SHALL show "Thư viện chưa mở cho tài khoản của bạn." and no category or lesson.

#### Scenario: Learner without access
- **WHEN** a learner without library access (or any learner while the library switch is off)
  opens the app
- **THEN** there is no "Thư viện" navigation item, **AND WHEN** they open `/library` directly
  **THEN** they see "Thư viện chưa mở cho tài khoản của bạn."

### Requirement: Learners see only ready library lessons
In a learner's lesson lists (the lesson list and the library pages), a library lesson SHALL be
shown only when it is ready. Library lessons that are waiting, being prepared or failed SHALL NOT
be shown to learners, and their queue position and error SHALL NOT be sent to learners. A
learner's own lessons SHALL still be shown in every status.

#### Scenario: A library lesson being prepared
- **WHEN** the admin adds a YouTube link to the library and it is waiting or being prepared
- **THEN** no learner sees it in any list, **AND WHEN** it becomes ready **THEN** learners with
  access see it

#### Scenario: A failed library lesson
- **WHEN** a library lesson fails during preparation
- **THEN** learners do not see it; the admin still sees it on the admin library page
