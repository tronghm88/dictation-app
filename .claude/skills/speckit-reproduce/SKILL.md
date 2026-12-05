---
name: "speckit-reproduce"
description: "Turn a triaged bug into a failing test that fails for the reason triage identified, before any production code is touched."
argument-hint: "Optional: unit-only | e2e-only"
compatibility: "Requires spec-kit project structure with .specify/ directory"
metadata:
  author: "Techvify"
  flow: "fast"
  source: "templates/commands/reproduce.md"
user-invocable: true
disable-model-invocation: false
---


## User Input

```text
$ARGUMENTS
```

You **MUST** consider the user input before proceeding (if not empty).

## Purpose

Converts a confirmed bug into an **executable assertion**. This is the stage that makes the rest
of the flow automatable: without a red test, "is it fixed?" is a human judgement call, and
"will it come back?" has no answer.

Two outputs, both durable:

1. A **failing test at the root-cause layer** — fast, precise, runs on every commit.
2. A **failing e2e scenario** tagged `@regression @bug-<id>` — proves the user-visible path.

The test must fail **for the reason triage identified**. A test that fails for an unrelated
reason (bad fixture, wrong selector, missing mock) is worse than no test: it will pass once the
incidental cause is fixed and report a bug as resolved while it is still live.

## Prerequisites — STOP and ask if any are missing

1. `{BUGFIX_DIR}/bugfix.md` exists with **§2 Verdict = CONFIRMED** and §3 Root cause filled.
   If the verdict is anything else, this stage should not run — say which verdict and stop.
2. A root-cause symbol and file are named in §3. Without one, you cannot choose the test layer;
   go back to `/speckit-triage`.

## Pre-Execution Checks

**Check for extension hooks (before reproduce)**:

- Check if `.specify/extensions.yml` exists in the project root.
- If it exists, read it and look for entries under the `hooks.before_reproduce` key.
- If the YAML cannot be parsed or is invalid, skip hook checking silently and continue normally.
- Filter out hooks where `enabled` is explicitly `false`. Treat hooks without an `enabled` field as enabled by default.
- For each remaining hook, do **not** attempt to interpret or evaluate hook `condition` expressions.
- For each executable hook, output the optional/mandatory hook block per the SpecKit convention.
- If no hooks are registered or `.specify/extensions.yml` does not exist, skip silently.

## Workflow

### Step 1 — Resolve context

Run `.specify/scripts/bash/check-prerequisites.sh --json --bugfix` and parse `FEATURE_DIR`. The
bug-fix flow persists `specs/fix/<id>-<slug>` into `.specify/feature.json`, so this resolves
correctly; `--bugfix` validates against `bugfix.md` rather than the `plan.md` a bug fix does not
have. Read `bugfix.md` §2–§4: the quoted AC, the root-cause symbol, the predicted file set.

### Step 2 — Choose the test layer

Pick the **narrowest layer that can observe the defect**:

| Root cause is in | Test layer |
|---|---|
| A component's render/template | component test beside it (`__tests__/<Component>.spec.*`) |
| A pure function / mapper / validator | unit test on that function |
| A handler / query / service | service or integration test |
| A contract between layers | contract test |
| Only observable through the assembled UI | e2e scenario (and say why no narrower layer works) |

Do not reach for e2e when a component test suffices — but **do** add the e2e scenario as well
whenever the bug was user-visible, because that is the guard QA will trust.

### Step 3 — Discover the project's own test conventions

Never invent a test style. Before writing:

- Find the **nearest sibling test** to the root-cause file and match its structure, mount/setup
  helpers, and naming exactly.
- For e2e, read the project's own guide if present (e.g. `e2e/docs/CREATING-TESTS.md`) and
  inspect existing `.feature` files for the tag vocabulary and step phrasing already in use.
- Locate where runnable e2e feature files actually live. Do not assume — in a project laid out
  as `e2e/specs/<id>-<slug>/` those directories may hold only `spec.md` and seed-data notes,
  while the runnable `.feature` files sit flat in `e2e/src/features/<slug>.feature`. Write into
  the **existing** feature file for the affected module rather than creating a new directory.

### Step 4 — Write the failing test

Assert on **the AC quoted in §2**, phrased as the requirement, not as the current bug. The test
should read as "this is what must be true", so it stays meaningful long after the bug is
forgotten.

Cover three cases where they apply — they are cheap here and they are where regressions hide:

- the reported case (the contract is satisfied),
- the empty/absent case (the contract's hide-when-empty or default rule),
- the adjacent behaviour the fix must not disturb.

#### When the contract was derived, not written (oracle rung 2 or 3)

If triage could not quote a written acceptance criterion, the bug test alone is not enough. Add
**characterization tests** (also called pinning tests) before touching production code:

- They assert the behaviour of the code **as it is today** — not as it ought to be.
- They must **pass before and after** the fix. Their job is to prove the change was narrow.
- Derive which behaviour to pin from §4's blast radius: every `d=1` dependent that the fix could
  plausibly disturb deserves one.

This is the safety net that replaces the written spec. Without a spec you cannot prove the fix is
*correct*; with characterization tests you can at least prove it is *contained* — and that is what
you are able to promise a client honestly.

Record them in §5 separately from the bug test, since they have the opposite pass/fail signature.

For the e2e scenario, append to the existing feature file and tag it:

```gherkin
@regression @bug-4941
Scenario: <the AC restated as observable behaviour>
```

`@regression` is likely already an established tag — reuse it as-is. `@bug-<id>` is the pairing
this flow introduces; if the project documents its tags, add it there too.

### Step 5 — Run it and prove it fails correctly

Run the new test(s) and **read the failure output**. Then verify all three:

1. It **fails** — a passing test means the bug is not where triage said, or is not reproducible
   at this layer.
2. It fails on **your assertion**, not on a setup/fixture/selector error.
3. The failure message describes the actual defect.

Record the verbatim failure output in §5 of `bugfix.md` — it is the evidence that the later
green result means something.

**If it does not fail, or fails for the wrong reason: stop and return to `/speckit-triage`.**
The root cause in §3 is wrong. Do not adjust the test until it fails; that fabricates agreement
with a wrong diagnosis. Say plainly that triage needs revisiting and why.

### Step 6 — Write §5 of `bugfix.md`

Fill test path, e2e scenario path + tags, and the verbatim failure message. Leave §6–§8 alone.

### Step 7 — Report

```text
Red test written for Bug #<id>
  unit/component: <path>          FAILS: "<assertion message>"
  e2e:            <path> @bug-<id>  FAILS: "<assertion message>"

Fails for the right reason: YES
Next: /speckit-implement  (smallest change that turns these green)
```

## Post-Execution Checks

Check `hooks.after_reproduce` in `.specify/extensions.yml`. Same conventions as the pre-execution check.

## Hard rules

❌ **DON'T**:

- Don't touch production code in this stage. Red first, always — a fix written before the test
  cannot be shown to have fixed anything.
- Don't accept a test that passes on first run. Investigate why.
- Don't weaken an assertion to make it fail (e.g. asserting on an unrelated absent element).
- Don't create a new e2e directory when the module's feature file already exists.
- Don't write the test against the bug's symptom text; write it against the AC.

✅ **DO**:

- Match the nearest sibling test's conventions exactly.
- Assert the requirement, so the test outlives the bug.
- Record the verbatim failure output as evidence.
- Return to triage when the test refuses to fail — that is a finding, not an obstacle.
