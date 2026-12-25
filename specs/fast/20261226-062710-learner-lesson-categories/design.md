# Design: Learners' own lesson categories

## Code Context

| Symbol | depth-1 (will break: update) | depth-2 (should test) | Pattern to follow |
|---|---|---|---|
| `toVideoDto` (videos.service) | `VideosController.add/list`, `AudioUploadController.receive`, `LessonsService` | lesson page, lists | add one field only |
| Prisma `Video` | every `video` query; `admin-library.service` move (owner changes) | admin library, suggestions | `categoryId` relation |
| `AdminCategoriesService` | none (not changed) | — | name cleaning, 409 `category_exists` |
| `VideoListPage` | routes | `ListeningLayout` | own tiles, `Modal` |
| `AddLessonModal` | `VideoListPage` only (trace_path) | — | existing forms |
| `userScoped` | — | — | every learner query |

**Predicted files**:
- `apps/api/prisma/schema.prisma`, `apps/api/prisma/migrations/20261226120000_learner_categories/migration.sql`
- `apps/api/src/videos/{my-categories.service.ts,my-categories.controller.ts,videos.module.ts,videos.service.ts}`
- `apps/api/src/admin/admin-library.service.ts`
- `apps/api/test/integration/my-categories.spec.ts`
- `packages/contracts/openapi.yaml`, `packages/contracts/src/generated/public-api.ts`
- `apps/web/src/api/{types.ts,index.ts}`
- `apps/web/src/features/videos/{VideoListPage.tsx,AddVideoPage.tsx,MyCategoriesModal.tsx,myCategories.ts,videos.module.css,MyCategories.test.tsx}`
- `apps/web/tests/e2e/my-categories.spec.ts`
- `specs/004-master-library/{spec.md,test-cases.md}`, this folder, `.specify/feature.json`

**Risk**: MEDIUM — new table and column on `videos` (additive, nullable, no backfill); new
learner routes that must be scoped to the owner.

**Merge note**: `008-shadowing-practice` (not committed yet) also edits `VideoListPage.tsx`,
`schema.prisma`, `openapi.yaml` and `public-api.ts`. Expect small conflicts; regenerate
`public-api.ts` after merging.

## Decisions

- **Separate table `learner_categories`**, not `library_categories` with an owner column: the
  admin queries stay unchanged and private names can never appear in the library.
- **One nullable column** `videos.learner_category_id` (`ON DELETE SET NULL`), not a join table:
  one category per lesson.
- **The web adds the lesson, then sets the category** (`PUT /videos/{id}/category`).
  `POST /videos` and the multipart upload stay unchanged. Rejected: a new field on both, which
  touches the upload parser and the quota transaction. Cost: two calls; if the second fails the
  lesson is uncategorised and the learner is told.
- **Counts and filtering in the browser**: `GET /videos` already returns the whole list.
- The chosen entry is in the URL (`/videos?category=<id>|none`), so the back link keeps it.
