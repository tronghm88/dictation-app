---
name: "speckit-test-cases"
description: "Expand the spec.md's acceptance scenarios into a structured test-cases.md (positive/negative/edge) ready for /speckit-testing, /speckit-execute-tests, Playwright authoring, or Azure DevOps Test Plans."
argument-hint: "Optional scope filter (e.g. 'P1 only', 'profile module', 'US2')"
compatibility: "Requires spec-kit project structure with .specify/ directory"
metadata:
  author: "github-spec-kit"
  flow: "feature"
  source: "templates/commands/test-cases.md"
user-invocable: true
disable-model-invocation: false
---


## Purpose

Bridges `/speckit-specify` and testing. Reads the User Stories, Acceptance Scenarios, Functional Requirements, and Edge Cases from `spec.md` and expands them into **executable test cases** with concrete steps, test data, and expected results — one file (`test-cases.md`) per feature.

`test-cases.md` becomes the single source of truth that downstream consumers use:

- `/speckit-testing` → the developer runs them in a browser before the MR (local report)
- `/speckit-execute-tests` → QA runs them and records the evidence in Azure DevOps
- Playwright or BDD suites written by the team → one test per case
- Azure DevOps Test Plans → one Test Case work item per case (Step 8, only after you approve)
- Human reviewers (QA / PO / BA) — readable without running anything

This command never executes tests. It only generates the document.

## Position in the SpecKit Workflow

```text
/speckit-specify       → spec.md
/speckit-test-cases    ← YOU ARE HERE — produces test-cases.md
/speckit-clarify       (optional — re-run /speckit-test-cases if the spec changes)
/speckit-preplan
/speckit-plan
/speckit-tasks
/speckit-analyze
/speckit-checklist
/speckit-implement
/speckit-testing       (DEV — broader pipeline + qa-report.md)
/speckit-execute-tests (QA — runs test-cases.md 1:1, logs evidence to ADO)
```

Feature specs live under `.specify/features/{workitem}-{name}/`.

If `/speckit-clarify` materially changes the spec after this command runs, re-run `/speckit-test-cases` to regenerate. The command is idempotent and overwrites `test-cases.md`.

## User Input

```text
$ARGUMENTS
```

You **MUST** consider the user input before proceeding (if not empty). Common scopes:

- `P1 only` — only generate cases for P1 user stories
- `US2` / `US3` — limit to a specific user story
- `negative only` — only generate negative + edge cases (skip happy paths)
- `<module name>` — only the named module/route

If empty, generate the full suite.

## Pre-Execution Checks

**Check for extension hooks (before generation)**:

- Check if `.specify/extensions.yml` exists in the project root.
- If it exists, read it and look for entries under the `hooks.before_test_cases` key.
- If the YAML cannot be parsed or is invalid, skip hook checking silently and continue normally.
- Filter out hooks where `enabled` is explicitly `false`. Treat hooks without an `enabled` field as enabled by default.
- For each remaining hook, do **not** attempt to interpret or evaluate hook `condition` expressions:
  - If the hook has no `condition` field, or it is null/empty, treat the hook as executable.
  - If the hook defines a non-empty `condition`, skip the hook and leave condition evaluation to the HookExecutor implementation.
- When constructing slash commands from hook command names, replace dots (`.`) with hyphens (`-`). For example, `speckit.git.commit` → `/speckit-git-commit`.
- For each executable hook, output the following based on its `optional` flag:
  - **Optional hook** (`optional: true`):
    ```markdown
    ## Extension Hooks

    **Optional Pre-Hook**: {extension}
    Command: `/{command}`
    Description: {description}

    Prompt: {prompt}
    To execute: `/{command}`
    ```
  - **Mandatory hook** (`optional: false`):
    ```markdown
    ## Extension Hooks

    **Automatic Pre-Hook**: {extension}
    Executing: `/{command}`
    EXECUTE_COMMAND: {command}

    Wait for the result of the hook command before proceeding to the Execution Steps.
    ```
- If no hooks are registered or `.specify/extensions.yml` does not exist, skip silently.

## Execution Steps

### 1. Resolve the feature directory

Run `.specify/scripts/bash/check-prerequisites.sh --json` from the repo root and parse `FEATURE_DIR`. If the script is unavailable, fall back to `.specify/feature.json` (`feature_directory`). Abort with a clear error if neither resolves.

All paths used below are absolute.

### 2. Verify the spec is ready

- Read `{FEATURE_DIR}/spec.md`. Abort with "Run /speckit-specify first" if missing.
- Confirm the spec contains a `## User Scenarios & Testing` section with at least one `### User Story` block AND at least one `**Acceptance Scenarios**:` list.
- Warn (but continue) if any `[NEEDS CLARIFICATION: ...]` markers remain — note them in the final report so the user knows the cases may need updating after `/speckit-clarify`.
- Parse from the spec:
  - **User Stories** with their priority (P1/P2/P3) and acceptance scenarios.
  - **Functional Requirements** (`FR-NNN`).
  - **Edge Cases** (the bullet list under `### Edge Cases`).
  - **Key Entities** (for inferring test data shape).

### 3. Apply scope filter

Filter the parsed user stories / requirements per the `$ARGUMENTS` scope. If the filter excludes everything, abort with an explanatory message.

### 4. Generate test cases

For **every** in-scope acceptance scenario AND every FR, derive test cases. Aim for:

- **One positive (happy path)** test case per acceptance scenario.
- **At least one negative** case for every FR that involves: authorization, validation, input format, uniqueness, state preconditions (e.g. "must be published").
- **At least one edge case** for any explicit `### Edge Cases` bullet, plus implicit ones from the entity model (empty, max length, special characters, concurrent edit, network failure, expired token).
- **Non-functional cases** only when the spec declares a quantified Non-Functional Requirement (performance, accessibility, i18n, responsive breakpoints). Skip silently otherwise — don't fabricate NFRs.

Assign IDs `TC-001`, `TC-002`, … in document order. Inherit priority from the originating user story (P1 story → P1 test cases). Negative + edge cases get the same priority as their parent, unless the spec marks them as lower priority.

**Wording rules**:

- Reference UI labels using the exact rendered text the user sees. If the project uses i18n (e.g. vue-i18n / `$t()`), look up the **rendered** translation, not the key. Falling back to the key is acceptable only when no project locale file is available.
- Use domain-neutral terms in technical fields (entity names, status enums) and follow the project's `CLAUDE.md` vocabulary table if present.
- Steps are written from the **user / actor** perspective ("Click Submit", not "POST /applications"). API-level checks belong in the **Expected** column, not the action column.

**Step structure** — each test case has an Action ↔ Expected table so each row maps cleanly to an Azure DevOps Test Case step:

```markdown
| # | Action | Expected |
|---|--------|----------|
| 1 | Navigate to `/profile` | Profile page loads with the user's name in the header |
| 2 | Click **Edit About Me** | An inline editor replaces the read-only summary |
| 3 | Enter "<bio text>" and click **Save** | Toast "Profile updated" appears; bio shows the new text in read-only mode |
```

Negative / edge cases should still pass through the UI — name the failure surface in **Expected** (toast text, inline error message, disabled button, HTTP status code, redirect).

### 5. Write `{FEATURE_DIR}/test-cases.md`

Use the template at `.specify/templates/test-cases-template.md` as the skeleton. If the template is missing, fall back to the structure shown in the **Output Structure** section below.

The file MUST contain (in order):

1. **Frontmatter / meta**: feature title, work item ID, branch, generated date, scope filter (if any).
2. **Summary table**: total cases, P1/P2/P3 split, positive/negative/edge/non-functional split, traceability count (cases linked to at least one FR).
3. **Test cases** grouped by **User Story**, then ordered: Positive → Negative → Edge → Non-Functional.
4. **Traceability matrix**: a table mapping each FR-NNN to the test case IDs that cover it. Flag any FR with zero coverage as `[GAP]`.

### 6. Run a self-check

Before reporting completion, validate the output:

- [ ] Every in-scope FR is covered by at least one test case (or appears as `[GAP]` in the traceability matrix).
- [ ] Every test case has: ID, priority, type, preconditions, steps, expected result, linked FR or user story.
- [ ] No step says "verify the test passes" or other tautologies — steps describe **actions**; expected results describe **observable outcomes**.
- [ ] No test case references implementation details the spec doesn't expose (no internal class names, no DB column names — those belong in `plan.md`, not `test-cases.md`).
- [ ] If the spec had `[NEEDS CLARIFICATION]` markers, the affected test cases are flagged `[ASSUMPTION]` with the assumption stated inline.

Fix any failures and re-verify (max 2 iterations). Document remaining issues in the final report.

### 7. Report completion

Output the following to the user:

```text
✓ Generated {FEATURE_DIR}/test-cases.md

Summary
-------
Total cases:     N (Px: a, Py: b, Pz: c)
By type:         Positive: a, Negative: b, Edge: c, Non-Functional: d
FR coverage:     X / Y FRs covered  (gaps: FR-005, FR-009)
Open assumptions: 2  (see [ASSUMPTION] markers)

Scope filter:    {$ARGUMENTS or "full suite"}

Next steps
----------
- Review test-cases.md with QA / PO
- Optional: push to Azure DevOps Test Plans (preview first, nothing is pushed without your yes)
- Run /speckit-preplan or /speckit-plan when ready
- /speckit-testing will consume this file during E2E QA
```

### 8. Offer an ADO Test Plan push — preview, then ask

Nothing is written to Azure DevOps in this step until the user approves the preview. The writes
use the `ado` MCP server the plugin ships (`mcp__ado__*`).

**8a. Resolve the target (reads only).**
- Org and project: the project's docs first (constitution, `CLAUDE.md`, `plan.md`, project
  memory), then `az devops configure --list`. They differ, or neither exists → ask. Never pick.
- The user story: `**Feature**: #NNNN` in `test-cases.md`, else the feature directory's number.
- Plan and suite: `mcp__ado__testplan` `list_plans`, then `list_suites` for the plan. Use the
  plan and suite the project's docs name; otherwise propose the suite `<story id> — <feature title>`
  under the plan the user picks. Never create a test plan the user did not name.
- Already pushed: `list_cases` on that suite. A case whose title starts with `[TC-NNN]` is
  already there → it is skipped, never duplicated.

**8b. Show the preview:**

```text
Azure DevOps: https://dev.azure.com/<org>/<project> · plan "<plan>" (#id) · suite "<suite>" (#id | new)
Each test case is linked to user story #<id> (Tested By).

| Case   | Will push                                  | Priority | Steps |
|--------|--------------------------------------------|----------|-------|
| TC-001 | new Test Case "[TC-001] <title>"           | 1        | 3     |
| TC-002 | skip — already in the suite as #12345      | —        | —     |
```

**8c. Ask with `AskUserQuestion`** (header "Push to ADO"): "Push these <N> test cases to Azure
DevOps Test Plans (<project> · <plan> / <suite>)?"
- **Push all** — every case not already in the suite.
- **Choose cases** — then ask which (a multi-select when there are 4 or fewer, otherwise the user
  types the ids, e.g. `TC-001,TC-003`).
- **Show the steps first** — print each case's steps as they will be sent, then ask again.
- **Don't push** — nothing is written. Stop here.

You cannot ask (no `AskUserQuestion`, e.g. a headless `claude -p` run) → do not push; say that
`/speckit-test-cases` in an interactive session can push them after review.

**8d. Only after the user picked Push all or named the cases in this conversation:**
- The suite is new → `mcp__ado__testplan_test_suite_write` `create` (`planId`, `parentSuiteId` =
  the plan's root suite, `name`).
- For each approved case → `mcp__ado__testplan_test_case_write` `create`: `title` =
  `[TC-NNN] <title>`, `priority` = 1/2/3 from P1/P2/P3, `testsWorkItemId` = the user story (the
  Tested By link), `steps` = `1. <action>|<expected>` per row, one per line; area and iteration
  from the story when the project's docs do not name them.
- Then `mcp__ado__testplan_test_suite_write` `add_test_cases` with the new ids.
- A write fails → stop, report what was created so far; do not retry blindly.

Report the ids in the same numbering: `TC-001 → ADO #12345`. Do not edit `test-cases.md` for it.

## Output Structure (fallback when template missing)

```markdown
# Test Cases: <Feature Title>

**Feature**: #<work-item id>
**Branch**: `<branch>`
**Spec**: [spec.md](./spec.md)
**Generated**: <YYYY-MM-DD>
**Scope**: <full suite | filter description>

## Summary

| Metric | Value |
|--------|-------|
| Total Cases | N |
| P1 / P2 / P3 | a / b / c |
| Positive / Negative / Edge / NFR | a / b / c / d |
| FR Coverage | X / Y |
| Open Assumptions | N |

## US1 — <User Story Title> (P1)

### TC-001: <Descriptive name>

| Field | Value |
|---|---|
| Linked | US1, AC1, FR-001, FR-002 |
| Priority | P1 |
| Type | Positive |
| Preconditions | <state required before the test> |
| Test Data | `email: user@example.com`<br>`recordId: <uuid>` |

**Steps**

| # | Action | Expected |
|---|--------|----------|
| 1 | <action> | <expected> |
| 2 | <action> | <expected> |

**Final State**: <observable system state after the test>

---

### TC-002: <Negative case — e.g. submit without required field>

(same structure, Type: Negative)

---

## US2 — <User Story Title> (P2)

…

## Traceability Matrix

| FR | Covered By | Notes |
|----|------------|-------|
| FR-001 | TC-001, TC-005 | |
| FR-002 | TC-001 | |
| FR-003 | — | `[GAP]` |
| FR-004 | TC-009 (assumption: <text>) | `[ASSUMPTION]` |
```

## When to Re-Run

Re-run this command when **any** of the following happens:

- `/speckit-clarify` answers materially change the spec.
- An FR is added, removed, or reworded in `spec.md`.
- An acceptance scenario is added or changed.
- QA requests additional negative / edge coverage.

The command always overwrites `test-cases.md`. If QA has hand-edited the file with notes the model shouldn't lose, snapshot it (`cp test-cases.md test-cases.snapshot.md`) before re-running.

## Post-Execution Checks

**Check for extension hooks (after generation)**:

Check if `.specify/extensions.yml` exists in the project root.

- If it exists, read it and look for entries under the `hooks.after_test_cases` key.
- If the YAML cannot be parsed or is invalid, skip hook checking silently and continue normally.
- Filter out hooks where `enabled` is explicitly `false`. Treat hooks without an `enabled` field as enabled by default.
- For each remaining hook, do **not** attempt to interpret or evaluate hook `condition` expressions:
  - If the hook has no `condition` field, or it is null/empty, treat the hook as executable.
  - If the hook defines a non-empty `condition`, skip the hook and leave condition evaluation to the HookExecutor implementation.
- When constructing slash commands from hook command names, replace dots (`.`) with hyphens (`-`). For example, `speckit.git.commit` → `/speckit-git-commit`.
- For each executable hook, output the following based on its `optional` flag:
  - **Optional hook** (`optional: true`):
    ```markdown
    ## Extension Hooks

    **Optional Hook**: {extension}
    Command: `/{command}`
    Description: {description}

    Prompt: {prompt}
    To execute: `/{command}`
    ```
  - **Mandatory hook** (`optional: false`):
    ```markdown
    ## Extension Hooks

    **Automatic Hook**: {extension}
    Executing: `/{command}`
    EXECUTE_COMMAND: {command}
    ```
- If no hooks are registered or `.specify/extensions.yml` does not exist, skip silently.

## Quick Reference — DO and DON'T

✅ **DO**

- Write steps from the user's perspective using exact UI label text.
- Cover positive, negative, and edge cases for every FR that touches auth, validation, state, or external integration.
- Inherit priority from the parent user story.
- Mark assumptions explicitly with `[ASSUMPTION: …]`.
- Keep one TC per behavior — multi-purpose mega-tests are unreviewable.

❌ **DON'T**

- Don't fabricate non-functional requirements the spec doesn't quantify.
- Don't write implementation-leaking steps ("PATCH /api/profile with payload …") — those belong in `plan.md`.
- Don't push to Azure DevOps Test Plans until the user approved the preview in this conversation (Step 8); never create a test plan they did not name, never duplicate a case already in the suite.
- Don't re-run `/speckit-clarify` from inside this command — out of scope.
- Don't skip the traceability matrix; it's the gap-detection mechanism.
