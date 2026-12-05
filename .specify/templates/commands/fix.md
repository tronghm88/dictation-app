---
author: Techvify
description: Drive a reported bug to a verified fix — triage, failing test, minimal change, regression proof, spec writeback, and evidence back to the tracker. Entry point of the bug-fix cycle.
handoffs:
  - label: Run Acceptance
    agent: speckit.execute-tests
    prompt: Re-run the originating test case against the running app and post evidence to the tracker.
    send: true
scripts:
   sh: scripts/bash/check-prerequisites.sh --json --bugfix
   ps: scripts/powershell/check-prerequisites.ps1 -Json -Bugfix
---

## User Input

```text
{ARGS}
```

You **MUST** consider the user input before proceeding (if not empty).

## Purpose

The bug path of the **fast flow** — reached directly, or from `__SPECKIT_COMMAND_FAST__` when it
classifies a request as a bug — and the lean counterpart to the feature flow
(`specify → plan → tasks → implement`). Small features and small business changes take the fast
flow's other path; a bug takes this one, because its contract is already written:

> A feature needs a spec because nobody has said yet what it should do.
> A bug already has one — the spec of the thing it broke. It needs a **root cause**,
> a **failing test**, and the **smallest change** that turns that test green.

Running bugs through the feature flow produces its shape whether or not it fits. One real
one-line UI bug came out as **7 artifacts and 465 lines** — including a `data-model.md`
containing only "N/A" and a `spec.md` that invented *"User Story 1 (Priority: P1)"* whose three
requirements were **already written, verbatim,** in the story it regressed. This flow produces
**one file** plus a permanent regression test.

## Two entry doors

| Door | Trigger |
|---|---|
| **Human-reported** | `__SPECKIT_COMMAND_FIX__ 4941` — QA filed a bug |
| **Machine-detected** | `__SPECKIT_COMMAND_EXECUTE_TESTS__` failed a test case and filed a bug → that bug enters here |

Both converge on the same pipeline. For the machine-detected door the originating `TC-NNN` is
known, so §7's "re-run the originating test case" is exact rather than inferred.

## Pipeline

```text
     ┌─ resolve bug + workspace ─┐
     │                            │
__SPECKIT_COMMAND_TRIAGE__ ──> verdict? ──> BY-DESIGN / SPEC-GAP / CANNOT-REPRO / DUPLICATE ──> stop
     │                            (3 of 5 verdicts write no code)
     ├─ tier? ──> T3 ──> escalate out to the feature flow
     │
     ├─ GATE (T2 only): verdict + root cause agreed?
     │
__SPECKIT_COMMAND_REPRODUCE__ ──> red test ──> fails for the right reason? ──no──> back to triage
     │
__SPECKIT_COMMAND_IMPLEMENT__ ──> smallest change ──> green + diff ⊆ predicted set? ──no──> back
     │
   regression ──> spec/docs writeback ──> __SPECKIT_COMMAND_EXECUTE_TESTS__ ──> MR + evidence ──> Resolved
                  (amend the oracle, or
                   split the extra scope out)
```

## Resuming

This skill is **idempotent and resumable** — bug fixes get interrupted, and re-running should not
redo triage or overwrite a red test.

On entry, read `{BUGFIX_DIR}/bugfix.md` if it exists and resume at the first unfilled stage:

| State found | Resume at |
|---|---|
| No `bugfix.md` | Step 1 (create workspace) |
| §2 empty | Step 2 (triage) |
| §2 filled, §5 empty | Step 4 (reproduce) |
| §5 filled with a confirmed red test | Step 6 (implement) |
| §7 checks ticked | Step 8 (writeback) |

`--resume <stage>` forces a specific stage (`triage`, `reproduce`, `implement`, `writeback`,
`close`) — used by the `bugfix` workflow, which runs the earlier stages as its own steps and
then hands over here.

Never silently redo a completed stage: overwriting a §5 red test loses the evidence that the
later green result means anything. If a stage must genuinely be redone, say so and why.

## Prerequisites

1. A tracker MCP is configured (Azure DevOps / Jira / Linear) — or the bug is pasted inline.
2. codebase-memory-mcp is available for blast-radius analysis, or you accept a hand-traced blast radius and say so.
3. For the regression stage: the app is reachable and the e2e suite runs.

## Pre-Execution Checks

**Check for extension hooks (before fix)**:

- Check if `.specify/extensions.yml` exists in the project root.
- If it exists, read it and look for entries under the `hooks.before_fix` key.
- If the YAML cannot be parsed or is invalid, skip hook checking silently and continue normally.
- Filter out hooks where `enabled` is explicitly `false`. Treat hooks without an `enabled` field as enabled by default.
- For each remaining hook, do **not** attempt to interpret or evaluate hook `condition` expressions.
- For each executable hook, output the optional/mandatory hook block per the SpecKit convention.
- If no hooks are registered or `.specify/extensions.yml` does not exist, skip silently.

## Workflow

### Step 1 — Resolve the bug and create the workspace

Resolve the bug ID from `{ARGS}`, or from the current branch when empty. Fetch the work item
and identify the **oracle story** — the parent link, or an explicit "regression against #NNNN".

```bash
.specify/scripts/bash/create-bugfix.sh --bug <id> --slug '<short-kebab-title>' --oracle <story-id> --json
```

This creates branch `fix/<id>-<slug>`, directory `specs/fix/<id>-<slug>/`, a `bugfix.md` from
the template, and persists the directory into `.specify/feature.json` so the existing
`__SPECKIT_COMMAND_TASKS__`, `__SPECKIT_COMMAND_IMPLEMENT__` and `__SPECKIT_COMMAND_ANALYZE__` resolve it without modification.

If the script reports the oracle unresolved, do not proceed as if it were a regression. Triage
decides which case it is: **SPEC-GAP** (a spec exists but does not cover this) or **NO-SPEC** (the
project has no spec corpus, so the contract must come from a lower rung of the oracle ladder).

### Step 2 — Triage

Run `__SPECKIT_COMMAND_TRIAGE__` for this bug. Wait for it. It writes §1–§4 and returns a verdict and tier.

**Honour the verdict.** Three of five write no code:

- **BY-DESIGN** → comment the quoted contract on the work item, propose closing, stop.
- **SPEC-GAP** → stop. It is a change request: recommend `__SPECKIT_COMMAND_FAST__` if it is small
  (≤5 ACs, no schema/API change, no new journey), otherwise `__SPECKIT_COMMAND_CLARIFY__` + the
  feature flow — and let the user choose. Do not "just fix it".
- **CANNOT-REPRODUCE** → comment asking for env/build/steps, park, stop.
- **DUPLICATE** → link and stop.

**Honour the tier.** **T3** leaves this flow entirely — report that the bug is a design problem
and hand off to the feature flow.

### Step 3 — Gate (T2 only)

For T2, present verdict, quoted AC, root cause, and blast radius, and ask for approve/reject
before any code changes. On reject, stop and take the correction back into triage.

**T1 skips this gate** — single file, no schema change, low risk, with a red test about to prove
the diagnosis anyway.

Surface HIGH/CRITICAL risk to the user even for T1.

### Step 4 — Reproduce (red)

Run `__SPECKIT_COMMAND_REPRODUCE__`. If it reports the test would not fail, or failed for the wrong reason,
return to Step 2 — the root cause is wrong. Do not proceed to a fix on a diagnosis the test
refuses to confirm.

### Step 5 — Fix tasks

Write §6 of `bugfix.md`, ordered red → fix → green:

- **T1** — keep the checklist inline in §6. Three to five tasks. Do **not** generate a `tasks.md`;
  a separate task file for a one-file change is the exact overhead this flow removes.
- **T2** — produce a proper `tasks.md` and reference it from §6. Resolve the workspace with
  `.specify/scripts/bash/setup-tasks.sh --json --bugfix` — **the `--bugfix` flag is required
  here**: without it the script aborts on the `plan.md` a bug fix deliberately does not have.
  It reads `bugfix.md` §3 (root cause) and §4 (blast radius) in place of a plan.

Every task names an exact file path. Include an explicit task for each **d=1 dependent** from §4
that needs updating — those are the callers that will otherwise break.

### Step 6 — Implement

Confirm the workspace first:

```bash
{SCRIPT}
```

`--bugfix` requires `bugfix.md` in place of `plan.md` and never requires `tasks.md`.

**Implement inline here — do not delegate to `__SPECKIT_COMMAND_IMPLEMENT__`.** That skill's contract is
`check-prerequisites.sh --json --require-tasks --include-tasks`, which hard-fails without both
`plan.md` and `tasks.md`. A bug fix has neither on purpose, so calling it aborts by demanding a
`plan.md` that will never exist. Work directly from §6's task list instead.

One constraint governs this step:

> **The smallest change that turns the red test green.**

No drive-by refactors, no renames, no "while I'm here" tidying, no reformatting of untouched
lines. Improvements you spot are worth capturing — note them at the end of §8 as follow-ups, in
the bug's own diff they only obscure what fixed what and widen the review.

### Step 7 — Verify, including diff scope

Fill §7. All five checks:

1. The red test from §5 now passes.
2. The full unit suite is green.
3. `detect_changes({project})` — the changed file set is a **subset of §4's predicted set**.
4. The affected e2e module is green (`/e2e-run` or the project's runner).
5. The originating test case is re-run.

Check 3 is the one that is easy to skip and shouldn't be. A diff wider than predicted means
either the blast radius was wrong or the fix wandered — both need saying out loud, not
absorbing. List any unexpected file and justify it individually.

If the e2e run fails **elsewhere**, the fix has side effects the impact analysis missed: revert,
re-tier as T3, and report.

### Step 8 — Spec & docs writeback

The flow **reads** the oracle spec in triage; here it **writes back**. Fill §9.

Ask one question: **did the fix change observable behaviour beyond the AC's literal words?**

- **No** — the fix restored specified behaviour. Nothing to amend. Tick "no" and move on.
- **Yes** — the extra behaviour is now undocumented product scope. Choose, explicitly:
  1. **Amend the oracle spec** — add or clarify the AC, dated, citing this bug as the reason; or
  2. **Split it out** — the extra work becomes its own work item and leaves this fix.

Inventing a requirement inside the bug artifact and leaving the oracle untouched is not one of
the options. It is how a spec goes stale while looking maintained, and it puts the *next* bug's
triage on a false oracle.

Then update, only where the fix actually warrants it:

- **Oracle `test-cases.md`** — add a case covering this regression so QA's formal suite includes
  it. Note that test-cases may live apart from the spec (e.g. `.specify/features/<id>/test-cases.md`
  while the spec sits in `specs/<id>-<slug>/`); look in both.
- **Agent context** — run `.specify/scripts/bash/update-agent-context.sh` if the project has it,
  but only when the fix changed stack, structure, or a convention. A one-line render fix does not
  touch `CLAUDE.md`.
- **Other docs** — architecture notes, e2e tag docs (the new `@bug-<id>` pairing), component
  catalogues.

Finally, run the **contradiction check**: re-read `bugfix.md` end to end and confirm nothing in
it conflicts with anything else in it, or with the oracle. This catches the failure mode where a
late scope extension contradicts a success criterion written earlier in the same file.

State whether writeback rides in the fix's MR or a separate one — do not leave it implicit.

### Step 9 — Close the loop

1. Fill §8: every guard now standing between this bug and its return.
2. Re-run the originating test case with `__SPECKIT_COMMAND_EXECUTE_TESTS__ --story <oracle-id>` so formal
   evidence lands on the work item.
3. Open the MR/PR. Link bug ↔ MR. Reference the contract and the regression test — and if
   the contract was **DERIVED** (oracle rung 3), say so in the MR description. That is where
   a reviewer disagrees, since the flow no longer stops to ask.
4. Propose transitioning the bug to Resolved.

**On the bug's state: propose, don't presume.** `__SPECKIT_COMMAND_EXECUTE_TESTS__` deliberately files bugs
but never closes them — a v1 choice made so a flaky test cannot auto-close live defects. That
reasoning applies here too. Report the evidence and let a human close, unless the project has
explicitly opted in to auto-transition.

### Step 10 — Report

```text
Bug #<id> — <title>          [<TIER>]
Verdict:   CONFIRMED  ·  Oracle #<story> <path>:<line>
Root cause: <symbol> — <file>:<line>
Fix:        <n> file(s), <n> lines   (predicted <n>) ✓ within blast radius
Tests:      <path> ✓   e2e @bug-<id> ✓   suite ✓
Writeback: <oracle spec amended | no behaviour change beyond AC | split to #NNNN>
Evidence:   posted to #<story>        MR: <url>
Artifact:   specs/fix/<id>-<slug>/bugfix.md   (<n> lines, 1 file)

Bug state: awaiting human close (evidence attached)
```

## Post-Execution Checks

Check `hooks.after_fix` in `.specify/extensions.yml`. Same conventions as the pre-execution check.

## Hard rules

❌ **DON'T**:

- **Don't author a spec or user stories for a bug.** Cite the AC that exists. If none exists, the
  verdict is SPEC-GAP — a change request for `__SPECKIT_COMMAND_FAST__` or the feature flow, not a
  creative-writing prompt.
- Don't produce `research.md`, `data-model.md`, `quickstart.md`, or `plan.md` for a bug fix. If
  the change genuinely needs design artifacts, it is T3 and belongs in the feature flow.
- Don't fill a template section with "N/A" — delete it.
- Don't fix before a red test exists and fails for the right reason.
- Don't expand the diff beyond what the test requires.
- Don't auto-close the work item.
- Don't skip the inbound `trace_path` before editing, or `detect_changes` after.
- **Don't leave the oracle spec stale.** If the fix changed behaviour the AC didn't describe,
  amend the spec or split the scope out — never invent the requirement inside `bugfix.md` and
  leave the story that owns it untouched.
- Don't rewrite `CLAUDE.md` for a fix that changed no convention. Writeback is targeted, not reflexive.

✅ **DO**:

- Let three of the five verdicts end the flow without code. Most value here is in **not**
  writing a fix.
- Escalate T3 out loud rather than patching a design flaw.
- Leave behind a permanent, tagged regression test — the one durable output.
- Record accepted coverage gaps in §8 instead of implying full coverage.
