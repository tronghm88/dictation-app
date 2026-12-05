---
name: "speckit-fast"
description: "Fast flow for small work the user chose to run fast — a small feature or a small business-rule change. Writes an OpenSpec-style change under specs/fast/<id>-<slug>/ (proposal.md, specs/<capability>/spec.md, design.md, tasks.md); failing tests first, the smallest change, a writeback to the owning spec, and the merge request as the one approval."
argument-hint: "Work-item ID, URL, or pasted request (bug, small feature, small business change)"
compatibility: "Requires spec-kit project structure with .specify/ directory"
metadata:
  author: "Techvify"
  flow: "fast"
  source: "templates/commands/fast.md"
user-invocable: true
disable-model-invocation: false
---


## User Input

```text
$ARGUMENTS
```

You **MUST** consider the user input before proceeding (if not empty).

## Purpose

The **fast flow**: the lean counterpart to the feature flow
(`specify → plan → tasks → implement`) for a small feature or a small business-rule change.
**The user picks the flow.** Running this command is that choice: do not judge whether the work is
small enough, and do not send it to another flow. Bugs have their own command,
`/speckit-fix`, which cites the criterion the bug violates instead of writing a new one.

Each item is a change laid out like an OpenSpec change, on the branch `fast/<id>-<slug>`:

```text
specs/fast/<id>-<slug>/
├── proposal.md                  why, what changes, capabilities, impact, the owning spec
├── specs/<capability>/spec.md   the requirements: ADDED / MODIFIED / REMOVED, with scenarios
├── design.md                    code context (trace_path), predicted files, risk
└── tasks.md                     1 Red · 2 Build · 3 Verify · 4 Writeback · 5 Close, + Evidence
```

A person reviews these files with the code in the merge request; that is the one approval.

## Pipeline

```text
resolve work item ──> branch fast/<id>-<slug> + workspace (create-bugfix.sh --kind fast)
   │
proposal.md ──> specs/<capability>/spec.md ──> design.md ──> tasks.md
   │
1 red tests ──> 2 build ──> 3 verify (detect_changes ⊆ prediction) ──> 4 writeback to the owning spec
   │
5 close: evidence + merge request (the one approval) ──> propose Resolved
```

No step waits for approval.

## Resuming

On entry, look for this item's workspace before creating one: `specs/fast/<id>-*`, or the current
branch `fast/<id>-<slug>` (`mini/<id>-<slug>` from before 0.14.0). If it exists, continue at the
first artifact that is missing or still holds template placeholders (proposal → specs → design →
tasks), then at the first open box in `tasks.md`. So `/speckit-fast <id>` is the one command to
remember: re-run it at any stop and it takes the next step.

Older records of small changes stay readable, and this command does not drive them:

- **0.15.0** wrote one `specs/fast/<id>-<slug>/spec.md`. Finish such an item in that file.
- **0.12–0.14** ran small changes as OpenSpec changes (`openspec/changes/<id>-*`). One still in
  flight: finish it with OpenSpec's own commands, or re-run `/speckit-fast <id>` to start the
  same item here (copy its proposal and delta specs across). `/speckit:init` no longer sets up
  OpenSpec and never deletes an existing `openspec/` folder.
- **Before 0.12**: `specs/mini/<id>-*/mini-spec.md`.

`/speckit-mini` (the name before 0.14.0) still opens this command.

## Prerequisites

1. A tracker MCP is configured (Azure DevOps / Jira / Linear), or the request is pasted inline.
2. codebase-memory-mcp is available for the impact analysis, or you accept a hand-traced impact and
   say so.

## Pre-Execution Checks

**Check for extension hooks (before fast)**:

- Check if `.specify/extensions.yml` exists in the project root.
- If it exists, read it and look for entries under the `hooks.before_fast` key (also
  read `hooks.before_mini`, its name before 0.14.0, when `before_fast` has no entries).
- If the YAML cannot be parsed or is invalid, skip hook checking silently and continue normally.
- Filter out hooks where `enabled` is explicitly `false`. Treat hooks without an `enabled` field as enabled by default.
- For each remaining hook, do **not** attempt to interpret or evaluate hook `condition` expressions.
- For each executable hook, output the optional/mandatory hook block per the SpecKit convention.
- If no hooks are registered or `.specify/extensions.yml` does not exist, skip silently.

## Workflow

### Step 0 — Confirm the code index

If codebase-memory-mcp is configured, call `list_projects` and confirm this repo is indexed; if it
is absent, call `index_repository({repo_path: "<repo root>"})` and wait. The impact analysis
relies on the call graph. State the outcome in one line.

### Step 1 — Resolve the work item

From `$ARGUMENTS`: a work-item ID, a URL, pasted text, or — when empty — the current `fast/…` branch
(or a `mini/…` one from before 0.14.0). Fetch the work item through the tracker MCP and extract:
type, title, description, any acceptance criteria already written on it, requester, **parent
link**, attachments.

If it reads like a bug (behaviour that contradicts a criterion already written), or a criterion
already requires exactly this and the app already does it, say so in **one line** and carry on.
The user chose this flow; they can stop and run `/speckit-fix` instead.

### Step 2 — Workspace and owning spec

Find the **owning spec**: the spec of the story that owns the area being changed, from the work
item's parent link, or `search_graph` from the behaviour to the symbol and then the spec corpus
(`specs/<id>-*`, `specs/feature/<id>-*`, `.specify/features/<id>-*`, earlier fast changes'
`specs/fast/*/specs/`). A change that spans more than one story has one owning spec per story.
None is fine: this change's `specs/` are then the record.

Create the workspace (with no tracker ID, use a `YYYYMMDD-HHMMSS` stamp as the ID):

```bash
.specify/scripts/bash/create-bugfix.sh --kind fast --id <id> --slug '<short-kebab-title>' --owner <story-id> --json
```

It creates the branch `fast/<id>-<slug>` and `specs/fast/<id>-<slug>/` with `proposal.md`,
`design.md` and `tasks.md` from `.specify/templates/fast/` (a project copy in
`.specify/templates/overrides/fast/` wins) and an empty `specs/`, writes `.specify/feature.json`,
and returns `FAST_DIR`, `FAST_PROPOSAL`, `FAST_SPECS_DIR`, `FAST_DESIGN`, `FAST_TASKS` and the
owning spec it found (`ORACLE_SPEC`). Add `--allow-existing-branch` when resuming.

If the script cannot run (refused by a permission prompt, or no bash), ask the user to allow it
first. Only if they would rather you do it by hand, do everything it does: create the branch
`fast/<id>-<slug>`, copy the three templates from `.specify/templates/fast/` into
`specs/fast/<id>-<slug>/`, create its `specs/` folder, and write `.specify/feature.json` as
`{"feature_directory": "specs/fast/<id>-<slug>", "branch": "fast/<id>-<slug>", "kind": "fast"}`
(merge into an existing file, keeping its other keys). Say that you did it by hand.

Keep every working file for this item inside the repository: notes and drafts go in
`specs/fast/<id>-<slug>/`, never in `/tmp` or another folder outside the project.

### Step 3 — proposal.md

Fill the **Fast change** block (work item, branch, owning spec and how you found it), **Why** (in
the requester's words; if the ticket gives no reason, say so rather than invent one), **What
Changes**, **Capabilities** and **Impact**.

A capability is a behaviour area in kebab-case (e.g. `vacancy-details`), and each one gets a
`specs/<capability>/spec.md`. Reuse a capability name from an earlier fast change when it covers
the same behaviour. A change that spans more than one owning story has one capability per story.

### Step 4 — specs/<capability>/spec.md (the requirements)

One file per capability, from `.specify/templates/fast/spec.md`. These are the contract the merge
request is reviewed against: observable behaviour a tester can check from outside the code, in the
wording the work item's owner already used where there is one.

- `## ADDED Requirements`: new behaviour nothing promises yet.
- `## MODIFIED Requirements`: copy the whole requirement being changed and edit it. Quote the
  criterion it replaces verbatim, with the file and a stable locator (the AC number, requirement
  name or heading, never a line number: the writeback moves lines), as
  `Replaces: "<criterion>" (<owning spec path>, <AC / FR number>)`. If you cannot quote it, it is
  not a modification: write it under ADDED.
- `## REMOVED Requirements`: with **Reason** and the quote of what it removes.
- Each requirement is `### Requirement: <name>` with SHALL / MUST, and has at least one
  `#### Scenario: <name>` (exactly four hashes) with **WHEN** / **THEN** lines.

Do not stop for approval: the merge request is where a person reviews these requirements and the
code together. If a requirement cannot be written without a product decision the ticket does not
make, stop and ask that one question instead of guessing.

### Step 5 — design.md

Run `trace_path(direction: "inbound", depth: 2)` for every existing symbol the change touches and
fill **Code Context**: depth-1 (will break: update), depth-2 (should test), and the existing code
to copy from. Without graph tools, use search_code/grep and mark it UNVERIFIED. List the
**Predicted files**; group 3 checks the real diff against them. Say HIGH or CRITICAL risk to the
user explicitly, not only in the file. Write **Decisions** only when a real decision was made.

### Step 6 — tasks.md, then work it

Write the tasks from the requirements and the design, in the template's five groups, each task
saying how it is verified. Then work them in order and tick each box as it is done.

**Extension hooks**: before the first task run `hooks.before_fast_apply`, after the last task of
group 4 `hooks.after_fast_apply` (read `before_mini_apply` / `after_mini_apply` when the new key
has no entries), the same way as the pre-execution check. For `optional: false`, say "Automatic
hook: <extension>", run `/<command>` (a dotted `speckit.<name>` is `/speckit-<name>`) and wait.

1. **Red**: a failing test per requirement before any production code. An added requirement gets a
   new test; changed behaviour updates the test that asserted the old behaviour (or adds one);
   removed behaviour inverts or removes it. Each must fail on its assertion, not on a fixture,
   selector or import error; record the failure message under **Evidence**. A test that passes
   first time means the behaviour already exists: stop and say so. User-visible changes add an e2e
   scenario to the module's feature file, tagged `@fast-<id>`.
2. **Build**: the smallest change that turns the red tests green, one task per depth-1 caller that
   needs updating. No drive-by refactors, renames or reformatting; note improvements as follow-ups.
3. **Verify**: red tests green, full unit suite green, affected e2e module green, and
   `detect_changes` showing a file set inside design.md's prediction. A wider diff means the
   impact analysis was wrong or the change wandered: say which, and justify each extra file.
4. **Writeback**, when a speckit spec owns the area (once per owning spec): apply every
   requirement to it, dated and citing the work item. Added: append under the owning story.
   Changed: rewrite in place and add `(changed YYYY-MM-DD, #<id>; was: "<old>")`. Removed: strike
   through and add `(removed YYYY-MM-DD, #<id>: <reason>)`, never delete. Update the owning
   `test-cases.md`. Re-read the owning spec and fix or flag anything that still asserts the old
   behaviour. With no owner, delete this group: the change's `specs/` are the record.
5. **Close**:
   1. For each owning spec that has test cases, run
      `/speckit-execute-tests --story <owning-story-id>` so the evidence lands on the
      work item.
   2. Open the merge request. Link work item ↔ MR. In the description, quote the requirements
      from `specs/` and list the red → green tests. Ask a person to review: this MR, spec and
      code together, is the fast flow's one approval.
   3. **Propose** moving the work item to Resolved — never transition it yourself unless the
      project has explicitly opted in to auto-transition.
   4. Run the `hooks.after_fast` extension hooks (or `hooks.after_mini`, the pre-0.14 key), once
      per work item.

Before opening the MR, suggest a review of the diff against `specs/` (the `speckit:code-reviewer`
agent when it is installed, otherwise `/code-review`; a suggestion, not a gate).

### Step 7 — Report

```text
Fast change #<id> — <title>
Workspace:  specs/fast/<id>-<slug>/  (proposal · specs/<capability>… · design · tasks)   branch fast/<id>-<slug>
Owning spec: #<story> <path>   (one line per owning spec; or: none — this change's specs are the record)
Status:     <proposal | specs | design | tasks n/m | MR open>
Evidence:   <posted to #<story> | pending>        MR: <url | pending>
```

## Post-Execution Checks

`hooks.after_fast` runs in task group 5, once per work item.

## Hard rules

❌ **DON'T**:

- Don't judge whether the work is small enough, or move it to another flow. The user chose.
- Don't write production code before the red tests fail for the right reason.
- Don't stop for approval before the merge request.
- Don't delete a criterion from the owning spec: strike it through with the reason.
- Don't create an `openspec/` change or a `specs/mini/` workspace.

✅ **DO**:

- Keep everything for the item in `specs/fast/<id>-<slug>/`, so a later bug finds its requirements
  by ID.
- Quote what a MODIFIED or REMOVED requirement replaces, with a stable locator.
- Keep the diff inside the predicted files, or say why not.
