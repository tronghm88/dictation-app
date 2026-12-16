# Tasks: Set the category during the audio import, and for many library lessons at once

## 1. Red

- [x] 1.1 Failing worker tests for "Category parameter of the folder import": `apps/worker/tests/test_cli.py`, `test_importer.py`
- [x] 1.2 Failing api integration tests for the same requirement: `apps/api/test/integration/ingest-audio.spec.ts`
- [x] 1.3 Failing api integration tests for "Set the category of many library lessons at once": `apps/api/test/integration/library-organise.spec.ts`
- [x] 1.4 Failing component tests for the same requirement: `apps/web/src/admin/LibraryPage.test.tsx`
- [x] 1.5 e2e scenario tagged `@fast-20261216-212457`: `apps/web/tests/e2e/master-library.spec.ts`

## 2. Build

- [x] 2.1 Contracts: `AudioLessonIn.category`, `PUT /admin/library/category`; regenerate types and worker models; `gen_models.py --check` passes
- [x] 2.2 API ingest: find or create the category in the lesson transaction, audit; 1.2 passes
- [x] 2.3 API admin: `setCategory`; 1.3 passes
- [x] 2.4 Worker: `--category`; 1.1 passes
- [x] 2.5 Web: selection and bulk bar on `LibraryPage`; 1.4 and 1.5 pass

## 3. Verify

- [x] 3.1 Full suites green: api unit + integration, worker, web; lint and typecheck clean
- [x] 3.2 e2e `master-library.spec.ts` green
- [x] 3.3 `detect_changes` inside design.md's Predicted files; justify or revert anything else

## 4. Writeback

- [x] 4.1 Spec 004 (US6 scenarios, new FRs, contracts) and spec 002 `import-audio-cli.md`, dated and citing #20261216-212457
- [x] 4.2 Owning `test-cases.md` — N/A: specs 002 and 004 have none
- [x] 4.3 Re-read the owning specs: nothing asserts the old behaviour

## 5. Close

- [x] 5.1 `/speckit-execute-tests --story 004` — not run: no `test-cases.md` and no tracker story
- [x] 5.2 Merge request — replaced by a direct merge to `main`, approved by the user
- [x] 5.3 Propose moving the work item to Resolved — N/A: no tracker item

## Evidence

### Red (before the production code, 2026-12-16)

- Worker: 6 failed. The parameter did not exist: `SystemExit: 2` (unknown argument) and
  `TypeError: Importer.run() got an unexpected keyword argument 'category'`.
  `test_without_a_category_the_body_has_no_category_field` passed at once; kept as a guard.
- `ingest-audio.spec.ts`: 4 failed, for example `Expected: "audio_not_uploaded"`,
  `Received: "validation_error"` (unknown field refused).
- `library-organise.spec.ts`: 3 failed, `Expected: 200`, `Received: 404` (no route). The first red
  run of the "sets the category" test was not valid: its audio fixture had no `audioKey` (check
  constraint). After the fixture was corrected, it was run again with the old controller and failed
  on the assertion above.
- `LibraryPage.test.tsx`: 6 failed, `Unable to find … role "checkbox" and name "Chọn Unit 3"`.
- e2e `@fast-20261216-212457`: failed, `waiting for getByRole('checkbox', { name: 'Chọn City life' })`.

### Green

- API: unit + contract 400 passed; integration 52 suites, 555 passed; lint and `tsc` clean
- Worker: 391 passed; ruff clean; generated models up to date
- Web: 38 files, 445 passed; lint and `tsc` clean; e2e `master-library.spec.ts` 7 passed
- Not run: a real import with the AI models against a running api

### detect_changes vs prediction

Inside the prediction, plus `apps/api/src/ingest/ingest.module.ts` (imports `AuditModule`, needed
to write the audit row). `admin.module.css` was predicted but not changed.
`apps/api/.env.example` was already changed before this work and is not part of it.

### Merge request

No merge request: on 2026-12-16 the user approved a push of the branch and a direct merge to `main`.

**Title**: feat(004): category for the audio import and for many library lessons (fast 20261216-212457)

**Requirements** (`specs/library-categories/spec.md`; spec 004 US6 scenarios 12–14, FR-038e, FR-038f):
- Category parameter of the folder import — `--category "<name>"`, created when new, already
  imported files unchanged.
- Set the category of many library lessons at once — select on the admin library page, all or
  nothing, levels and tags unchanged, audited per lesson.

**Red → green**: worker 6, api integration 7, web 6, e2e 1.

**Risk**: MEDIUM — one optional field in the ingest contract. Deploy the api before using `--category`.

Please review the spec files and the code together; this merge request is the one approval.
