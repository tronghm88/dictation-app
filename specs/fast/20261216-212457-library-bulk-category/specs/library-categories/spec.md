# Spec Delta: library-categories

Owning spec: `specs/004-master-library/spec.md`, User Story 6 (and FR-007 for the folder import).

## ADDED Requirements

### Requirement: Category parameter of the folder import
`worker import-audio` SHALL accept an optional `--category "<name>"`. Every lesson the run adds to
the library SHALL get this category. The name SHALL be compared like the admin's category names
(without letter case, spaces at both ends removed). When no category has this name, it SHALL be
created at the end of the admin's list, together with the first lesson that is stored; a run that
adds no lesson SHALL NOT create a category. The creation SHALL be saved in the audit log. Files
that are skipped as "already imported" SHALL NOT be changed (spec 002 FR-006). Without the option
the lessons have no category, as before.

#### Scenario: New category
- **WHEN** the operator runs `worker import-audio <folder> --category "Business"`, there is no
  such category, and two files are imported
- **THEN** the category "Business" exists once, last in the list, and both lessons have it

#### Scenario: Existing category in another letter case
- **WHEN** the category "Business" exists and the operator imports with `--category " business "`
- **THEN** the new lessons are in "Business" and no second category is created

#### Scenario: A file that is already in the library
- **WHEN** a file in the folder is already a library lesson
- **THEN** it is "skipped: already imported" and its category stays as it was

#### Scenario: Dry run
- **WHEN** the operator adds `--dry-run`
- **THEN** the output names the category, and no lesson and no category is created

#### Scenario: Name that is not allowed
- **WHEN** the name is empty or longer than 60 characters
- **THEN** the command stops with exit code 2 and a message, before any file is read

### Requirement: Set the category of many library lessons at once
On the admin library page the admin SHALL be able to select several lessons of the shown page,
YouTube videos and audio files together, or all of them, and set one existing category, or
"Chưa phân loại" (no category), for all selected lessons in one step. Levels and tags SHALL NOT
change. The change SHALL be all or nothing: when a selected lesson is no longer in the library or
the category no longer exists, nothing is changed and the admin is told. Each lesson whose
category changed SHALL have one audit row. The selection is cleared after a successful change and
when the admin opens another page of the list.

#### Scenario: A YouTube video and an audio file
- **WHEN** the admin selects one YouTube lesson and one audio lesson, chooses "Business" and
  presses "Đặt chủ đề cho 2 bài"
- **THEN** both lessons show "Business" in the list and their level and tags are unchanged

#### Scenario: Remove the category
- **WHEN** the admin selects lessons and chooses "Chưa phân loại"
- **THEN** the lessons have no category

#### Scenario: Select all on this page
- **WHEN** the admin ticks "Chọn tất cả bài trong trang này"
- **THEN** every lesson on the shown page is selected; ticking it again selects none

#### Scenario: A selected lesson was removed meanwhile
- **WHEN** one of the selected lessons was removed from the library before the admin presses the button
- **THEN** no lesson is changed and the admin sees a message and a fresh list
