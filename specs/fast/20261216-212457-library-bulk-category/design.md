# Design: Set the category during the audio import, and for many library lessons at once

## Code Context

From codebase-memory-mcp. `trace_path` finds no inbound calls for Nest controller/service methods
(routes are bound by decorators); those callers were confirmed with grep.

| Symbol | depth-1 (will break: update) | depth-2 (should test) | Pattern to follow |
|---|---|---|---|
| `import_audio` (`worker/cli.py`) | `main` | `test_cli.py` | `--dry-run` |
| `Importer.run` / `_RunContext` (`worker/importer.py`) | `import_audio`, `test_importer.Run` | `test_importer.py` | `dry_run` |
| `AudioLessonIn` (`ingest.schema.json`, generated models) | `Importer._process`, `ApiClient.put_audio_lesson`, `AUDIO_INGEST_SCHEMAS` | `ingest-audio.contract.spec.ts`, `test_models.py` | optional `title` of `TranscribeResult` |
| `AudioIngestService.putLesson` | `AudioIngestController.putLesson` | `ingest-audio.spec.ts` | its own transaction |
| `AuditService.record` | all audit callers (new optional argument, none changes) | their integration tests | — |
| `AdminLibraryService` (new `setCategory`) | `AdminLibraryController` (new route) | `library-organise.spec.ts` | `move` (id list, all or nothing), `setMeta` (audit, FK error) |
| `LibraryPage` (`web/src/admin`) | `routes` | `LibraryPage.test.tsx`, e2e `master-library.spec.ts` | checkboxes of `UsersPage` move dialog, `useCategories` |

**Predicted files**:
- Contracts: `packages/contracts/schemas/ingest.schema.json`, `packages/contracts/openapi.yaml`,
  generated `packages/contracts/src/generated/*`
- API: `apps/api/src/ingest/audio-ingest-payloads.ts`, `audio-ingest.service.ts`,
  new `apps/api/src/library/categories.ts`, `apps/api/src/admin/admin-library.controller.ts`,
  `admin-library.service.ts`, `apps/api/src/audit/audit.service.ts`; tests
  `ingest-audio.spec.ts`, `library-organise.spec.ts`
- Worker: `src/worker/cli.py`, `importer.py`, `models/ingest.py` (generated), `README.md`; tests
  `test_cli.py`, `test_importer.py`
- Web: `apps/web/src/admin/LibraryPage.tsx`, `LibraryPage.test.tsx`, `admin.module.css`,
  `apps/web/tests/e2e/master-library.spec.ts`
- Docs: spec 004 (`spec.md`, `contracts/admin-api-delta.md`, `ingest-api-delta.md`, `setup-cli.md`,
  `ui-text.md`), spec 002 `contracts/import-audio-cli.md`, this folder, `.specify/feature.json`

**Risk**: MEDIUM — the ingest contract gets one optional field and the lesson transaction may
create a category. Calls without the field behave as before. No migration.

## Decisions

- **The category name travels with each lesson, and the api finds or creates it in the lesson's
  transaction.** So no empty category is left by a failed run. Rejected: creating it at the start
  of the run.
- **A worker device may create a category.** Only a `serves_library` device reaches this code; the
  operator already trusts it to add lessons. Audit kind `category_add`, no admin id,
  detail `actor: worker` and the device id.
- **Already imported files keep their category** (spec 002 FR-006). The new bulk action covers them.
- **One `library_meta_set` audit row per changed lesson**, not a new kind: the history of one
  lesson stays in one kind, and no enum migration is needed. Rows are written in the transaction.
- **The selection covers the shown page only** (50 lessons; the api allows 100), so the admin
  never changes a lesson they cannot see.

## Follow-ups (not in this change)

- Category filter on the admin library page (for example "only Chưa phân loại").
- Creating a category from the bulk bar; today: `/admin/categories`.
