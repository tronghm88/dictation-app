---
description: "Single-artifact template for a bug fix — replaces the 7-file feature set"
---

# Bug Fix: [SHORT TITLE]

**Bug**: #[BUG-ID] — "[bug title as filed]"
**Branch**: `fix/[bug-id]-[slug]`
**Oracle**: #[STORY-ID] — [`path/to/spec.md`](./…) · [or: NONE FOUND — see Verdict]
**Severity**: [Critical | High | Medium | Low] · **Tier**: [T1 | T2 | T3]
**Created**: [YYYY-MM-DD]

> One file, by design. A bug does not need a spec — the statement of correct behaviour
> already exists somewhere. This artifact **cites** it; it never restates it as a new user
> story. If you find yourself writing "As a user, I want…", stop and establish the contract
> on the oracle ladder instead: a written AC (rung 1), an existing test (rung 2), or a
> derived contract ratified by a named human (rung 3).

## 1. Report

| | |
|---|---|
| **Reported by** | [QA name / `/speckit-execute-tests` TC-NNN] |
| **Environment** | [env + build/commit] |
| **Steps to reproduce** | 1. … 2. … 3. … |
| **Expected** | [what the AC requires] |
| **Actual** | [what happens] |
| **Attachments** | [screenshots / logs referenced on the work item] |

## 2. Verdict

**[CONFIRMED | BY-DESIGN | SPEC-GAP | CANNOT-REPRODUCE | DUPLICATE]**

**Oracle rung**: [1 written AC | 2 existing test | 3 derived from context]

[One paragraph. State how it was verified — reproduced live, or traced in code — and
what the AC says. For anything other than CONFIRMED, this section is the deliverable
and the rest of the file stays empty:]

- **BY-DESIGN** → the contract specifies the observed behaviour. Quote it, close the bug, change no code.
- **SPEC-GAP** → a spec exists for this area but no AC covers this. A change request → `/speckit-fast` if small, otherwise `/speckit-clarify` + the feature flow (the user chooses).
- **CANNOT-REPRODUCE** → what was tried, what is missing. Ask on the work item; park.
- **DUPLICATE** → link the original.

### The contract that was violated

Fill **one** of the three, matching the oracle rung above.

**Rung 1 — written acceptance criterion** *(strongest)*

> [Verbatim quote from the oracle spec, with file and line. This quote is the
> requirement — do not paraphrase it into new FR-NNN identifiers.]

*Source*: `[path/to/spec.md]` line [N]

**Rung 2 — existing test** *(no spec, but the behaviour is asserted somewhere)*

> [Verbatim quote of the assertion that encodes the contract.]

*Source*: `[path/to/test]` line [N]

**Rung 3 — DERIVED from context** *(neither of the above exists)*

> [One sentence: what the behaviour ought to be. Derived, not quoted — say so.]

Evidence it was built from — list what you actually used:

| Source | What it told you |
|---|---|
| Bug report (expected vs actual) | [the reporter's stated intent] |
| Adjacent behaviour | [how sibling fields/routes/components behave] |
| The code's own shape | [types, defaults, validation, i18n keys already present] |
| `trace_path` / `get_code_snippet` | [callers and expected return] |

> A derived contract carries less authority than a quoted one, so it is flagged rather than
> gated: the flow proceeds, characterization tests are mandatory (§5), and the MR description
> must say the contract was derived so a reviewer can disagree there.

## 3. Root cause

[Where the defect actually is, not where the symptom shows. Name the symbol and file.]

**Symbol**: `[functionOrComponent]` — `[path/to/file]:[line]`

| Layer | Field / behaviour | Status |
|---|---|---|
| [e.g. Backend DTO] | [`Grades`] | ✅ present |
| [e.g. Frontend render] | [row for grades] | ❌ **missing — the defect** |

*(This table earns its place only when the bug is "the data exists but isn't used".
Delete it otherwise.)*

## 4. Blast radius

From `trace_path({project, function_name: "[symbol]", direction: "inbound", depth: 2})`:

| Depth | Dependents | Action |
|---|---|---|
| depth-1 | [list — WILL BREAK] | must update |
| depth-2 | [list] | should test |

**Risk**: [LOW / MEDIUM / HIGH / CRITICAL] · **Predicted files changed**: [N]

> The predicted file set is checked against the real diff in §7. A diff wider than
> this table means the fix went beyond the bug.

## 5. Failing test (red first)

Written and confirmed failing **before** any production code changed.

| | |
|---|---|
| **Bug test** (fails → passes) | `[path/to/test]` |
| **e2e scenario** | `[e2e/src/features/<slug>.feature]` — `@regression @bug-[id]` [or N/A] |
| **Fails with** | `[the actual assertion message — proves it fails for the right reason]` |

**Characterization tests** (pass → pass) — required on oracle rung 2 or 3, omit on rung 1:

| Pinned behaviour | Test | Protects which d=1 dependent |
|---|---|---|
| [what it locks in as-is] | `[path]` | [from §4] |

> These assert today's behaviour, not the desired behaviour. They prove the fix was *contained*.
> Without a written spec that is the strongest claim available — say so rather than implying the
> fix is provably correct.

## 6. Fix tasks

T1 keeps this as a short checklist. T2 promotes it to `tasks.md`. T3 is not a bug fix —
escalate to the feature flow.

- [ ] T001 [Red] …
- [ ] T002 [Fix] … — smallest change that turns T001 green. No drive-by refactors.
- [ ] T003 [Green] …

## 7. Verification

| Check | Result |
|---|---|
| Red test from §5 now passes | [ ] |
| Full unit suite green | [ ] |
| `detect_changes` diff ⊆ §4 predicted set | [ ] |
| Affected e2e module green | [ ] |
| Originating test case re-run and evidence posted | [ ] |

**Unexpected files in the diff**: [none | list them and justify each]

## 8. Regression coverage

What now stops this bug returning — the durable output of the whole exercise.

| Guard | Location | Scope |
|---|---|---|
| [unit test] | `[path]` | [the specific assertion] |
| [e2e scenario] | `[path]` `@bug-[id]` | [the user-visible path] |
| [characterization] | `[path]` | [neighbouring behaviour now pinned — rung 2/3 only] |

**Coverage gap knowingly accepted**: [none | what is untested and why]

## 9. Spec & docs writeback

The flow reads the oracle spec — it must also write back when the fix changed what the spec
says. Skipping this is how specs rot: the code moves and the requirement that justified it
doesn't, so the next bug is triaged against a stale oracle.

**Did the fix change observable behaviour beyond the AC's literal words?** [no | yes → below]

| Target | Needed? | Change |
|---|---|---|
| Oracle spec `[path]` | [ ] | [amend/clarify the AC — quote the new wording] |
| Oracle `test-cases.md` | [ ] | [add TC covering this regression, so QA's formal suite includes it] |
| Agent context (`CLAUDE.md` / `AGENTS.md`) | [ ] | [only if the fix changed stack, structure, or a convention] |
| Other docs | [ ] | [ARCHITECTURE.md, e2e tag docs, catalogue entries…] |

### Scope-drift check — read this before ticking "no"

If the fix did **more** than the oracle AC required, that extra behaviour is now
undocumented product scope. Two honest options, no third:

1. **Amend the oracle spec** — add the AC, dated, citing this bug as the reason.
2. **Split it out** — the extra work becomes its own work item and leaves this fix.

What is not acceptable is inventing a requirement inside the bug artifact and leaving the
oracle untouched. A real case: a bug fix added `FR-006` requiring grades on the vacancy list
cards while its own `SC-005` still asserted the cards "remain visually unchanged (no grades
added to the card)" — a self-contradiction inside one file, and the oracle story never learned
that its scope had grown.

**Contradiction check**: does anything written in this file conflict with another statement in
it, or with the oracle? [none found | resolved as follows: …]

**Writeback commits**: [same MR as the fix | separate MR: <url> | none needed because …]
