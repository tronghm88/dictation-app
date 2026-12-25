# feat: learners' own lesson categories (fast 20261226-062710)

Learners can create their own categories on "File của tôi", add a lesson into one, move lessons
between them and filter by them.

## Requirements

Full text: `specs/learner-lesson-categories/spec.md` in this folder.

- **Manage own categories** — add, rename, delete; 1–60 characters, unique per learner without
  letter case, at most 50; deleting keeps the lessons.
- **Categories are private** — another learner's category or lesson is "not found".
- **Move an own lesson between categories** — any status, at most one category; a move to the
  library clears it.
- **Choose a category when adding a lesson** — YouTube link or audio file; no quota change.
- **Filter "My files" by category** — with counts; the back link keeps the choice.
- **Changed (FR-038)** — was: "Learners' own lessons MUST NOT have categories or tags."

## Please confirm (assumptions, not decided by the request)

1. Only own lessons are organised, not library lessons.
2. One category per lesson.
3. Deleting a category keeps its lessons.
4. No playlist or bulk import for learners.
5. Limit of 50 categories.

## Tests (red → green)

- `apps/api/test/integration/my-categories.spec.ts` (9)
- `apps/web/src/features/videos/MyCategories.test.tsx` (9)
- `apps/web/tests/e2e/my-categories.spec.ts` (1, `@fast-20261226-062710`)

Totals: API 1591, web 827, e2e 38, grading 243, timeline 79 passed; typecheck, lint, web build OK.

## Deploy

- Migration `20261226120000_learner_categories` (additive, no backfill). Run `prisma migrate deploy`
  before the new api. On a local database that already has the shadowing migration, do **not**
  use `prisma migrate dev` and do not accept a reset.

## Review focus

- Owner scoping in `apps/api/src/videos/my-categories.service.ts`.
- Merge conflicts to expect with `008-shadowing-practice`: `VideoListPage.tsx`, `schema.prisma`,
  `openapi.yaml`, `public-api.ts` (regenerate it).

## Known limits (follow-ups)

- No reordering, no bulk move, no categories for library lessons.
- If the category list cannot be loaded, the management window shows it as empty.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_01SDh6xbSk2pmL4pwfiEMsvY
