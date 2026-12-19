# Security review: moderator and lesson-editor surface (T086)

**Feature**: 005-moderator-lesson-editor · **Commit reviewed**: `c2913fe` · **Date**: 2026-12-19
**Method**: read-only code review against constitution v6.0.0 (Principles I, III), spec FR-001–FR-008,
FR-033–FR-037, FR-034a, research R1, R2, R4, R9 and `contracts/editor-api.md`. No code was run,
no live system was called, no `.env*` or secret file was read.

## Checklist

| # | Area | Result | Notes |
|---|---|---|---|
| 1a | Role check on every moderator route | PASS | `ModerationController` and `ModerationReportsController` both use `@UseGuards(JwtAuthGuard, ModeratorGuard)` at class level (`moderation.controller.ts:20`, `moderation-reports.controller.ts:18`). |
| 1b | Role check on every admin editor/report route | PASS | `AdminEditorController`, `AdminReportsController` use `AdminSessionGuard` at class level (`admin-editor.controller.ts:36,100`); `PUT /admin/users/{id}/moderator` is behind the class guard of `admin-users.controller.ts:61`. |
| 1c | Role read fresh per request | PASS | `ModeratorGuard` → `loadViewer` reads `kind/status/is_moderator` from the DB on every call (`lesson-access.ts:58-70`); `/me/role` the same. The JWT carries only the user id. |
| 1d | Disabled / pending / deleted accounts refused | PASS | `isModerator = learner && status === 'active' && is_moderator` (`lesson-access.ts:68`); a missing row gives `false` → `403 not_moderator`. Role can only be turned on for an active learner (`admin-users.service.ts:292-295`). See L4 for re-enable. |
| 1e | Library-off behaviour | PASS | Guard answers `404` before any DB read when `LIBRARY_ENABLED=false` (`moderator.guard.ts:28-30`); `/me/role` answers `false`; `openReportsForModerator` returns `null`; admin routes keep working (by design, R2). |
| 1f | Moderator routes refuse the admin cookie; admin routes refuse a learner token | PASS | `JwtAuthGuard` reads only `Authorization: Bearer`; `AdminSessionGuard` reads only the `admin_session` cookie (path `/api/admin`, `SameSite=Strict`, `HttpOnly`). |
| 2a | No full email / user id in moderator report DTOs | PASS (L1 fixed) | `toReportDto` returns `reporterLabel` only for moderators (`reports.service.ts:306-318`); `REPORT_SELECT` never selects `user_id`. Admin adds `reporterName`/`reporterEmail` only when `viewer === 'admin'`. |
| 2b | No email / user id in `savedBy` (load, history, 409) | PASS | `savedByLabel` returns name / "Moderator" / "Admin" for moderators (`email.ts:49-54`); the saver ids are never put in a DTO (`editor-data.ts:95-121`, `lesson-editor.service.ts:261-290`, `timeline-writer.ts:224-233`). |
| 2c | No typed answers or practice data in moderator responses | PASS | Editor and report DTOs (`editor-types.ts`, `reports.service.ts:45-92`) contain lesson content, report note and status only. No attempt, progress or notebook table is read in `lesson-editor/*`. |
| 2d | Admin-only fields only on admin routes | PASS | `restore` exists only on the admin controller; admin report fields gated on the `viewer` argument, which is a literal set by each controller. |
| 2e | Web side: no extra data kept or shown | PASS | No `dangerouslySetInnerHTML`, `localStorage`, `console.*` in `features/lesson-editor/*`, `admin/adminEditorApi.ts`, `app/role.ts`; path parts are `encodeURIComponent`-ed; role refetched on focus. |
| 3 | Word timings only on editor routes | PASS | Learner `toLessonSegment` (`lessons.service.ts:283-299`) has no `words`; timings only in `editorSentences` (editor load/save). History returns summaries, not snapshots. |
| 4a | Editor queries limited to library lessons (IDOR on `videoId`) | PASS | `editableLessonWhere` = `id, user_id = library, removed_at IS NULL, status = 'ready'` for load/history/audio; the `FOR UPDATE` lock rows re-check the same (`lesson-editor.service.ts:165-169`, `timeline-writer.ts:139-142`). Non-UUID ids → 404 before SQL. |
| 4b | Report queries limited to library lessons (IDOR on `reportId`) | PARTIAL → fixed (M1) | `setStatus` scopes by `video.user_id = library` (`reports.service.ts:259-262`); list/count join `videos` on the library account. **But** see M1: reports written while a moved lesson was still the learner's own lesson are listed. |
| 4c | Client-sent sentence ids cannot reach other lessons | PASS | `diffTimelines` maps client ids only to `before` rows of this lesson; retire/park/insert use ids from `before` or fresh `uuidv7()`, and `parkKeptRows` also filters `video_id` (`timeline-writer.ts:275-287`). |
| 5a | Timeline body: size, counts, word rules | PASS (see L2, L3) | 2 MB parser; `maxItems` 2000 sentences / 200 words per sentence; 20,000 words total; `additionalProperties: false`; word ≤ 50 code points, no whitespace, not punctuation-only for new words; times checked against media length; client `score` is ignored (`withStoredScores`). |
| 5b | Info body (title, tags, category) | PASS | Schema bounds raw input; trimmed title 1–200; `normaliseTags`; unknown category → 404; `additionalProperties: false` (no mass assignment: only the 4 fields are written). |
| 5c | Report status note | PASS | `maxLength: 500` in schema plus a DB `CHECK (char_length(status_note) <= 500)`; trimmed; `additionalProperties: false`. |
| 5d | Raw SQL injection | PASS | All `$queryRaw`/`$executeRaw` use tagged templates with bound parameters; the only `Prisma.raw` is an alias checked by `^[a-z_][a-z0-9_]*$` (`lesson-access.ts:83-88`); `Prisma.empty`/`Prisma.sql` fragments only. |
| 6a | Save / restore atomicity and version check | PASS | One transaction; `SELECT … FOR UPDATE` on the video row, then `timeline_version <> baseVersion` → 409, all writes in the same tx (`timeline-writer.ts:137-211`). Info save uses the same row lock and `info_updated_at` check. Restore is the same path. |
| 6b | `enrich_sentences` result writes only the right rows | PASS | Rows selected by `id = ANY(ids) AND video_id = job.ref_id AND videos.user_id = job.user_id AND active AND enrich_pending … FOR UPDATE OF g` (`ingest.service.ts:413-421`); a retired or already enriched row is ignored; vocab re-checked against the stored text. Claim payload is `{segmentId, text}` only, scoped by the job account (`jobs.service.ts:140-151`). |
| 7a | CSRF / origin for admin cookie routes | PASS | `checkOrigin` requires `Origin === WEB_PUBLIC_URL` on every non-GET admin request (`admin-session.guard.ts:26-31`), plus `SameSite=Strict`. Moderator routes use a Bearer header (not CSRF-able). |
| 7b | Audit rows without PII / free text | PASS (see L5) | `timeline_save/restore`: ids, versions, counts; `report_status_set`: ids and statuses (no note); `moderator_on/off`: masked target email only. `lesson_info_set` stores old/new title and tags as the data model requires (library content, not PII). |
| 8 | Dependencies | PASS | `git diff 59639d3..HEAD -- '**/package.json'`: only the internal `@dictation/timeline` package (no runtime deps; dev deps `eslint`, `typescript`, `vitest`, internal tsconfig) and a `prebuild` change. No `npm audit` needed. |

## Findings (risk-ranked)

No Critical or High findings.

### M1 — Medium: reports made on a learner's own lesson become visible to moderators after the lesson is moved to the library

**Status: fixed** (owner decision 2026-12-19; see Follow-up).

- **Where**: `apps/api/src/lesson-editor/reports.service.ts:150-153` (list), `:290-302` (count),
  `apps/api/src/lesson-editor/editor-data.ts:70` (open counts in the editor); the cause is
  `apps/api/src/admin/admin-library.service.ts:316` (a move keeps the same `videos` row and only
  changes `user_id`) and the backfill in
  `apps/api/prisma/migrations/20261219130000_moderator_lesson_editor/migration.sql:61-67`.
- **Impact**: the report filter is "the lesson is a library lesson **now**". When the admin moves a
  learner's lesson to the library (spec 004 FR-009a), every report the owner made while it was
  their own lesson (kind, free-text note, date, `reporterLabel` = their name or masked email)
  appears in `GET /moderation/reports` and in the editor's `openReports`. The same is true for
  reports backfilled by the migration on lessons moved before this release. This breaks FR-037
  ("reports on learners' own lessons MUST NOT appear") and FR-007, and links a named learner to
  the lesson's origin. Moderators cannot get user ids or full emails from it.
- **Fix** (needs a product decision on the rule): store at insert whether the report was made on
  a library lesson (e.g. `segment_reports.on_library boolean NOT NULL`, set from
  `video.user_id = library` in `reportSegment`, backfilled `false` for reports whose
  `user_id = videos.moved_from_user_id`), and add `AND r.on_library` to the list, count and
  `editorSentences` report queries and to `setStatus`. Add an isolation test: learner reports own
  lesson → admin moves it → moderator list does not show the report.

### L1 — Low: the moderator email mask reveals the full address for 1–2 character local parts

**Status: fixed** (owner decision 2026-12-19; see Follow-up).

- **Where**: `apps/api/src/auth/email.ts:23-28`.
- **Impact**: `ab@example.com` becomes `ab***@example.com` and `a@example.com` becomes
  `a***@example.com`, so a moderator can read the complete email of learners without a display
  name whose local part is 1–2 characters. FR-034 says the moderator "MUST NOT be able to get a
  full email"; the mask rule in the same FR causes this edge case. Only accounts without a name
  are affected.
- **Fix**: for a local part of length ≤ 2 show only the first character (or none) before `***`;
  update FR-034 / research R9 and the unit test. Owner decision.

### L2 — Low: the 2 MB editor body limit can be bypassed (falls back to the 5 MB global limit)

- **Where**: `apps/api/src/app.setup.ts:14-15, 39-41`.
- **Impact**: `EDITOR_TIMELINE_PATH` is case-sensitive, but Express routing is case-insensitive by
  default (Nest does not enable `case sensitive routing`). A request to
  `/api/Moderation/lessons/{id}/Timeline` still reaches the controller but is parsed by the 5 MB
  global parser. Impact is small: only moderators/admins, the schema and the 20,000-word cap still
  apply, and 5 MB is the normal limit elsewhere. (Not verified by running.)
- **Fix**: add the `i` flag to the regex, or enable `case sensitive routing`, or check
  `Content-Length` inside the two controllers.

### L3 — Low: large invalid timeline bodies produce very large 422 answers and long transactions

- **Where**: `apps/api/src/common/http/validate.ts:10` (`allErrors: true`),
  `apps/api/src/lesson-editor/timeline-writer.ts:47` (60 s transaction holding the video row lock).
- **Impact**: a near-2 MB body with many bad words returns one error object per bad field
  (potentially tens of thousands), and a valid maximum save can hold a DB connection and the row
  lock for up to 60 s. Only authenticated moderators/admins can do this, and there is no rate limit
  on the editor routes, so a malicious or compromised moderator account could tie up connections.
- **Fix**: cap the `errors` list in `validateBody` (e.g. first 50); consider a simple per-user rate
  limit on `PUT …/timeline`.

### L4 — Low (informational): the moderator flag survives disable / re-enable

- **Where**: `apps/api/src/admin/admin-users.service.ts:282-295` (documented behaviour).
- **Impact**: while disabled the account is refused (guard checks `status = active`), so there is
  no access gap. When the admin re-enables the account the role comes back without a new
  `moderator_on` audit row. FR-001 forbids giving the role to disabled accounts; this is not a
  new grant, but the admin may not expect it.
- **Fix**: either clear `is_moderator` when an account is disabled (with a `moderator_off` audit
  row), or show the kept flag on the disabled user's row. Owner decision.

### L5 — Low (informational): audit-detail comment contradicts the stored data

- **Where**: `apps/api/src/audit/audit.service.ts:69-72` says lesson titles cannot end up in the
  audit log; `lessonInfoSet` (`:143-153`) stores old/new titles and tags, as
  `data-model.md` §audit requires.
- **Impact**: none for privacy (library lesson titles, not learner data), but the comment can mislead
  future reviewers.
- **Fix**: update the comment to say library lesson info (title, tags) is allowed in
  `lesson_info_set`.

### Notes (no action)

- `lockLesson` locks any video id before checking that it is a library lesson
  (`timeline-writer.ts:214-221`); the transaction then rolls back with 404. Harmless.
- `reporterLabel` shows whatever the learner chose as display name; if a learner uses their email
  as name, it is shown. Accepted by the spec owner (spec line ~475).
- The report list includes both kinds (`wrong_answer`, `wrong_proper_noun`); FR-033 names
  "wrong-answer reports". Confirm that is intended.

## Coverage

**Covered**: `auth/moderator.guard.ts`, `auth/jwt-auth.guard.ts`, `admin/admin-session.guard.ts`,
`me/role.controller.ts`, `common/db/lesson-access.ts`, all of `lesson-editor/*`,
`admin/admin-users.*` (moderator on/off, list filter), `admin/admin-library.service.ts` (move/return,
for M1), `videos/videos.controller.ts` (`openReports`), `lessons/lessons.service.ts` (`getLesson`,
remap, `reportSegment`, `toLessonSegment`), `practice/practice.service.ts` (timelineVersion checks,
by grep), `ingest/ingest.service.ts` + `jobs/jobs.service.ts` (`enrich_sentences` claim and result),
`app.setup.ts`, `auth/email.ts`, `audit/audit.service.ts`, the 005 migration (report backfill),
`packages/timeline` word/validate rules, web `features/lesson-editor/*` (sink scan),
`admin/adminEditorApi.ts`, `app/role.ts`, package.json diff.

**Not covered**: no dynamic testing (no requests sent, tests not run); `ingest` device/job lock
(`lockJob`) and `practice` service internals were read only where 005 changed them; the OpenAPI
contract was not diffed against the DTOs; web components were scanned for risky sinks, not read
line by line; infrastructure (nginx, Cloudflare, CORS at the proxy) is out of scope.

## Follow-up (coordinator, 2026-12-19)

- L2 fixed: the 2 MB editor path regex is case-insensitive (`apps/api/src/app.setup.ts`); test added
  in `lesson-editor-timeline.spec.ts`.
- L5 fixed: audit comment updated (`apps/api/src/audit/audit.service.ts`).
- M1 fixed (owner decision: record at report time). New column `segment_reports.on_library
  boolean NOT NULL` (migration `20261219150000_report_on_library`); `reportSegment` sets it from
  the lesson owner under a `FOR SHARE` lock on the video row; the list, count, editor
  `openReports`, `GET /videos` `openReports` and `setStatus` (404 otherwise) use only
  `on_library = true`, for moderators and the admin alike. Backfill: `true` when the lesson is
  owned by the library account now AND the reporter is not `videos.moved_from_user_id`; known
  limits (hide, never show): a report the original learner made after the move, and reports on a
  lesson later returned to its learner, become `false`. Tests: isolation test in
  `moderation-reports.spec.ts`, backfill test in `report-on-library-migration.spec.ts`.
- L1 fixed (owner decision: first character only). `maskEmailForModerator` gives `a***@domain`
  for every local-part length (`apps/api/src/auth/email.ts`); FR-034, research R9, contract and
  README examples and the unit/web tests updated.
- L3, L4: accepted for now (low risk); revisit with M1.
