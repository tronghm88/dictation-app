---
name: "speckit-spectask"
description: "Transform a work-item (Azure DevOps / Jira / Linear) into ready-to-paste prompts for /speckit-specify and /speckit-plan. The constitution and tech stack are already established — prompts only carry what is unique to the work item."
argument-hint: "Work-item ID, URL, or pasted ticket text to convert into specify+plan prompts"
compatibility: "Requires spec-kit project structure with .specify/ directory"
metadata:
  author: "github-spec-kit"
  flow: "feature"
  source: "templates/commands/spectask.md"
user-invocable: true
disable-model-invocation: false
---


## User Input

```text
$ARGUMENTS
```

You **MUST** consider the user input before proceeding (if not empty).

## Purpose

Bridge work-item trackers (Azure DevOps, Jira, Linear) and SpecKit. Take a work item ID or pasted ticket text and emit two minimal prompts:

1. A **specification prompt** for `/speckit-specify` — 2-4 sentences, WHO/WHAT/WHY, plus a Figma URL if present. No tech stack.
2. A **plan prompt** for `/speckit-plan` — scope + Figma + any non-obvious business rules. No constitution echo, no compliance boilerplate.

The constitution and tech stack are assumed to live in `.specify/memory/constitution.md` — never restate them in either prompt.

## Workflow

### Step 1 — Resolve the work item

Parse `$ARGUMENTS`. Accept any of:
- A bare work-item ID (e.g. `4209`, `ENG-123`).
- A direct URL to the ticket.
- Pasted ticket text (Title + Description + Acceptance Criteria).

If you got an ID or URL, fetch the work item via the configured MCP:
- Azure DevOps → `mcp__ado__wit_work_item` with `action: get`, `id: <id>`, `expand: Relations` (the `ado` server the plugin ships)
- Jira → `mcp__jira__get_issue` (if available)
- Linear → `mcp__linear__get_issue` (if available)

If no MCP is configured for the detected tracker, ask the user to paste the ticket text.

### Step 2 — Extract these fields

- ID
- Title
- Description (Who/What/Why if available)
- Acceptance criteria
- Figma URL (and node ID if encoded as `node-id=N-M`)
- Linked design references / attachments

### Step 3 — Generate the **specify prompt**

2-4 sentences. Format:

> As a [role], I want to [action], so that [outcome]. [Optional: 1 sentence of non-obvious constraint from the AC.] [Design: <Figma URL> if present.]

Rules:
- No tech stack (Vue, .NET, etc.) — that lives in the constitution.
- No compliance / WCAG / responsive boilerplate — those apply to every feature.
- If the description already states WHO/WHAT/WHY, lift it almost verbatim. Don't paraphrase for the sake of it.
- If the AC contains a non-obvious rule that the spec might miss (e.g. "draft auto-saves on step navigation"), append it as a single sentence.

### Step 4 — Generate the **plan prompt**

Three fields only:

```
Scope: <frontend-only | backend-only | full-stack>
Figma: <URL>  (Node ID: <X:Y> if encoded)
Notes: <bullet or sentence — non-obvious business rules, edge cases, integration constraints>
```

Rules for `Notes`:
- Only include things the plan agent cannot infer from the constitution OR the spec.
- Examples worth including: conditional UI based on user type, async/eventing requirements, cross-domain data dependencies, draft-state behaviour.
- Examples to **omit**: "use TypeScript", "follow vertical-slice architecture", "must be responsive", "WCAG AA". These are constitution-level.

If `Notes` would be empty, write `Notes: —`. Don't pad.

### Step 5 — Output

Print a single block:

```markdown
## SpecKit Prompts for #<ID>

### 1. Specification Prompt
**Use with**: `/speckit-specify`

<2-4 sentences>

---

### 2. Plan Prompt
**Use with**: `/speckit-plan`

Scope: <…>
Figma: <…>
Notes: <…>

---

Next steps:
1. (Optional) `/speckit-preplan <ID>` — pre-analyse story vs Figma if you suspect data-model drift.
2. `/speckit-specify` with the specification prompt above.
3. `/speckit-plan` with the plan prompt above.
4. `/speckit-tasks` (automated).
```

## Quality Checks (verify before printing)

- [ ] Specify prompt is 2-4 sentences. WHO/WHAT/WHY clear. No tech stack.
- [ ] Specify prompt includes the Figma URL iff one exists.
- [ ] Plan prompt has exactly three fields: Scope, Figma, Notes.
- [ ] Plan prompt's `Notes` contains nothing that's already in the constitution.
- [ ] Node ID extracted from `node-id=N-M` → `N:M` if Figma URL had one.

## What This Command Will NOT Do

- Repeat the project tech stack (lives in `.specify/memory/constitution.md`).
- Describe the Figma MCP tool workflow (plan agent already knows it).
- Execute `/speckit-specify`, `/speckit-plan`, or any other command.
- Modify the source work item in the tracker.
- Combine specify + plan into a single mega-prompt — they go to different commands.
