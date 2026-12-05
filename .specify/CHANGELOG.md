# speckit — what's new

One section per release, newest first: what changed for the people using the commands.
`/speckit:update` shows the sections between a project's version and the installed plugin
(`.specify/scripts/bash/whats-new.sh`). Add the section before tagging a release.

## 0.17.1 — 2026-11-17

- The plugin now carries the extension catalog (v0.3.0) and the `tspecify` engine (0.5.1) in
  `bundle/`, so `/speckit-ext` can work without access to their GitLab repos. Nothing uses
  them yet: this release checks that they reach every install intact. Nothing changes in
  your project.

## 0.17.0 — 2026-11-13

- **`/speckit:update`** — updates a project to the installed plugin: shows what's new since
  the project's version, previews which files change, and for every command file edited in
  the project lets you pick: merge your edit with the new version, take the new version,
  keep yours, or move your edit into a customisation.
- `materialize-commands.sh` gains `--changes` (what speckit changed vs what you changed),
  `--merge` (three-way merge, offered only when the version you edited from is known) and
  `--source` (preview against the plugin's templates before anything is copied).
- `.specify/merge-base/` keeps the version each edited command started from, so "keep mine"
  now still allows a merge at a later update. Commit it.
- The session-start notice now points at `/speckit:update`.

## 0.16.0 — 2026-11-13

- **Testing no longer needs the QA plugin.** `/speckit-testing` and `/speckit-execute-tests`
  run test cases with speckit's own `speckit:test-case-executor` and the Playwright MCP server
  (pinned, added to `.mcp.json` by init — restart the session after updating).
- `/speckit-testing` runs the project's own test commands, then the feature's test cases in a
  browser, and writes `qa-report.md`. It no longer generates a BDD suite.
- `/speckit-execute-tests` shows what it would post to Azure DevOps and posts only after you
  approve (post all, choose cases, or nothing). `--dry-run` prints the requests; `--post <run>`
  sends a held run later; a headless run never posts. Sign in with `az login` or
  `AZURE_DEVOPS_EXT_PAT`.
- `/speckit-test-cases` previews and asks before pushing to Azure DevOps Test Plans.
- The ADO organisation and project come from the project's docs before the machine's `az`
  defaults; when they differ you are asked.

## 0.15.1 — 2026-11-08

- `/speckit-fast` writes `proposal.md`, `specs/<capability>/spec.md`, `design.md` and
  `tasks.md` under `specs/fast/<id>-<slug>/` — the OpenSpec layout without the OpenSpec CLI.

## 0.15.0 — 2026-11-08

- Native fast flow: no OpenSpec install, no approval stop, no size check — you pick the flow,
  and the merge request is the one approval.
- Projects set up before refresh tracking are upgraded automatically: an unedited command
  from an earlier version is refreshed; an edited one is kept.
- A session start tells you when the project's speckit setup is older than the plugin.

## 0.14.0 — 2026-11-02

- The mini flow is now the fast flow: `/speckit-fast`. `/speckit-mini`, `--flow mini` and
  `mini/` branches still work.
