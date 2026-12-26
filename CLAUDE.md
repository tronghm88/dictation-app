<!-- SPECKIT START -->
For additional context about technologies to be used, project structure,
shell commands, and other important information, read the current plan:
specs/013-ai-cost-control/plan.md when you work on AI cost control, or
specs/011-writing-exercise/plan.md when you work on the writing exercise (its review part
waits for step 1 of the 013 plan).
(Both are deltas on specs/010-learner-home-page/plan.md, which
is a delta on specs/008-shadowing-practice/plan.md, which
is a delta on specs/007-listening-comprehension/plan.md, which is a delta on
specs/006-worker-continuous-import/plan.md, which is a delta on
specs/005-moderator-lesson-editor/plan.md, which is a delta on
specs/004-master-library/plan.md, which is a delta on
specs/003-sign-up-user-admin/plan.md, specs/002-audio-file-dictation/plan.md
— changed by specs/004-master-library/research.md R14 — and the base plan:
specs/001-youtube-dictation-system/plan.md)
<!-- SPECKIT END -->

## How to make changes (owner rule, 2026-12-26)

- The main folder of the repository stays on `main`. Do not build a feature or a fast change in it.
- Start every new feature (`/speckit-*`) and every fast change (`/speckit-fast`) in its own git
  worktree under `.claude/worktrees/`, on its own branch.
- When the work is done, merge the branch into `main`, then remove the worktree.
