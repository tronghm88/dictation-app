# Proposal: Learners' own lesson categories

## Fast change

- **Work item**: #20261226-062710 (no tracker ID) — "i want to allow learn also can create categories for them self and import video to categories, or organise their video as well" · requested by the product owner
- **Branch**: `fast/20261226-062710-learner-lesson-categories` (worktree from `main`)
- **Owning spec**: `specs/004-master-library/spec.md` — found by searching the specs for "categor": FR-038 forbids categories on learners' own lessons, FR-038g/h own "My files" and the add modal.

> The person who ran `/speckit-fast` chose this flow. These files are the contract the merge
> request is reviewed against, with the tests and the code; the merge request is the one approval.

## Why

Today only the admin can organise lessons (library categories). The requester wants learners to
create their own categories, add videos into them, and organise the videos they already have.

## What Changes

- A learner can add, rename and delete their own categories on "File của tôi".
- When adding a lesson (YouTube link or audio file) the learner can choose a category.
- A learner can move an own lesson to another category, or to none.
- "File của tôi" can be filtered by category.
- **BREAKING (spec)**: FR-038 changes. Own lessons may now have one category. Tags stay library-only.

## Assumptions (TECHVIFY, please confirm at review)

The request does not decide these. The simplest option that matches the library was taken:

1. Only the learner's **own** lessons are organised; library lessons keep the admin's categories.
2. A lesson has **at most one** category (same as the library, FR-033).
3. Deleting a category **keeps its lessons**; they become uncategorised.
4. "Import video to a category" means adding one YouTube link or one audio file. There is **no
   playlist or bulk import** for learners (it would break the daily quota, FR-020).
5. A learner has at most **50** categories.
6. Categories are private: no other learner and no admin page shows them.

## Capabilities

- `learner-lesson-categories`: own categories, choosing one when adding, moving and filtering.

## Impact

API: new table `learner_categories`, column `videos.learner_category_id` (migration), new routes
under `/me/categories`, `PUT /videos/{id}/category`, `Video.myCategoryId`. Web: "File của tôi".
The admin "move to library" action clears the learner's category. No new dependency.

**Not in this change (follow-ups)**: reorder categories, move many lessons at once, categories
for library lessons.
