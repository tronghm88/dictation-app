---
author: Techvify
description: Verify a reported bug against the original spec's acceptance criteria, classify it, locate the root cause, and assign a fix tier. Runs FIRST in the bug-fix cycle — before /speckit-reproduce.
handoffs:
  - label: Write Failing Test
    agent: speckit.reproduce
    prompt: Turn the confirmed root cause into a failing test, before any production code is changed.
    send: true
---

## User Input

```text
{ARGS}
```

You **MUST** consider the user input before proceeding (if not empty).

## Purpose

The first stage of the fast flow's bug path. Answers four questions, in order, and **stops early**
on any of them:

1. **Is it a bug?** — measured against the acceptance criteria that already exist, not against opinion.
2. **Where is it?** — the root-cause symbol, not the symptom's location.
3. **What will the fix touch?** — blast radius before a line is edited.
4. **How big is this?** — a tier that decides whether the flow runs unattended, gated, or not at all.

Output is the top half of `{BUGFIX_DIR}/bugfix.md` (§1–§4). It authors **no spec and no user
stories** — see Hard Rules.

## Position in the flow

```text
__SPECKIT_COMMAND_FAST__         fast flow — small features and small changes (not bugs)
__SPECKIT_COMMAND_FIX__          bug entry — resolves the bug + creates the workspace
__SPECKIT_COMMAND_TRIAGE__       ← YOU ARE HERE — verdict, root cause, blast radius, tier
   └─ GATE            verdict + root cause agreed? (bypassed for T1)
__SPECKIT_COMMAND_REPRODUCE__    turn it into a failing test
__SPECKIT_COMMAND_IMPLEMENT__    smallest change that turns the test green
__SPECKIT_COMMAND_EXECUTE_TESTS__ re-run the originating test case, evidence to ADO
```

## Pre-Execution Checks

**Check for extension hooks (before triage)**:

- Check if `.specify/extensions.yml` exists in the project root.
- If it exists, read it and look for entries under the `hooks.before_triage` key.
- If the YAML cannot be parsed or is invalid, skip hook checking silently and continue normally.
- Filter out hooks where `enabled` is explicitly `false`. Treat hooks without an `enabled` field as enabled by default.
- For each remaining hook, do **not** attempt to interpret or evaluate hook `condition` expressions.
- For each executable hook, output the optional/mandatory hook block per the SpecKit convention.
- If no hooks are registered or `.specify/extensions.yml` does not exist, skip silently.

## Workflow

### Step 0 — Confirm the code index

If codebase-memory-mcp is configured, call `list_projects` and confirm this repo is indexed;
if it is absent, call `index_repository({repo_path: "<repo root>"})` and wait. Steps 2–4 rely on
the call graph; an unindexed or partial graph produces a confidently wrong blast radius. State the
outcome in one line. On failure, stop — do not continue without a graph. An already-indexed repo
is kept current by the background watcher, so no re-analyze step is needed.

### Step 1 — Resolve the bug and the workspace

Resolve the bug from `{ARGS}`: a work-item ID, a URL, pasted text, or — when empty — the
current branch (`fix/4941-…` → bug `4941`).

Fetch the work item via the configured tracker MCP (Azure DevOps `wit_work_item`, Jira, or
Linear) and extract: title, repro steps, expected vs actual, environment/build, attachments,
severity, **parent link**, and any "regression against #NNNN" reference.

If `{BUGFIX_DIR}` does not exist yet, create the workspace:

```bash
.specify/scripts/bash/create-bugfix.sh --bug <id> --slug '<short-kebab-title>' --oracle <story-id> --json
```

Parse `BUGFIX_DIR`, `BUGFIX_FILE`, `ORACLE_DIR`, `ORACLE_SPEC`, `ORACLE_SPECS`. If it already
exists, read the current `bugfix.md` and continue in place — triage is re-runnable.

`ORACLE_SPEC` is one file. When the oracle is a fast change (or a 0.12–0.14 OpenSpec change) that touched
several capabilities, `ORACLE_SPECS` lists all of its delta specs: read every one and cite the requirement the bug
actually violates, not the first file.

### Step 2 — Resolve the ORACLE, then verify against it

**This is the step the whole flow is built around.** A bug is a claim that behaviour violates a
requirement. Find the requirement before judging the behaviour.

The oracle is the spec of the story the bug regresses (from the parent link, the "regression
against" note, or the feature area). `create-bugfix.sh` searches every location specs are
known to occupy — `specs/<id>-*`, `specs/feature/<id>-*`, `specs/fix/<id>-*`,
`.specify/features/<id>-*`, and the records of small changes: fast changes `specs/fast/<id>-*`
(their delta specs `specs/<capability>/spec.md`; a 0.15.0 one has a single `spec.md`), OpenSpec changes from 0.12–0.14 (`openspec/changes/[archive/<date>-]<id>-*`, their
delta specs), and pre-0.12 `specs/mini/<id>-*` (`mini-spec.md`). Do not assume `specs/feature/`; real stories sit at
the specs root.

Then verify, by whichever is cheaper and conclusive:

- **Live**: drive the app with the Playwright MCP through the reported steps. Record what you observe.
- **Static**: trace the code path with `search_graph({project, query: "<symptom>"})` and read it.

Prefer live reproduction when the bug is user-visible — a claim you have not seen is a claim.

#### When the bug has no parent link — discover the oracle from the code

Older bugs predate the spec flow, or were filed without linking a story. A missing link does
**not** mean a missing spec. Before dropping down the ladder, try to find the spec that owns the
behaviour:

1. **Symptom → symbol.** `search_graph({project, query: "<symptom>"})`, then
   `trace_path({project, function_name: "<suspect>", direction: "both"})` to settle on the symbol
   and file that produce the behaviour.
2. **Symbol → owning spec.** Search the spec corpus for that symbol, its feature area, or its
   file path — the spec that describes this behaviour will name the same entities. Check every
   location specs live in (`specs/<id>-*`, `specs/feature/<id>-*`, `.specify/features/<id>-*`,
   `specs/fast/` — small changes since 0.15 — plus `openspec/specs/` (0.12–0.14) and pre-0.12
   `specs/mini/<id>-*`).
3. **Confirm, don't assume.** The spec must actually describe the behaviour in question, not
   merely mention the component. If it only mentions it in passing, you have not found the oracle.

> codebase-memory-mcp indexes **code**, not specs — it gets you from symptom to symbol, and the
> spec search gets you from symbol to document. Say which spec you landed on and how you got there, so the
> link can be added to the work item afterwards.

If this succeeds you are still on **rung 1** — a written AC, just one you had to find rather than
follow. If it fails and specs exist, that is a genuine **SPEC-GAP**; if no specs exist at all, use
the ladder below.

Now quote the acceptance criterion verbatim into §2, **with file and line**.

#### When there is no spec — the oracle ladder

Brownfield projects often have no spec corpus at all. That does not make every bug a spec-gap; it
means the statement of correct behaviour has to come from somewhere weaker. The flow keeps
going either way — what changes is where the contract came from, and you must say which rung
you used so a reviewer can weigh it.

| Rung | Source of "correct" | Use when | Record in §2 as |
|---|---|---|---|
| **1** | A written acceptance criterion | A spec exists and covers the behaviour | quoted AC + file:line |
| **2** | An existing test that encodes the contract | No spec, but tests assert the behaviour | quoted assertion + test file:line |
| **3** | A contract **derived automatically** from the bug report, adjacent behaviour and the code's own shape | Neither of the above | derived contract + the evidence it was built from |

Take the highest rung available. Never claim a higher rung than you actually used.

> **The graph establishes blast radius, not correctness.** `trace_path` answers "what else
> touches this symbol", never "what should this symbol do". Do not present it as an oracle — on
> rung 3 it tells you what the fix might disturb, which is why rung 3 makes characterization
> tests mandatory (see `__SPECKIT_COMMAND_REPRODUCE__`). That is the safety net that lets a
> derived contract proceed without a human in the loop.

**Rung 3 does not stop the flow.** When nothing is written down, derive the contract from the
context that *is* available and carry on — do not park the bug waiting for someone to answer a
question. Gather, in this order, and record what you used in §2:

1. **The bug report itself** — the reporter's expected vs actual is a statement of intent.
2. **Adjacent behaviour** — how do sibling fields, routes, or components in the same feature
   behave? Consistency with the surrounding code is usually the intended contract.
3. **The code's own shape** — types, defaults, validation, i18n keys already present. A field that
   is captured, typed and labelled but never displayed tells you what was meant.
4. **`trace_path` / `get_code_snippet`** on the suspect symbol — what calls it and what it
   is expected to return.

State the derived contract as one sentence in §2, marked **DERIVED**, listing the evidence above
it. Then proceed to `__SPECKIT_COMMAND_REPRODUCE__` exactly as on rungs 1 and 2.

The derived contract is a **finding to be reviewed, not a blocker**. It is surfaced in the artifact
and called out in the MR description; the MR is where a human disagrees if they are going to.

#### Distinguishing NO-SPEC from SPEC-GAP

These look alike and mean opposite things:

- **SPEC-GAP** — a spec exists for this area and simply does not cover the behaviour. Someone
  decided the scope; this is outside it. That is a change request.
- **NO-SPEC** — the project has no spec corpus to consult. Nobody decided anything. Falling to
  rung 2 or 3 is legitimate; routing it to the feature flow as "new scope" would be wrong.

Check which case you are in before classifying: if `specs/` (or `.specify/features/`) contains
**no** specs at all, it is NO-SPEC, not SPEC-GAP.

If you cannot establish a contract on any rung, the verdict is not CONFIRMED.

### Step 3 — Classify (five outcomes, three of them terminal)

| Verdict | Meaning | Next |
|---|---|---|
| **CONFIRMED** | Behaviour contradicts the contract established on the oracle ladder | continue to Step 4 |
| **BY-DESIGN** | The contract specifies the observed behaviour | **stop.** Quote it, comment on the work item, propose closing. No code. |
| **SPEC-GAP** | A spec exists for this area but no AC covers it | **stop.** It is a change request, not a bug. Recommend, and let the user choose: small (≤5 ACs, no schema/API/new journey) → `__SPECKIT_COMMAND_FAST__`; otherwise `__SPECKIT_COMMAND_CLARIFY__` + the feature flow. |
| **CANNOT-REPRODUCE** | Steps do not yield the reported behaviour | **stop.** Comment asking for env/build/exact steps. Park. |
| **DUPLICATE** | An open bug already covers it | **stop.** Link it. |

Never soften SPEC-GAP into CONFIRMED because a fix looks easy — that silently converts scope
into a bug fix and skips the design conversation. Say which it is.

A rung-3 contract is still CONFIRMED — it just carries less authority, so say so. Mark it
**DERIVED** in §2 with the evidence behind it. The honesty requirement is transparency about the
source, not a pause: a reviewer must be able to see at a glance that the contract was inferred
rather than quoted.

### Step 4 — Root cause and blast radius

Find where the defect **is**, not where it shows:

1. `trace_path({project, function_name: "<suspect>", direction: "both"})` — callers and callees.
2. `trace_path({project, function_name: "<suspect>", direction: "inbound", depth: 2})` —
   **mandatory before any edit is planned.** Record depth-1 (will break) and depth-2 (should test)
   into §4.
3. Predict the file set the fix will touch. §7 later checks the real diff against it.

Surface HIGH or CRITICAL risk to the user explicitly — do not bury it in a table.

### Step 5 — Assign a tier

| Tier | Test | Consequence |
|---|---|---|
| **T1** | one file, no schema/API change, risk LOW, d=1 empty or trivial | gates bypassed — flow runs unattended |
| **T2** | multi-file within one service, or risk MEDIUM+ | gated path, human confirms verdict + root cause |
| **T3** | schema/contract change, multi-service, or the root cause is a design flaw | **leaves the bug flow** — escalate to the full feature flow |

T3 is not a failure; it is the flow refusing to paper over a redesign with a patch. Say so
plainly and hand off.

A rung-3 (derived) contract does not by itself change the tier — tiering is about blast radius,
not about where the contract came from. What it does change is the **evidence burden**:
characterization tests are mandatory (see `__SPECKIT_COMMAND_REPRODUCE__`), and §2 must show the
derivation. Those are what make an unattended rung-3 fix reviewable after the fact.

### Step 6 — Write §1–§4 of `bugfix.md`

Fill sections 1 (Report), 2 (Verdict + quoted AC), 3 (Root cause), 4 (Blast radius) of the
template. Leave §5–§8 as template placeholders for the later stages. Delete template tables
that do not apply rather than filling them with "N/A" — an N/A row is noise, and the flow exists
partly because the old process produced a `data-model.md` containing nothing but N/A.

### Step 7 — Report

```text
Bug #<id> — <title>
Verdict:  <VERDICT>
Oracle:   #<story> <path>:<line>   ("<quoted AC fragment>")
Root cause: <symbol> at <file>:<line>
Blast radius: <n> d=1, <n> d=2 — risk <LEVEL>
Tier:     <T1|T2|T3>  → <unattended | gated | escalate to feature flow>

Next: <the single next command>
```

## Post-Execution Checks

Check `hooks.after_triage` in `.specify/extensions.yml`. Same conventions as the pre-execution check.

## Hard rules

❌ **DON'T**:

- **Don't write a spec or user stories.** No "As a [role], I want…", no invented `FR-NNN`, no
  "User Story 1 (Priority: P1)". The requirement already exists — cite it. This is the single
  most important rule in this skill: a real one-line UI bug once produced a 66-line spec whose
  three "new" requirements were already written, word for word, in the story it regressed.
- Don't declare CONFIRMED without a verbatim AC quote plus file and line.
- Don't skip the inbound `trace_path` because the fix "looks like one line" — one-line fixes to shared symbols are exactly the dangerous case.
- Don't edit production code here. Triage diagnoses; `__SPECKIT_COMMAND_REPRODUCE__` and `__SPECKIT_COMMAND_IMPLEMENT__` change things.
- Don't reclassify a SPEC-GAP as a bug to keep the flow moving.

✅ **DO**:

- Reproduce live when the bug is user-visible.
- Record the failing observation precisely enough that `__SPECKIT_COMMAND_REPRODUCE__` can assert on it.
- Delete inapplicable template sections instead of filling them with N/A.
- State HIGH/CRITICAL risk to the user before proceeding.
