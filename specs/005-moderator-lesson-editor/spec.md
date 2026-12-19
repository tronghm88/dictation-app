# Feature Specification: Moderators and the Lesson Editor

**Feature Branch**: `005-moderator-lesson-editor`  
**Created**: 2026-12-19  
**Status**: Draft  
**Input**: User description: "I want to build a feature that allow admin assign a user as a
moderator. If a user is a moderator, he can update dictation exercise right on website with a
button. On dictation exercise (both video and audio) the moderator can edit title, level....,
especially the moderator can view reports, fix the transcript timeline, for example, some
sentences are cut incorrectly, some sentences is empty. Ý tôi ở đây là không phải câu
transcript ra sai mà là timeline bị sai, thỉnh thoảng model còn cắt thừa 1 đoạn không có voice,
thi thoảng thì thừa chữ thiếu chữ, hoặc câu quá dài. Tôi muốn moderator có thể tự điều chỉnh lại
timeline được, tách câu được ví dụ câu dài thành câu ngắn, điều chỉnh lại time start time end
cho phù hợp, hoặc xoá đoạn thừa, UI nên thiết kế hợp lý để dễ dàng cho người dùng. Nên tách
biệt 2 section sửa khác nhau, sửa thông tin thông thường, và sửa timeline. Admin mặc định có
quyền sửa."

**Context**: Lessons (YouTube in spec 001, audio in spec 002) are split into sentences
automatically from the recognised words and their timings. The split is sometimes wrong even
when the words are right: a sentence holds a stretch with no voice, a sentence is empty, a
word sits in the wrong sentence (one sentence has an extra word, the next one misses it), or a
sentence is too long to dictate. Learners can already report a wrong answer on a sentence
("Báo đáp án sai", spec 001 FR-029, spec 004), but spec 004 says that a page where the admin
reads these reports and edits library text is a later feature. This feature adds:

1. A **Moderator** role that the admin gives to (or takes from) a learner account.
2. An **"Edit lesson"** button on a library lesson, for moderators and the admin.
3. A lesson editor with **two separate sections**: *Lesson information* (title, CEFR level,
   category, tags) and *Timeline* (split, merge, move words, change start/end, delete
   sentences).
4. A **reports view** where moderators and the admin read the wrong-answer reports of library
   lessons and mark them as resolved.

## Clarifications

### Session 2026-12-19

- Q: Can moderators fix the text of words, or only the timeline? → A: Also the words. In the
  Timeline section a moderator can change, add or remove words of a sentence (no lesson-wide
  find-and-replace). New words get approximate times inside the sentence.
- Q: (analyze U1, 2026-12-19) What happens when an edge is dragged so that a word is cut or falls
  outside the sentence? → A: A warning only; saving is not blocked and no word is moved
  automatically. The moderator edits the sentence's words by hand if needed.
- Q: When do saved changes reach learners? → A: At once, with no approval step. Every save is
  kept in the history, and only the admin can restore an older version.
- Q: Does a moderator need library access to be turned on? → A: No. The Moderator role always
  includes library access: while the role is on, the Library tab is shown and library lessons
  can be practised, whatever the access setting.
- Q: Who can see who reported a wrong answer? → A: Moderators see the reporter's email partly
  hidden (for example `a***@gmail.com`); the admin sees the full email. Learner usernames are
  not part of this feature.
- Q: (analyze, 2026-12-19) What do moderators see for the reporter and for "last saved by", now
  that learners have a name (fast change 20261219-113633-learner-name)? → A: The learner's name;
  "Admin" for the admin. When a learner has no name, the reporter is shown as the partly hidden
  email and the saver as "Moderator". The admin still sees full emails.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Admin makes a learner a moderator (Priority: P1)

On the user management page the admin opens an active learner account and turns on
"Moderator". The learner gets the moderator tools at their next page load, without signing in
again. The admin can turn the role off at any time; the tools disappear at the learner's next
request. The user list shows who is a moderator and can be filtered by it.

**Why this priority**: no one except the admin can fix lessons without this role.

**Independent Test**: with one admin and two active learners, make one learner a moderator,
check that only that learner sees "Edit lesson" on a library lesson, then remove the role and
check that the button and the editor addresses are gone for them.

**Acceptance Scenarios**:

1. **Given** an active learner account, **When** the admin turns on "Moderator" and confirms,
   **Then** the account shows the "Moderator" label in the user list, the change is saved in
   the audit log with the admin and the time, and the learner sees the Library tab even if
   their library access is off.
2. **Given** a moderator signed in on a phone and a laptop, **When** the admin removes the role,
   **Then** on both devices the next page or request no longer shows "Edit lesson" or the
   reports view, and any open editor cannot save ("You no longer have permission to edit
   lessons").
3. **Given** a pending or disabled account, **When** the admin looks at its actions, **Then**
   "Moderator" cannot be turned on.
4. **Given** 3 moderators among 40 learners, **When** the admin filters the user list by
   "Moderator", **Then** exactly those 3 accounts are shown.
5. **Given** a moderator account, **When** the admin disables it, **Then** the account cannot sign
   in as before (spec 003), and the role is kept for when it is enabled again.

---

### User Story 2 - Fix the sentence timeline of a lesson (Priority: P1)

A moderator practising a library lesson notices that sentence 7 starts with two seconds of
music and that sentence 12 is far too long. They press "Edit lesson", open the **Timeline**
section and see all sentences in order. Each row shows the sentence number, its words, its
start and end time and its length, and a time bar of the media around it. Rows with a problem
are marked: empty sentence, long silence inside, very long sentence, or sentences that overlap
or leave a large gap. The moderator can:

- **Play** one sentence exactly as learners will hear it, or play a short stretch before/after
  its edges.
- **Change start and end** by dragging the edges on the time bar, by small steps (±0.1 s), or
  by typing a time. "Set to current play position" puts an edge where the media is now.
- **Split** a sentence by clicking the gap between two words; the two new sentences get their
  times from the word timings.
- **Merge** a sentence with the next one.
- **Move the first or last word** of a sentence to the neighbouring sentence (fixes "extra
  word / missing word").
- **Delete** a sentence (for example one with no voice, or one that is empty).
- **Edit the words** of a sentence: change a misspelled word, add a missing word or remove an
  extra one (for example when a learner reported a wrong answer).
- **Undo / redo** each step, and **discard** all unsaved changes.

Nothing reaches learners until the moderator presses **Save**. Before saving, the editor
checks the whole timeline and lists any blocking problem (for example a sentence whose end is
before its start). After saving, learners get the new sentences the next time they open the
lesson.

**Why this priority**: wrong sentence cuts are the main quality problem the user reported, and
they make a lesson hard or impossible to dictate.

**Independent Test**: on a library lesson with one silent sentence, one too-long sentence and
one sentence with a word that belongs to the next sentence, delete the first, split the second
into two, move the word, save, then open the lesson as a learner and check the sentence count,
each sentence's words and that playback starts and stops at the new times.

**Acceptance Scenarios**:

1. **Given** sentence 12 has 38 words and 21 s, **When** the moderator clicks the gap after word
   17 and saves, **Then** the lesson has one more sentence; the first part has words 1–17 and ends
   at the end time of word 17, the second has words 18–38 and starts at the start time of word
   18, and every later sentence number goes up by one.
2. **Given** sentence 7 starts 2.0 s before its first word, **When** the moderator drags its start
   to the first word and saves, **Then** a learner playing sentence 7 no longer hears the 2 s of
   music.
3. **Given** sentence 15 has no words or only silence, **When** the moderator deletes it and
   saves, **Then** learners no longer see it, and the sentences after it are renumbered.
4. **Given** sentence 20 ends with the word "so" that is spoken at the start of sentence 21,
   **When** the moderator moves "so" to sentence 21 and saves, **Then** sentence 20's expected
   answer no longer contains "so", sentence 21's starts with "so", and both sentences' times
   follow the moved word.
5. **Given** two short sentences 30 and 31 that are one thought, **When** the moderator merges
   them, **Then** one sentence has all the words of both, starts at 30's start and ends at 31's
   end.
6. **Given** unsaved changes, **When** the moderator tries to leave the page, **Then** they are
   asked to save or discard; **When** they press "Undo", **Then** the last step is reverted.
7. **Given** a change that makes a sentence end before it starts, or makes two sentences overlap,
   **When** the moderator presses "Save", **Then** saving is refused and the editor points to the
   sentences that need fixing.
8. **Given** a lesson where a sentence is longer than the long-sentence limit, **When** the
   Timeline section opens, **Then** that row is marked "too long", and the moderator can show
   only marked rows.
9. **Given** sentence 9 has "their" where the speaker says "there" and misses the word "really",
   **When** the moderator changes "their" to "there", adds "really" after it and saves, **Then**
   learners must type the corrected sentence, the sentence start and end do not change, and the
   added word gets a time between its neighbours.

---

### User Story 3 - Edit the lesson information (Priority: P2)

From "Edit lesson", the **Lesson information** section shows the title, CEFR level (with the AI
estimate and its reasons, spec 004), category and tags. The moderator changes any of them and
presses Save. This section is saved on its own; it never touches the timeline, and the
timeline section never touches it.

**Why this priority**: useful and simple, but wrong information hurts learners less than wrong
sentence cuts. The admin can already change category, level and tags from the admin dashboard
(spec 004).

**Independent Test**: change the title, level and one tag of a library lesson, save, and check
that the library tile, the lesson page and the category filter show the new values.

**Acceptance Scenarios**:

1. **Given** a library lesson, **When** the moderator changes the title to "Ted Talk – Habits"
   and the level from B1 to B2 and saves, **Then** the library shows the new title and level,
   and the change is saved in the audit log with the moderator, the old and the new value.
2. **Given** a title that is empty or longer than the title limit, **When** the moderator saves,
   **Then** saving is refused with a clear message and nothing is changed.
3. **Given** unsaved changes in the Lesson information section, **When** the moderator switches
   to the Timeline section, **Then** the changes stay in the form (or the moderator is asked to
   save or discard); they are never saved together with timeline changes by accident.

---

### User Story 4 - Read and resolve wrong-answer reports (Priority: P2)

Moderators and the admin have a **Reports** view that lists open "Báo đáp án sai" reports on
library lessons: lesson, sentence number, the sentence's words, the learner's note (if any),
how many learners reported the same sentence, and the date. Opening a report goes straight to
that sentence in the lesson editor. When the problem is fixed (or is not a real problem), the
moderator marks the report **Resolved** or **Dismissed**, with an optional note. Reports on a
lesson are also shown as a count on its "Edit lesson" button and as a mark on the affected rows
in the Timeline section.

**Why this priority**: reports tell moderators where to look, but the editor is useful without
them.

**Independent Test**: as two learners, report the same sentence of a library lesson; as a
moderator, open the Reports view, check that one row shows "2 reports", open it, fix the
sentence, mark it resolved, and check it leaves the open list.

**Acceptance Scenarios**:

1. **Given** 5 open reports on 3 library lessons, **When** a moderator opens Reports, **Then** 5
   reports are shown, newest first, grouped by sentence, filterable by lesson and by status
   (Open, Resolved, Dismissed). Each report shows the reporter's name (or, when the learner has no
   name, a partly hidden email such as `a***@gmail.com`); the admin sees the full email.
2. **Given** an open report on sentence 12, **When** the moderator clicks it, **Then** the lesson
   editor opens on the Timeline section with sentence 12 selected.
3. **Given** an open report, **When** the moderator marks it "Resolved", **Then** it leaves the
   Open list, and the status, who changed it and when are saved.
4. **Given** a report on a learner's own (non-library) lesson, **When** a moderator opens Reports,
   **Then** that report is not shown (learner lessons stay private, spec 003/004).
5. **Given** sentence 12 is later split or deleted, **When** its reports are shown, **Then** they
   still show the original sentence words and point to the sentence that now covers that time.

---

### User Story 5 - Admin edits lessons without the moderator role (Priority: P2)

The admin always has the same edit rights as a moderator. Because admin accounts sign in only
in the admin dashboard (spec 003), the admin opens the same lesson editor and the same Reports
view from the library list in the admin dashboard.

**Why this priority**: the user asked for it ("Admin mặc định có quyền sửa"); the admin is the
fallback editor while there are no moderators.

**Independent Test**: signed in as admin, open a library lesson from the admin dashboard, edit
the timeline and the information, save, and check the result as a learner.

**Acceptance Scenarios**:

1. **Given** a signed-in admin, **When** they open a library lesson in the admin dashboard,
   **Then** they see "Edit lesson" and the same two sections as a moderator.
2. **Given** a signed-in admin, **When** they open Reports in the admin dashboard, **Then** they
   see the same reports as moderators.

---

### User Story 6 - Learners keep a sensible state after a timeline change (Priority: P3)

When a lesson's sentences change, learners who already practised it are not confused or
blocked. A learner in the middle of the lesson continues at the sentence that now covers the
time where they were. Sentences that did not change keep their completed state. A split,
merged or changed sentence is new and is not completed. Past attempts, minutes, error
statistics and streak days stay as they were.

**Why this priority**: needed for correctness, but it affects few learners while the library
group is small.

**Independent Test**: as a learner, complete sentences 1–10 of a lesson and stop at 11; as a
moderator, split sentence 5 and delete sentence 9; as the learner, reopen the lesson and check
which sentences are completed and where the lesson continues.

**Acceptance Scenarios**:

1. **Given** a learner stopped at sentence 11 and the moderator deleted sentence 9, **When** the
   learner reopens the lesson, **Then** it continues at the same spoken sentence (now number 10).
2. **Given** a learner completed sentence 5 and the moderator split it, **When** the learner
   reopens the lesson, **Then** both new sentences are not completed; unchanged sentences 1–4
   are still completed.
3. **Given** a learner has the lesson open while the moderator saves, **When** the learner moves
   to the next sentence, **Then** they are told "This lesson was updated" and the lesson reloads at
   the matching sentence; the typed text of the current sentence is not kept (spec 001).
4. **Given** a split or merged sentence, **When** learners complete it, **Then** its translation
   and vocabulary are those of the new sentence once preparation has produced them; until then
   the sentence is shown without them (spec 001 FR-013a).

---

### Edge Cases

- Two editors (moderators or the admin) save the same lesson's timeline: the second save is
  refused with "This lesson was changed by <name> at <time>", and their changes are kept in the
  editor so they can reload and redo them. No change is silently lost.
- The moderator deletes every sentence: saving is refused; a lesson needs at least one sentence.
- A split leaves one part with no words: not allowed; split is only possible between two words.
- A sentence edge is dragged beyond the media length or before 0: the edge stops at the limit.
- An edge is moved into the middle of a word, or so that a word is outside the sentence: the
  editor shows a warning on that sentence ("cut word" or "word outside the sentence") and still
  allows saving. Words are never moved automatically; the moderator fixes the sentence by hand
  if needed (edit or remove the word, move it to a neighbour, or drag the edge back).
- Moving a word to a neighbour that was deleted in the same session: not possible; only adjacent
  existing sentences are offered.
- The lesson is removed from the library while a moderator edits it: saving is refused with
  "This lesson no longer exists".
- The moderator role is removed while the editor is open: saving is refused; unsaved work is lost
  (the moderator is told why).
- A lesson that is still being prepared or that failed preparation: "Edit lesson" is not shown.
- A YouTube video that is no longer playable: the editor shows the timeline and still allows
  information edits, but timeline playback shows the same error as the learner page.
- A very long lesson (30 minutes, about 400 sentences): the Timeline section stays usable; rows
  are loaded and scrolled without delay, and "show only marked rows" keeps the list short.
- The moderator types an empty word or a word with only punctuation: the word is not accepted.
- A word edit makes a sentence's words differ from the original recognition: the sentence counts
  as changed (FR-029), and words without a recognition confidence are not shown faded.
- A moderator edits on a phone: the editor is designed for a desktop or laptop screen; on a
  small screen the moderator is told to use a larger screen; the whole editor (both sections)
  is desktop only.

## Requirements *(mandatory)*

### Functional Requirements

**Moderator role**

- **FR-001**: The admin MUST be able to give and remove the Moderator role on any active learner
  account from the user management page; pending and disabled accounts MUST NOT be given the
  role.
- **FR-002**: Each role change MUST be saved in the audit log with the admin, the account, the
  change and the time.
- **FR-003**: A role change MUST take effect at the account's next request on every device,
  without a new sign-in.
- **FR-004**: The user list MUST show a "Moderator" label and MUST allow filtering by it.
- **FR-005**: The system MUST check every edit and report action, not only hide the button:
  only moderators and admins may open the editor, save changes or change a report's status.
- **FR-006**: The Moderator role MUST include library access: while the role is on, the account
  MUST see the Library tab and MUST be able to practise and edit every ready library lesson,
  whatever its library access setting. When the role is removed, library access MUST follow
  the account's own setting again (spec 004); the learner's progress on library lessons is
  kept as for any learner who loses access.
- **FR-007**: Moderators and admins MUST NOT be able to see or edit learners' own lessons, their
  progress, notebooks, statistics or reports (spec 003, spec 004 privacy rules stay).
- **FR-008**: The admin MUST have all moderator rights without holding the role, through the
  admin dashboard.

**Entry and layout**

- **FR-009**: A ready library lesson MUST show an "Edit lesson" button to moderators on the
  lesson page and on its library tile menu, and to the admin on the admin library list, with the
  number of open reports on that lesson.
- **FR-010**: The editor MUST have two separate sections, "Lesson information" and "Timeline",
  each with its own Save and Discard. Saving one section MUST NOT change the other.
- **FR-011**: Leaving the editor or switching section with unsaved changes MUST ask the user to
  save or discard.

**Lesson information**

- **FR-012**: The Lesson information section MUST allow editing the title, CEFR level, category and
  tags, with the same rules as spec 004 (FR-033, FR-034); the AI level estimate and its reasons
  MUST be shown next to the level.
- **FR-013**: The title MUST NOT be empty and MUST NOT be longer than 200 characters.

**Timeline**

- **FR-014**: The Timeline section MUST list all sentences in order with number, words, start,
  end, length, and a visual time bar of the media around the selected sentence with the word
  positions on it.
- **FR-015**: The Timeline section MUST mark rows that need attention: no words; more than 2 s
  without a recognised word inside the sentence or at its edges; longer than the long-sentence
  limit (default 15 s or 25 words, set in configuration); overlap with a neighbour; a gap of more
  than 3 s to the next sentence; open reports. It MUST offer a "show only marked rows" filter.
- **FR-016**: The editor MUST play a sentence with exactly the playback the learner gets (same
  padding rules), and MUST be able to play 2 s before the start or after the end.
- **FR-017**: The moderator MUST be able to change a sentence's start and end by dragging, by
  ±0.1 s steps, by typing a time, or by setting it to the current play position.
- **FR-018**: The moderator MUST be able to split a sentence between any two of its words; each
  part MUST take the new inner edge from the word timings (part 1 ends where its last word
  ends, part 2 starts where its first word starts); the outer edges stay as they were.
- **FR-019**: The moderator MUST be able to merge a sentence with the next one.
- **FR-020**: The moderator MUST be able to move the first word of a sentence to the end of the
  previous sentence, and the last word to the start of the next sentence; the times of both
  sentences MUST follow the moved word.
- **FR-021**: The moderator MUST be able to delete a sentence.
- **FR-022**: Timeline changes MUST be held as a draft in the editor until Save, with undo and
  redo for each step and a "Discard all" action.
- **FR-023**: Save MUST be refused when any sentence ends before or at its start, sentences
  overlap, a sentence falls outside the media length, or no sentence is left; the editor MUST
  point to each problem sentence.
- **FR-024**: The moderator MUST be able to change, add and remove words of one sentence in the
  Timeline section. A changed word keeps its time; an added word gets an approximate time
  between its neighbours inside the sentence; a removed word is no longer expected. Word edits
  MUST NOT change the sentence start and end. A sentence MUST keep at least one word (to remove
  all of it, delete the sentence). Each word MUST be at most 50 characters.
- **FR-024a**: Word edits MUST apply only to the edited sentence; there is no lesson-wide
  find-and-replace in this feature.
- **FR-025**: On save, the system MUST replace the lesson's sentences in one step, so that a
  learner never gets a mix of old and new sentences.
- **FR-026**: On save, the system MUST detect a newer save by someone else and refuse with the
  name and time of that save, keeping the editor's draft.
- **FR-027**: Every saved timeline change MUST be kept in a change history (who, when, number of
  sentences before and after, and a summary such as "split 12, deleted 15"); the previous
  sentence list MUST be kept so the admin can restore it. Only the admin MAY restore an older
  version; a restore is itself a new save (same rules as FR-025, FR-029 to FR-032).
- **FR-028**: After a save, the system MUST queue new translations and vocabulary for sentences
  that are new or whose words changed, and MUST keep them for unchanged sentences. These
  preparation jobs MUST NOT count against any learner's daily quota.

**Effect on learners**

- **FR-029**: An unchanged sentence (same words, start and end) MUST keep each learner's completed
  state and attempts; a new, split, merged or changed sentence MUST start as not completed.
- **FR-030**: Each learner's current position MUST move to the new sentence that covers the start
  time of their old current sentence.
- **FR-031**: Past attempts, minutes, error statistics, notebook entries and streak days MUST NOT
  be changed by a timeline save.
- **FR-032**: A learner who has the lesson open during a save MUST be told the lesson was updated
  at their next sentence change, and the lesson MUST reload at the matching sentence.

**Reports**

- **FR-033**: Moderators and the admin MUST have a Reports view listing wrong-answer reports on
  library lessons, with lesson, sentence number, sentence words at the time of the report,
  learner note, number of reports on the same sentence, and date; filterable by status and by
  lesson; newest first.
- **FR-034**: The Reports view MUST show moderators the reporting learner's name. When the
  learner has no name, it MUST show the email partly hidden: only the first character of the part
  before "@", then "***", then "@" and the domain (for example `a***@gmail.com`), whatever the
  length of that part. The admin MUST see the full email (and the name).
  Moderators MUST NOT be able to get a full email or a user id from any page or response.
- **FR-034a**: The editor MUST show who saved the timeline last: to moderators the moderator's
  name ("Moderator" when there is no name) or "Admin"; to the admin the full email or "Admin".
- **FR-035**: Opening a report MUST open the lesson editor on the Timeline section with the
  reported sentence selected (or the sentence that now covers its time).
- **FR-036**: A moderator or admin MUST be able to set a report to Resolved or Dismissed, with an
  optional note, and to reopen it; status changes MUST record who and when.
- **FR-037**: Reports on learners' own lessons MUST NOT appear in the Reports view. This includes
  reports a learner made on their own lesson before the admin moved it to the library; only
  reports made while the lesson was a library lesson appear.

### Key Entities

- **Moderator role**: a flag on a learner account, given and removed by the admin; with its
  change history in the audit log.
- **Lesson information**: title, CEFR level, category and tags of a library lesson (spec 004),
  now editable by moderators.
- **Sentence**: a part of a lesson with order, start, end and its words (recognised words, or
  words corrected or added by a moderator, each with a time); its translation and vocabulary
  belong to it.
- **Timeline version**: a saved list of sentences for a lesson, with who saved it, when and a
  change summary; the latest one is what learners use; older ones can be restored by the admin.
- **Wrong-answer report**: a learner's report on a sentence (spec 001), now with a status (Open,
  Resolved, Dismissed), the sentence words and time at report time, and who changed the status
  and when.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A moderator can split one too-long sentence, or trim one silent edge, and save it in
  under 30 seconds after opening the Timeline section.
- **SC-002**: A moderator can fix a 10-minute lesson with 5 bad sentences in under 10 minutes.
- **SC-003**: 100% of timeline saves either apply completely or not at all; no learner ever gets a
  mix of old and new sentences.
- **SC-004**: 0 attempts by a non-moderator, non-admin account to open the editor, save, or read
  reports succeed.
- **SC-005**: After a save, learners' unchanged sentences keep 100% of their completed states, and
  no past statistics change.
- **SC-006**: In a test with 5 moderators, at least 4 of them complete a split, a trim and a
  delete on the first try without help.
- **SC-007**: The Timeline section of a 30-minute lesson (about 400 sentences) opens in under 2 s
  and scrolls without visible delay on a normal laptop.
- **SC-008**: Every open report on a library lesson can be reached from the Reports view in at most
  2 clicks, and the reported sentence is selected in the editor.

## Assumptions

- **Scope**: only library lessons (spec 004) can be edited. Learners' own lessons stay private
  and keep the learner's own correction action (spec 001 FR-030).
- **Word text**: moderators can correct the words of a sentence (Clarification 2026-12-19). This
  is the "admin text editor" that spec 004 left for later, limited to one sentence at a time.
  Learners still cannot change the text of library sentences; they report it instead.
- **Publishing**: Save publishes at once to all learners, with no draft or approval step
  (Clarification 2026-12-19). The change history and the admin's restore action (FR-027) are
  the safety net.
- The role is given only to learner accounts; a moderator still practises like any learner.
- A moderator always has library access through the role (FR-006); the admin's library access
  setting for that account is not changed by giving or removing the role.
- The editor is built for desktop and laptop screens; the mobile app is not changed.
- The long-sentence limit (15 s or 25 words), silence threshold (2 s) and gap threshold (3 s) are
  defaults in configuration and can be tuned.
- New translations and vocabulary for changed sentences use the existing worker and its job cap
  (spec 004).
- Moderators see the reporter's name, or a partly hidden email when there is no name; the
  admin sees the full email (FR-034). This tells moderators who reported; the owner accepted it.
- **Dependency**: learner names come from the fast change `20261219-113633-learner-name`
  (`users.display_name`, 1–30 characters, optional for old accounts). It must be merged before
  this feature's reports work (US4) is built.
- Dependencies: spec 001 (sentences, word timings, reports), spec 002 (audio lessons), spec 003
  (admin dashboard, user management, audit log), spec 004 (library, category, level, tags).
