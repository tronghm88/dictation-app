---
name: speckit-ext
description: "Find, install, configure, update or remove SpecKit extensions from the Techvify catalog; change a core SpecKit command for this project only (e.g. 'every plan must include a data-migration section') without forking it; or start a new extension to contribute. Use when the user mentions SpecKit extensions, the extension catalog, adding a capability to the SpecKit workflow, or customising a /speckit-* command."
argument-hint: "search [q] | add <id> | remove <id> | update [<id>] | list | customize <command> \"<what to change>\" | new <id>"
user-invocable: true
disable-model-invocation: false
---

# SpecKit extensions

Everything goes through one script, run from the project root:

```bash
bash .specify/scripts/bash/speckit-ext.sh <subcommand> ...
```

It fetches the Techvify catalog with git (the engineer's existing GitLab credentials),
verifies each extension against the hash CI recorded, and installs it with the `tspecify`
engine. It is also usable without Claude Code; the steps below add what a script cannot:
asking the right questions and writing the project-specific content.

## User input

```text
$ARGUMENTS
```

Work out which of the tasks below the user wants. If it is ambiguous, ask one question.

## Ground rules

- **Never edit engine-owned copies**: `.specify/extensions/<id>/` (except `<id>-config.yml`),
  `.specify/presets/<id>/`, and the `.claude/skills/speckit-*` files an extension or preset
  registered. They are regenerated. Edit the source: the config file, the customisation in
  `.specify/custom/presets/`, or the extension in a `speckit-extensions` checkout.
- **No secrets in any file.** Configuration names environment variables
  (`SPECKIT_<EXT>_*`); tell the user which ones to export. Never ask them to paste a token.
- **Confirm before deleting anything**: `remove`, and `prune` of old skill copies.
- Do not commit or push. Say which files changed and that they should be committed
  (`.specify/techvify-extensions.json`, `.specify/extensions/`, `.specify/custom/`,
  `.claude/skills/`, `.mcp.json`, `.specify/managed-files.json`), so teammates get the same
  setup on clone.
- If the script fails, show its message and stop. Do not work around an integrity-check
  failure; `sync` and try again, and report it if it persists.

## Find: `search`, `info`, `list`

Run the subcommand and summarise it in a short table: id, version, what it is for. For
`list`, call out anything with a newer catalog version.

## Install: `add <id>`

1. `speckit-ext.sh info <id>`. Check `requires.tools`. If a required CLI is missing
   (`command -v <tool>`), say so before installing — the install still works, but the
   commands that need it will not.
2. `speckit-ext.sh add <id>`.
3. **Configure it.** If the output mentions `<id>-config.yml`, read that file and the
   extension's README. For every setting whose right value depends on this project, work
   out a proposal from the codebase (the constitution, `plan.md`, package manifests,
   existing config), then ask the user to confirm or change the proposals in one round
   (AskUserQuestion for choices). Write the answers into `<id>-config.yml`, keeping its
   comments. Leave obvious defaults alone rather than asking about them.
4. If the output lists **superseded copies** (older skills this extension replaces), show
   them and ask before running `speckit-ext.sh prune <id>`.
5. If an MCP server was added, tell the user to restart Claude Code and approve it.
   Finish with the new commands and a one-line example of each.

## Remove: `remove <id>`

Confirm first. `speckit-ext.sh remove <id>` keeps `<id>-config.yml` unless the user asks
for `--purge-config`. MCP servers the extension added are removed only if unchanged.

## Update: `update [<id>]`

`speckit-ext.sh update` installs newer versions from the pinned catalog release;
`update --ref latest` first moves the pin to the newest release tag. Summarise what changed
from each extension's CHANGELOG (in `.specify/extensions/<id>/CHANGELOG.md`).

## Customise a core command for this project: `customize <command> "<what>"`

Use this, not a direct edit of `.claude/skills/speckit-<command>/SKILL.md`. A direct edit
freezes the command: it stops receiving framework fixes. A customisation is combined with
the core command every time it is rebuilt.

1. Pick the strategy from what the user wants:
   - `append` (default) — extra requirements, checks or sections: "plans must also cover…".
   - `prepend` — rules to read before anything else: "never touch the legacy schema".
   - `wrap` — something before *and* after the core steps.
   - `replace` — only if the user explicitly wants to throw the core command away. Say
     that it will then stop receiving upstream fixes, and confirm.
2. `speckit-ext.sh customize <command> --strategy <strategy>`. It prints the file to write,
   `.specify/custom/presets/project-local/commands/speckit.<command>.md`.
3. Write **only this project's delta** below the frontmatter: specific, checkable, in the
   core command's voice. Do not copy text from the core command. Keep the frontmatter.
4. `speckit-ext.sh recompose`, then show the user the end of
   `.claude/skills/speckit-<command>/SKILL.md` so they can see their addition in place.

To undo it: `speckit-ext.sh uncustomize <command>`.

If `materialize-commands.sh` reported a command as **edited in this project**, offer this
path: move the user's edit into a customisation, then
`bash .specify/scripts/bash/materialize-commands.sh --adopt <command>` to go back to the
tracked framework version.

## Contribute a new extension: `new <id>`

Contributions go to the `speckit-extensions` repository, one merge request each.

Every extension starts as a proposal. If this one has not been proposed and agreed yet,
don't start: point the user to `/speckit:propose-extension` (it opens the Forge proposal
form; they can say they will build it, or share what they already built), and come back
here once a maintainer agrees.

1. Ask where their clone is. If they have none:
   `git clone https://gitlab.techvify.dev/ai-marketplace/techvify-speckit-extensions.git`.
2. `speckit-ext.sh new <id> --into <clone> [--name "Display Name"]`. This scaffolds
   `extensions/<id>/` and installs it into the current project for testing.
3. Ask what it should do and when it should trigger. Then write the real command(s) in
   `commands/` (rename `hello.md`), update `extension.yml` (commands, description,
   `requires.tools`, and hooks only if it must run around a core step), `README.md`, and
   `config-template.yml` (or delete it and its `provides.config` block). Reference other
   commands with `__SPECKIT_COMMAND_<NAME>__` tokens (`__SPECKIT_COMMAND_PLAN__`,
   `__SPECKIT_COMMAND_K6_LOAD-TEST__`), never a literal `/speckit-...`, so it works for
   every agent. MCP servers go in `techvify.json`.
4. `speckit-ext.sh dev <clone>/extensions/<id>` re-installs it and runs the CI validator.
   Fix every finding, then try the command in this project.
5. In the clone: `uv run --with pyyaml --with packaging python scripts/build_catalog.py`,
   then tell the user to commit on a branch and open a merge request (see CONTRIBUTING.md).
