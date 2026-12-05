---
name: "speckit-preplan"
description: "Pre-analyse a feature by cross-referencing the user story with Figma designs, then resolve the data-model mismatches with the user before specifying. Runs FIRST — before /speckit-specify."
argument-hint: "Work-item ID, URL, or pasted user story to pre-analyse"
compatibility: "Requires spec-kit project structure with .specify/ directory"
metadata:
  author: "github-spec-kit"
  flow: "feature"
  source: "templates/commands/preplan.md"
user-invocable: true
disable-model-invocation: false
---


## User Input

```text
$ARGUMENTS
```

You **MUST** consider the user input before proceeding (if not empty).

## Purpose

`/speckit-preplan` runs BEFORE `/speckit-specify`. It cross-references the user story (from a work-item tracker such as Azure DevOps, Jira, or Linear) against the Figma design to detect mismatches — fields shown in the design but not in the story, fields described in the story but not designed, naming inconsistencies, and visual states with no behavioural acceptance criteria.

Output is a `preplan.md` artefact that `/speckit-specify` consumes as its source of truth.

## Workflow

### Step 0 — Confirm the code index

If codebase-memory-mcp is configured for the project, confirm the repo is in the graph before anything else. Downstream SpecKit steps (plan, tasks, implement) rely on it for blast radius, so it must cover current code.

1. Call `list_projects` and look for this repo.
2. If it is absent, call `index_repository({repo_path: "<repo root>"})` and wait for it to finish before continuing to Step 1.
3. State the outcome in one line, e.g. `"Code index present."` — on failure, surface the error and stop; do not proceed without a graph.

An already-indexed repo needs no refresh: a background watcher re-indexes incrementally on git changes. Only reindex explicitly after a large `git pull` that the watcher may not have picked up. If codebase-memory-mcp is not configured for the project, skip this step.

### Step 1 — Resolve Feature Context

Parse `$ARGUMENTS` to determine the feature source. Accept any of:
- A work-item ID (e.g. `4209`, `ENG-123`) — fetch via the configured work-item MCP (Azure DevOps / Jira / Linear).
- A direct URL to the work item.
- Pasted user-story content.
- No argument → infer from the current git branch (e.g. `feature/4209-foo` → work-item `4209`).

If you cannot resolve the feature context, STOP and ask the user.

### Step 2 — Create Feature Directory

Resolve `{FEATURE_DIR}` from the prerequisites script. If the directory does not yet exist, create it (e.g. `specs/feature/{id}-{slug}/`). The slug should be derived from the work-item title.

### Step 3 — Build Figma Inventory

For every Figma URL referenced in the work item:
1. Use the Figma MCP `get_metadata` to enumerate frames/screens.
2. Use `get_screenshot` to capture each screen.
3. Use `get_design_context` for component/code-connect hints.

Record one row per screen in a Figma Inventory table: `Screen | Node ID | Purpose | Implied data fields`.

### Step 4 — Extract Data Model from Story

Read the work-item description and acceptance criteria. List every entity, field, and constraint mentioned. For each, note: type, required/optional, validation rules, source (story line).

### Step 5 — Extract Data Model from Figma

For each Figma screen, list every input, label, badge, dropdown option, and read-only value. For each, note: type (text/select/date/file), required/optional (asterisk or annotation), constraints (max length, format hints).

### Step 6 — Compare and Classify Mismatches

Produce a Mismatch table. Classify every difference as:
- **Story-only** (in story, not in design) — likely missing UI.
- **Design-only** (in design, not in story) — likely missing acceptance criteria.
- **Naming drift** (same concept, different label) — needs canonical name.
- **Type/constraint drift** (e.g. story says "phone string", design shows country-code picker).

### Step 7 — Resolve the Mismatches With the User (interactive)

A mismatch list handed back as homework is not pre-analysis. Most rows in Step 6 are decidable in
one exchange, and every row decided here is a field the spec gets right instead of guessing. So
**ask** — do not write the questions to disk and stop.

Build an internal queue from the Step 6 table, ordered by impact: rows that change the data model
or add an acceptance criterion come before rows that only settle a label. Ask **at most 5**
questions; if more rows remain, take the top 5 by (impact × uncertainty) and leave the rest for
Open Questions.

Present **exactly one question at a time** — never reveal the queue. Lead with the resolution you
recommend and one or two sentences of reasoning drawn from the story, the design, and the existing
code. Then render the options as a table:

```
**Recommended:** Option A — <why this is the right call here>

| Option | Description |
|--------|-------------|
| A | <resolution A> |
| B | <resolution B> |
| C | <resolution C, up to 5> |
| Defer | PO/designer must decide — record as an open question |
| Short | Provide a different short answer (<=5 words) |
```

Then: `Reply with the option letter, accept with "yes" / "recommended", or give your own short answer.`

Option sets by mismatch class — adapt the wording to the actual field, never offer them verbatim:

| Class | Offer |
|---|---|
| **Story-only** | A: design a UI surface for it · B: backend-only, no UI this feature · C: out of scope |
| **Design-only** | A: add an acceptance criterion for it · B: out of scope — design runs ahead · C: already covered by another AC |
| **Naming drift** | A: the story's term is canonical · B: the design's term is canonical · C: a third name (ask for it) |
| **Type/constraint drift** | A: adopt the story's type · B: adopt the design's · C: both, with an explicit conversion rule |

Rules:
- **Do not ask what the answer cannot change.** If a row has one sane reading, record it in the
  Resolution column and move on — a question the user has to think about should earn its place.
- **Defer is a real answer, not a failure.** Choosing it moves the row into Open Questions naming
  who must answer (PO or designer). Never present deferral as the only path.
- After each accepted answer, record it in the Mismatch table's **Resolution** column as
  `<decision> — agreed with user <YYYY-MM-DD>`, so the spec author can tell a settled row from an
  assumed one.
- Never record agreement you did not get, and never answer on the user's behalf for a row you
  chose not to ask about — those stay explicitly unresolved.
- Stop early when the remaining rows no longer matter, or the user says "done" / "no more"; the
  rest become Open Questions.

### Step 8 — Write `{FEATURE_DIR}/preplan.md`

Use this skeleton:

```markdown
# Preplan: <feature title>

**Work item**: <id / url>
**Date**: <YYYY-MM-DD>
**Branch**: <git branch>

## Figma Inventory
| Screen | Node ID | Purpose | Implied data fields |

## Data Model — From Story
| Entity | Field | Type | Required | Source |

## Data Model — From Figma
| Screen | Field | Type | Required | Constraint |

## Mismatches
| Field | Class | Story says | Figma shows | Resolution |
<!-- Resolution: the decision from Step 7, "<decision> — agreed with user <date>", or "deferred → Open Question N" -->

## Open Questions
<!-- Only rows deferred in Step 7. Each names its owner; an empty section is the good outcome. -->
1. (PO) ...
2. (Designer) ...

## Ready-for-Spec Checklist
- [ ] Every mismatch row has a resolution agreed with the user, or an owner in Open Questions.
- [ ] All design-only fields have an acceptance criterion or are explicitly out of scope.
- [ ] All story-only fields have a designed UI surface or are explicitly backend-only.
- [ ] Canonical names agreed for every naming-drift row.
- [ ] No unanswered open question blocks specification.
```

## Completion

After writing `preplan.md`, report three numbers, not one: mismatches found, **resolved with the
user in Step 7**, and deferred as open questions. Name the deferred ones and their owners — a
count alone hides whether the blocker is one label or the whole data model.

> Next step: run `/speckit-specify` — the spec will use `preplan.md` as its foundation.

If nothing was deferred, say so plainly and hand off. If something was, say which specific
decisions the PO/designer owe you, and that specifying now will guess at those fields.
