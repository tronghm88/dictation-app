# Spec Delta: learner-lesson-categories

## ADDED Requirements

### Requirement: Manage own categories
The system SHALL let a signed-in learner add, rename and delete their own categories from "File
của tôi". A name SHALL be 1 to 60 characters after trimming spaces at both ends, and SHALL be
unique for that learner without regard to letter case. A learner SHALL have at most 50
categories. Categories SHALL be listed in the order they were created.

#### Scenario: Add and rename
- **WHEN** the learner adds "Work" and then renames it to "Job"
- **THEN** "Job" is listed, and lessons that were in "Work" are in "Job"

#### Scenario: Duplicate or empty name
- **WHEN** the learner has "Work" and adds " work ", or adds a name that is empty or longer than 60 characters
- **THEN** nothing is saved and the reason is shown

#### Scenario: Limit
- **WHEN** the learner has 50 categories and adds one more
- **THEN** it is refused with the reason

#### Scenario: Delete keeps the lessons
- **WHEN** the learner deletes a category that has 2 lessons and confirms
- **THEN** the category is gone and the 2 lessons are still listed, without a category

### Requirement: Categories are private
The system SHALL show and change a category only for the learner who created it. Another
learner's category or lesson SHALL be answered as "not found".

#### Scenario: Someone else's category
- **WHEN** learner B lists categories, or renames, deletes or uses learner A's category
- **THEN** B does not see it, and each change is answered "not found" and changes nothing

#### Scenario: Someone else's lesson
- **WHEN** learner B sets a category on learner A's lesson or on a library lesson
- **THEN** it is answered "not found" and nothing changes

### Requirement: Move an own lesson between categories
The system SHALL let the learner put an own lesson, in any status, into one of their categories
or remove it from its category. A lesson SHALL have at most one category.

#### Scenario: Move
- **WHEN** the learner chooses "Travel" on a lesson that is in "Work"
- **THEN** the lesson is in "Travel" only, also after a reload

#### Scenario: Lesson moved to the library
- **WHEN** the admin moves a learner's lesson to the library
- **THEN** the lesson no longer has the learner's category, also if it is later returned to the learner

### Requirement: Choose a category when adding a lesson
The add-lesson modal SHALL offer the learner's categories, for a YouTube link and for an audio
file. The choice SHALL be optional and start on the category that is currently shown. Choosing
a category SHALL NOT change the daily quota or any limit.

#### Scenario: Add into a category
- **WHEN** the learner adds a YouTube link or an audio file with "Work" chosen
- **THEN** the new lesson is in "Work"

#### Scenario: Video the learner already has
- **WHEN** the learner adds a YouTube link they already have, with "Travel" chosen
- **THEN** that lesson is moved to "Travel" and no new lesson is made

#### Scenario: Category cannot be set
- **WHEN** the lesson was added but its category could not be saved
- **THEN** the lesson stays in the list and the learner is told to choose the category on the lesson

### Requirement: Filter "My files" by category
When the learner has at least one category, "File của tôi" SHALL offer "Tất cả", each category
and "Chưa phân loại", each with its number of lessons, and SHALL show only the lessons of the
chosen entry. Returning from a lesson SHALL keep the chosen entry. With no category, the page
SHALL look as before, plus the action that opens category management.

#### Scenario: Filter
- **WHEN** the learner chooses "Work"
- **THEN** only the lessons in "Work" are shown

#### Scenario: Empty category
- **WHEN** the chosen category has no lesson
- **THEN** "Chủ đề này chưa có bài nào." is shown

#### Scenario: Back from a lesson
- **WHEN** the learner opens a lesson from "Work" and uses the back link
- **THEN** "File của tôi" shows "Work"

## MODIFIED Requirements

### Requirement: Categories and tags on own lessons
Learners' own lessons MUST NOT have library categories or tags. They MAY have one of the
learner's own categories.
Replaces: "Learners' own lessons MUST NOT have categories or tags." (specs/004-master-library/spec.md, FR-038)

#### Scenario: Library data stays library-only
- **WHEN** an own lesson is in one of the learner's categories
- **THEN** it still has no library category, level filter value or tags, and it does not appear in the library
