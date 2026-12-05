---
name: "speckit-execute-tests"
description: "Execute the current feature's test-cases.md against the running app, show what would be posted to Azure DevOps, and post it only after you approve — pass comments on the user story with screenshot evidence; fail creates (or reuses) a Bug linked to the story. Runs the cases with the speckit:test-case-executor agent (report: ado)."
argument-hint: "Optional scope (e.g. 'P1', 'TC-001,TC-002', 'US2'), --story <id>, --dry-run, --post <run>"
compatibility: "Requires spec-kit project structure with .specify/ directory"
metadata:
  author: "github-spec-kit"
  flow: "feature"
  source: "templates/commands/execute-tests.md"
user-invocable: true
disable-model-invocation: false
---


## Purpose

Reads `{FEATURE_DIR}/test-cases.md`, resolves the parent user story ID and app base URL, then hands everything to the **speckit:test-case-executor** agent with `report: ado` — it drives the browser through the Playwright MCP, captures screenshots, and **holds** each result's evidence in an outbox (`.specify/.ado-outbox/<run>/`). Nothing is posted yet.

Then you see what would be posted — which story gets a comment, which bugs would be opened or commented — and you decide: post all, post some, or post nothing. Only an approved post reaches Azure DevOps, through `.specify/scripts/bash/ado-evidence.sh`:

Pass → one comment per TC on the parent user story, with the end-state screenshot embedded.
Fail → one Bug work item per failed TC, linked as a child of the user story; on re-run, an existing open bug for the same TC is reused with a fresh comment instead of creating a duplicate.

The script itself refuses every write until the run file says `ADO_APPROVED=1`, which this command adds only after your answer. Screenshots stay only in the outbox (git-ignored); each case's files are deleted once it is posted, and the whole outbox when you decline.

## Position in the SpecKit Workflow

```text
/speckit-specify
/speckit-test-cases     → produces test-cases.md
/speckit-clarify        (optional)
/speckit-preplan
/speckit-plan
/speckit-tasks
/speckit-analyze
/speckit-checklist
/speckit-implement
/speckit-testing        DEV — project test commands + test cases in local mode; sanity gate before the MR
/speckit-execute-tests  ← YOU ARE HERE (QA) — runs test-cases.md 1:1, logs evidence to ADO
```

Feature specs live under `.specify/features/{workitem}-{name}/`.

`/speckit-testing` and `/speckit-execute-tests` are complementary, not duplicates — they belong to **different actors at different points** in the lifecycle:

- **`/speckit-testing`** — **DEV-run**. Runs the project's own test commands, then the same test cases through the same executor in `report: local` mode, producing `qa-report.md`. Used by the developer as a sanity gate before opening a PR. No ADO writes.
- **`/speckit-execute-tests`** — **QA-run**. Runs the **exact test cases authored in `test-cases.md`** one-to-one against the deployed app and, once the QA engineer approves, writes formal evidence into Azure DevOps. Pass → comment on the user story; fail → Bug work item linked to the story (with screenshot attached via `az rest`). This is the formal verification step that gates acceptance.

## User Input

```text
$ARGUMENTS
```

Examples:

- *(empty)* — run the full suite of in-scope TCs.
- `P1` — only P1 test cases.
- `TC-001,TC-002,TC-007` — only the listed cases.
- `US2` — only TCs under user story 2.
- `--story 2487` — override the user story ID (in case the feature dir's leading number doesn't match).
- `--base-url https://localhost:3000` — override the app base URL.
- `negative only` — only Type: Negative cases (smoke test for validation).
- `--dry-run` — run every case, show the preview and print the exact ADO requests; nothing is written to ADO and nothing is asked. The run stays held, so `--post <run>` can send it later.
- `--post <run>` — post a run held earlier (a dry run, a declined or headless run): skips running the cases. `<run>` is the folder name under `.specify/.ado-outbox/`.

## Prerequisites — STOP and ask the user if any are missing

1. **`test-cases.md` exists** in the current feature directory. If not, ask whether to run `/speckit-test-cases` first.
2. **The Playwright MCP server is available** (`mcp__playwright__browser_navigate` is callable). `/speckit-init` adds it to the project's `.mcp.json`; if it is missing, ask the user to re-run `/speckit-init` and restart the session.
3. **Signed in to Azure DevOps** — `az login` to the organisation's tenant, or `AZURE_DEVOPS_EXT_PAT` set (a PAT with Work Items read & write):
   ```bash
   [ -n "${AZURE_DEVOPS_EXT_PAT:-}" ] || az account show --query name -o tsv >/dev/null 2>&1 || { echo "Run: az login (or set AZURE_DEVOPS_EXT_PAT)"; exit 1; }
   ```
4. **The app is running.** Don't hardcode `localhost:3000`. Resolve from `plan.md`, the constitution, or `--base-url`. Warn the user before falling back to a default.
5. **The feature has been implemented.** `tasks.md` should show implementation phases complete; otherwise the run will be all-red.
6. **Authentication setup**, if the feature is behind login. Document is project-specific — read the project's `docs/QA_*.md` or constitution. Do not assume credentials. The executor agent accepts an `auth_setup` path.

## Pre-Execution Checks

**Check for extension hooks (before execution)**:

- Check if `.specify/extensions.yml` exists in the project root.
- If it exists, read it and look for entries under the `hooks.before_execute_tests` key.
- If the YAML cannot be parsed or is invalid, skip hook checking silently and continue normally.
- Filter out hooks where `enabled` is explicitly `false`. Treat hooks without an `enabled` field as enabled by default.
- For each remaining hook, do **not** attempt to interpret or evaluate hook `condition` expressions.
- When constructing slash commands from hook command names, replace dots (`.`) with hyphens (`-`).
- For each executable hook, output the optional/mandatory hook block per the SpecKit convention.
- If no hooks are registered or `.specify/extensions.yml` does not exist, skip silently.

## Execution Steps

**`--post <run>`** — post a held run instead of running cases: `OUTBOX=.specify/.ado-outbox/<run>`
(missing → STOP: nothing is held under that name). Read org, project and story from
`$OUTBOX/target.env`, show them, write the run file as in Step 7 (dry run 0), and continue at
Step 9. Do not re-run the cases.

### 1. Resolve the feature directory

Run `.specify/scripts/bash/check-prerequisites.sh --json` and parse `FEATURE_DIR`. Fall back to `.specify/feature.json` if the script is unavailable. Abort if neither resolves.

### 2. Verify `test-cases.md` exists

Read `{FEATURE_DIR}/test-cases.md`. If missing, prompt:

> "No `test-cases.md` in `{FEATURE_DIR}`. Run `/speckit-test-cases` first to generate it, then re-run this command. Want me to run it now?"

Abort if the user says no.

### 3. Resolve the user story ID

In order:

1. `$ARGUMENTS` contains `--story <id>` → use that.
2. `test-cases.md` has `**Feature**: #NNNN` in its header → use that.
3. The feature directory name starts with a numeric work item ID (e.g. `2487-search-for-a-vacancy`) → use that.

If none of the three yield an integer, abort with a clear message asking the user to supply `--story <id>`.

### 4. Resolve the base URL

In order:

1. `$ARGUMENTS` contains `--base-url <url>` → use it.
2. `{FEATURE_DIR}/plan.md` has an explicit "Base URL" or "Target URL" line → use it.
3. Read the project constitution / `CLAUDE.md` for a documented dev URL.
4. **Last resort**: `https://localhost:3000`. Warn before using.

Verify the URL responds 2xx/3xx via `curl -sk -o /dev/null -w "%{http_code}\n" "$BASE_URL"`. Warn (don't abort) if it doesn't — the executor will surface a clearer error per TC.

### 5. Resolve ADO org and project

In order — the project's own record first, because the `az` defaults belong to the machine and
may point at another client's project:

1. The project's docs: the constitution, `CLAUDE.md`, `plan.md` or project memory
   (`reference_azure_devops`) naming `dev.azure.com/<org>/<project>`.
2. `az devops configure --list` (the `organization` and `project` lines under `[defaults]`).
3. Both found and they **differ** → show both and ask which one. Never pick for the user: the wrong
   one writes comments and bugs into another project.
4. Neither → ask the user once. Pass the answer to the agent; change the machine-wide `az`
   defaults only if the user asks to.

URL-decode the project name when needed (e.g. `My%20Project` → `My Project`). A `--dry-run`
still reads the story and searches for open bugs, so it proves the org, project and story are
right before a live run.

### 6. Resolve the scope filter

Pass `$ARGUMENTS` minus any `--story` / `--base-url` / `--dry-run` / `--post` flags to the agent as `scope`. Empty = full suite.

Preview what the filter selects (and catch a filter that matches nothing) before spawning:

```bash
bash .specify/scripts/bash/test-cases-json.sh "$FEATURE_DIR/test-cases.md" --scope "<scope>" | jq -r '"\(.cases | length) of \(.total) cases: \([.cases[].id] | join(", "))"'
```

### 7. Print the resolved context

```text
Resolved context
----------------
feature_dir:     <path>
test_cases_path: <path>
base_url:        <url>
user_story_id:   #<id>          https://dev.azure.com/<org>/<project>/_workitems/edit/<id>
ado_org:         <org>
ado_project:     <project>
scope:           <filter or "full suite">
auth_setup:      <path or "none">
ado_writes:      held for your approval | dry run
```

If anything looks wrong, the user can interrupt before the agent starts.

Then write the run file the evidence script reads on every call, and the outbox the executor
holds the evidence in. The run file keeps the target and the dry-run setting fixed: environment
variables do not carry between shell calls, and a lost dry-run flag must never turn into live
writes. It has **no** `ADO_APPROVED` line — without it the script sends nothing.

```bash
for f in .specify/.ado-run.env .specify/.ado-outbox/; do grep -qxF "$f" .gitignore 2>/dev/null || echo "$f" >> .gitignore; done
printf 'ADO_ORG=%s\nADO_PROJECT="%s"\nADO_DRY_RUN=%s\n' "<org>" "<project>" "<1 if --dry-run, else 0>" > .specify/.ado-run.env
RUN=$(date -u +%Y%m%dT%H%M%SZ); OUTBOX="$PWD/.specify/.ado-outbox/$RUN"
mkdir -p "$OUTBOX" && chmod 700 "$OUTBOX"
printf 'ADO_ORG=%s\nADO_PROJECT="%s"\nSTORY=%s\n' "<org>" "<project>" "<story id>" > "$OUTBOX/target.env"
echo "$RUN $OUTBOX"
```

### 8. Spawn the executor agent

```text
Agent(
  subagent_type = "speckit:test-case-executor",
  description   = "Execute test cases, hold the evidence",
  prompt        = <<<
    report:          ado
    feature_dir:     <abs path>
    test_cases_path: <abs path>
    base_url:        <url>
    user_story_id:   <id>
    outbox:          <abs path of $OUTBOX>
    run_id:          <$RUN>
    scope:           <filter>
    auth_setup:      <path or "none">
  >>>
)
```

Wait for it to complete. Do not run it in the background — the user wants to see the result table.
Show the agent's summary table verbatim.

### 9. Preview what would be posted

```bash
bash .specify/scripts/bash/ado-evidence.sh plan "$OUTBOX"
```

It prints one row per held case — a comment on the story, a "still failing" comment on an open
bug, or a new bug with its title and severity. It only reads (the open-bug search), so it also
proves the sign-in and the target. "Not signed in" or any error → STOP: keep the outbox, delete
the run file, and tell the user to sign in and run `/speckit-execute-tests --post <run>`.
"nothing held" (every case skipped) → delete the outbox and the run file, go to Step 12.

### 10. Ask before posting — the user decides

Show the preview table with the target on top:
`Azure DevOps: https://dev.azure.com/<org>/<project> · user story #<id>`.

- **`--dry-run`** → do not ask. Run `bash .specify/scripts/bash/ado-evidence.sh post "$OUTBOX"`:
  the run file says dry run, so it prints each request and sends none. Keep the outbox and tell
  the user `--post <run>` sends it for real. Go to Step 11.
- **Otherwise ask with `AskUserQuestion`** (one question, header "Post to ADO"):
  "Post these <N> results to Azure DevOps (<org>/<project>, story #<id>)?"
  - **Post all** — every held case.
  - **Choose cases** — then ask which (a multi-select of the held case ids when there are 4 or
    fewer; otherwise ask the user to type them, e.g. `TC-001,TC-003`).
  - **Show the posts first** — print each held `*.html` (the comment and repro text; the image
    goes where `{{SCREENSHOT}}` is), then ask again.
  - **Don't post** — `rm -rf "$OUTBOX"`; nothing is sent. Go to Step 11.
- **You cannot ask** (no `AskUserQuestion`, e.g. a headless `claude -p` run) → do not post. Keep
  the outbox and tell the user to run `/speckit-execute-tests --post <run>` in an interactive
  session.

Only after the user picked **Post all** or named the cases in this conversation:

```bash
printf 'ADO_APPROVED=1\n' >> .specify/.ado-run.env
bash .specify/scripts/bash/ado-evidence.sh post "$OUTBOX" [TC-001,TC-003]   # no list = all
```

It prints one line per posted case (`TC-003: new bug #4567, child of #2487`). A case that failed
to post stays in the outbox and is named in the error; posted cases leave it, and the outbox is
removed once empty. Cases the user did not choose stay held — say so, with `--post <run>` to
send them later or `rm -rf .specify/.ado-outbox/<run>` to discard.

Always delete the run file when this step ends, whatever happened: `rm -f .specify/.ado-run.env`.

### 11. Surface the result

The agent's table, then what was posted (or "nothing posted — declined / dry run / held"), with
ADO links:

```text
Pass comments posted to: https://dev.azure.com/<org>/<project>/_workitems/edit/<story_id>

Bugs:
  - #4567 (new)     https://dev.azure.com/<org>/<project>/_workitems/edit/4567   [TC-003]
  - #4501 (reused)  https://dev.azure.com/<org>/<project>/_workitems/edit/4501   [TC-004]

Run summary: <feature_dir>/qa-runs/<timestamp>.md
```

### 12. Recommend next steps

- All passed → "Ready to open PR. The pass evidence is on US #<id>."
- Some failed → "<N> bugs created/updated. Devs can track via US #<id>'s linked items. Re-run `/speckit-execute-tests` after fixes — open bugs will receive new comments rather than duplicate."
- All failed → "0 / N passed. Likely a precondition issue — verify the app is reachable at `<base_url>` and authentication is set up."

## Post-Execution Checks

**Check for extension hooks (after execution)**:

Check `hooks.after_execute_tests` in `.specify/extensions.yml`. Same conventions as the pre-execution check above.

## Hard rules

❌ **DON'T**:

- Don't run Playwright directly from this command — delegate to the agent.
- Don't post anything the user has not approved in this conversation, and never add `ADO_APPROVED=1` to the run file before their answer. A dry run, a headless run and "Don't post" send nothing.
- Don't write screenshots anywhere except the outbox; don't commit `.specify/.ado-outbox/`.
- Don't create a bug without linking it to the user story.
- Don't push a fresh bug when an open one already exists for the same TC + story — `ado-evidence.sh post` searches again at post time; don't override it.
- Don't auto-commit `qa-runs/<timestamp>.md` — let the user decide.
- Never commit `.specify/.ado-run.env`; it exists only while this command runs.

✅ **DO**:

- Re-run after fixing a failing TC: a pass comments on the user story, and the previously open bug is closed by the dev — the executor never closes bugs (a flaky pass must not close a real bug).
- Use `--dry-run` the first time on a new project to see the exact requests before anything is written.
