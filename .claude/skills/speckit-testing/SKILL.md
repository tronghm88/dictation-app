---
name: "speckit-testing"
description: "Developer test gate for the current feature — run the project's own test commands, then run the feature's test cases in a real browser (speckit:test-case-executor, local mode), and write qa-report.md. Nothing is written to Azure DevOps."
argument-hint: "Feature ID, base URL, or case filter (e.g. 'P1', 'TC-001,TC-003'); --skip-suites"
compatibility: "Requires spec-kit project structure with .specify/ directory"
metadata:
  author: "github-spec-kit"
  flow: "feature"
  source: "templates/commands/testing.md"
user-invocable: true
disable-model-invocation: false
---


## User Input

```text
$ARGUMENTS
```

You **MUST** consider the user input before proceeding (if not empty).

## What This Command Does

The developer's check before opening an MR. Two parts, one report:

1. **The project's own tests** — the unit / integration / e2e commands the project already has.
2. **The feature's test cases in a browser** — `test-cases.md` (or, without it, the spec's
   acceptance scenarios) run one by one by the **speckit:test-case-executor** agent with
   `report: local`: results and failure screenshots stay in the feature directory.

It writes `{FEATURE_DIR}/qa-report.md`. Nothing goes to Azure DevOps — the formal QA run that
does is `/speckit-execute-tests`, using the same executor and the same test cases.

## Prerequisites

STOP and ask the user if any are missing.

1. **The application is running** — frontend and backend, or the service under test. The base URL
   comes from `plan.md` or the constitution — do not hardcode `localhost:3000`.
2. **The feature has been implemented.** `tasks.md` should show implementation phases complete.
3. **The Playwright MCP server is available** (`mcp__playwright__browser_navigate` is callable).
   `/speckit-init` adds it to the project's `.mcp.json`; if it is missing, re-run `/speckit-init`
   and restart the session.
4. **Test cases or acceptance scenarios exist** — `{FEATURE_DIR}/test-cases.md`, or Given/When/Then
   scenarios in `spec.md`. If neither, suggest `/speckit-test-cases` first.
5. **Authentication** (only if the feature is behind sign-in): follow the project's documented
   setup — the constitution or a `docs/QA_*.md` file (saved session path, test accounts). Do not
   assume credentials.

## Workflow

### Step 1 — Resolve the feature context

Run the prerequisites script and load `spec.md` (acceptance scenarios, FR-xxx), `plan.md`
(base URL, routes, test commands) and `tasks.md` (implementation complete).

Base URL, in order: a URL in `$ARGUMENTS` → `plan.md` → constitution / `CLAUDE.md`. Check it
answers: `curl -sk -o /dev/null -w "%{http_code}\n" "$BASE_URL"`. Not 2xx/3xx → STOP and tell
the user the app is not running.

### Step 2 — Run the project's own tests

Find the commands the project declares, in order: the constitution / `plan.md` (a "Testing" or
"Commands" section) → `package.json` scripts (`test`, `test:unit`, `test:e2e`, `e2e`), `Makefile`
targets, `dotnet test`, `pytest`, `flutter test` … Run each, in the project's own way, and record
pass/fail and the failure summary (not the full log). Skip a suite that needs infrastructure that
is not running and say so. `--skip-suites` skips this step.

### Step 3 — Run the test cases in the browser

Show what will run — when `test-cases.md` exists (without it, the executor builds the cases
from the spec's acceptance scenarios):

```bash
[ -f "$FEATURE_DIR/test-cases.md" ] && bash .specify/scripts/bash/test-cases-json.sh "$FEATURE_DIR/test-cases.md" --scope "<scope>" \
  | jq -r '"\(.cases | length) of \(.total) cases: \([.cases[].id] | join(", "))"'
```

Then spawn the executor (and wait for it — the user wants the table):

```text
Agent(
  subagent_type = "speckit:test-case-executor",
  description   = "Run test cases locally",
  prompt        = <<<
    report:          local
    feature_dir:     <abs path>
    test_cases_path: <abs path, or omit>
    spec_path:       <abs path to spec.md — only when there is no test-cases.md>
    base_url:        <url>
    scope:           <filter or empty>
    auth_setup:      <path or "none">
  >>>
)
```

### Step 4 — Write `{FEATURE_DIR}/qa-report.md`

```markdown
# QA Report: <feature title>

**Feature**: #<work-item id>
**Branch**: `<branch>`
**Tested**: <YYYY-MM-DD>
**App URL**: <base URL>

## Summary

| Metric | Value |
|--------|-------|
| Project test suites | X passed / Y run (Z skipped) |
| Test cases | P passed / F failed / S skipped of N |
| Pass rate (cases) | X% |

## Project test suites

| Suite | Command | Result | Notes |
|-------|---------|--------|-------|

## Test cases

| Case | Title | Priority | Type | Status | Notes |
|------|-------|----------|------|--------|-------|

## Failures

For each failed case: the failed step, expected vs actual, console errors, failed requests, and
the screenshot (`qa-runs/<run>/<case>.png`).

## Coverage vs Spec

| Spec Requirement | Covered? | Test Case(s) |
|------------------|----------|--------------|

## Recommendations
- ...

## Artifacts
| Type | Path |
|------|------|
| Run summary | qa-runs/<run>.md |
| Failure screenshots | qa-runs/<run>/ |
```

### Step 5 — Report to the user

The summary table, then: failed suites and cases with their likely cause, FR-xxx requirements no
case covers, and the recommendation — open the MR, or fix first (a failing case that is a real
bug goes through `/speckit-fix`).

## Rules

- Never edit app code to make a case pass here. Report; fixing is a separate step.
- If the application is not running, STOP and tell the user.
- Write the report even when some suites or cases fail — partial results are useful.
- Map every FR-xxx in the spec to at least one case in the coverage table; mark the gaps.
- Do not hardcode URLs, credentials or auth-state file paths. Read them from the constitution,
  `plan.md` or the project's QA docs.
- `qa-report.md` and `qa-runs/` are not committed automatically — the developer decides.

## Argument Parsing

- A bare URL → the base URL.
- A bare ID (e.g. `4209`) → the feature, resolved from the branch name or `specs/`.
- A filter (`P1`, `TC-001,TC-003`, `US2`, `negative only`) → the case scope.
- `--skip-suites` → skip Step 2.
- No arguments → current branch, full suite.

## Examples

```
/speckit-testing
/speckit-testing 4209 P1
/speckit-testing http://localhost:3000 --skip-suites
```
