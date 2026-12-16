# Proposal: Set the category during the audio import, and for many library lessons at once

## Fast change

- **Work item**: #20261216-212457 — "i want to set category when i execute worker to import audio files by using parameter, the category will be created if it is new. by the way, as an admin i want to select many audio files and video to set category for them." · requested inline in `/speckit-fast` (no tracker item)
- **Branch**: `fast/20261216-212457-library-bulk-category`
- **Owning spec**: `specs/004-master-library/spec.md` — User Story 6 (FR-032, FR-033, FR-037) and FR-007 (folder import into the library). The command's contract is `specs/002-audio-file-dictation/contracts/import-audio-cli.md`. Found from the code (`importer.py`, `admin-library.service.ts`), which cites these. The create script does not resolve `004-master-library` as an owner; it was set by hand.

> The person who ran `/speckit-fast` chose this flow. These files are the contract the merge
> request is reviewed against, with the tests and the code; the merge request is the one approval.

## Why

In the requester's words, above. The request gives no further reason. Today an imported audio
lesson never has a category, and the admin can set one only by opening each lesson.

## What Changes

- **`worker import-audio <folder> --category "<name>"`** (optional): every lesson this run adds
  gets the category. An unknown name is created, at the end of the list. Without the option
  nothing changes.
- **Admin library page**: a checkbox per lesson (YouTube and audio), "select all on this page", a
  category list and one button that sets the category of all selected lessons.
- **Ingest API**: `PUT /api/ingest/audio-lessons/{sha256}` accepts an optional `category` name.
- **Admin API (new)**: `PUT /api/admin/library/category` `{ videoIds, categoryId }`.

No breaking change. An api without this change refuses the new field, so the api is updated
before `--category` is used.

## Capabilities

- `library-categories`: added — category parameter of the folder import; category for many lessons.

## Impact

- Worker: `cli.py`, `importer.py`, generated models. API: ingest and admin library services, audit
  details. Contracts: `ingest.schema.json`, `openapi.yaml`. Web: admin `LibraryPage`.
- No database migration. No new dependency.
