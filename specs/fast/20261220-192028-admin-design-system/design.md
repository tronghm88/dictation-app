# Design: Admin area follows the admin design system

## Code Context

`trace_path(AdminLayout, inbound, depth 2)` returns no callers: admin components are loaded with
React Router `lazy()` from `apps/web/src/app/routes.tsx`, which the graph does not resolve. The
callers below are hand-traced with grep (UNVERIFIED by the graph).

| Symbol | depth-1 (will break: update) | depth-2 (should test) | Pattern to follow |
|---|---|---|---|
| `AdminLayout` | `app/routes.tsx` (lazy) | all admin pages under it | `design-system/dictation-admin/preview.html` shell |
| `AdminRoot` | `app/routes.tsx` (lazy) | login + all admin pages | wraps the theme root |
| `admin.module.css` classes | 10 admin components (`AdminLayout`, `AdminLoginPage`, `CategoriesPage`, `LevelSuggestion`, `LibraryLessonPage`, `LibraryPage`, `MetaFields`, `SuggestionPage`, `SuggestionsPage`, `UsersPage`) | their tests | restyle in place, keep class names |
| global `.btn`, `.input`, `.alert-*` | used by admin and learner pages | learner pages must not change | override tokens only inside the admin root |
| `ReportsView`, `LessonEditor` (`features/lesson-editor`) | `AdminReportsPage`, `AdminEditorPage` | learner/moderator routes | not changed; inherit admin tokens |

**Predicted files**:
- Foundation (lead): `apps/web/package.json`, `package-lock.json`, `apps/web/src/admin/AdminRoot.tsx`,
  `AdminLayout.tsx`, `AdminLayout.module.css`, `AdminLayout.test.tsx`, `admin.module.css`,
  `apps/web/src/admin/ui/*` (theme css, fonts, `Icon.tsx`, `StatusBadge.tsx`, `PageHeader.tsx`,
  `ui.module.css`, tests), `apps/web/src/admin/useAdminTheme.ts`
- Users agent: `UsersPage.tsx`, `UsersPage.module.css`, `UsersPage.test.tsx`
- Library agent: `LibraryPage.tsx`, `LibraryLessonPage.tsx`, `MetaFields.tsx`, `LevelSuggestion.tsx`, their `.module.css` and tests
- Suggestions/categories agent: `SuggestionsPage.tsx`, `SuggestionPage.tsx`, `CategoriesPage.tsx`, their `.module.css` and tests
- Login/editor/reports agent: `AdminLoginPage.tsx`, `AdminLoginPage.module.css`, `AdminLoginPage.test.tsx`, `AdminReportsPage.tsx`, `AdminEditorPage.tsx`, their tests
- Docs: `specs/fast/20261220-192028-admin-design-system/**`, `specs/003-sign-up-user-admin/spec.md`

**Risk**: MEDIUM — many files restyled at once by parallel agents; behaviour must not change.
Mitigated by: foundation first, each agent owns separate files, existing tests kept unchanged,
global classes overridden only inside the admin root.

## Decisions

| Decision | Why | Rejected |
|---|---|---|
| CSS Modules + tokens, no UI kit | Constitution V and v6.1.0 "Administration UI"; smallest change | shadcn/ui + Tailwind (new build tool and global reset) |
| Self-hosted fonts via `@fontsource` | Principle I: no third-party calls | Google Fonts CDN |
| Theme on an admin root element, not `<html>` | Learner app unchanged even in the same tab | Global theme switch |
| Parallel agents per page group in git worktrees | Owner asked for it; pages are independent files | One sequential pass |
