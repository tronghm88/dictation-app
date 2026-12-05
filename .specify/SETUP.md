# Project setup (after cloning)

This project was scaffolded with **Techvify SpecKit + Claude Code**. Cloning
brings the *config* — `.claude/` (skills + hooks), `.specify/`, and `.mcp.json` —
but **not** the external CLI tools and credentials those pieces call at runtime.

> Most hooks **fail-open**: if a tool is missing they skip and exit 0, so a fresh
> clone runs without errors — but several gates quietly do nothing until you
> install their dependencies. Run the bootstrap to make them enforce.

```bash
bash .specify/scripts/bash/bootstrap.sh          # install + verify everything scriptable
CHECK_ONLY=1 bash .specify/scripts/bash/bootstrap.sh   # report only, change nothing
```

## CLI tools the hooks call (not installed by `git clone`)

| Tool | Used by | Without it |
|---|---|---|
| `jq` | most hooks | gates silently no-op |
| `skillspector` | the SKILL.md security gate | the skill scan never fires |
| `node` / `npx` | codebase-memory-mcp & Azure DevOps MCP, prettier | those features dead |
| `uv` / `uvx` | markitdown MCP | markitdown unavailable |
| code index | codebase-memory-mcp tools + index hook | ask the agent to "index this project" once |

## Extensions

If this project uses SpecKit extensions (`.specify/extensions/`), they are already
installed and committed — nothing to do on clone. Adding or updating one
(`/speckit-ext add|update`, or `bash .specify/scripts/bash/speckit-ext.sh ...`) needs
`git` access to the speckit-extensions repo and `uv` (for the `tspecify` engine).
Extensions that bring an MCP server add it to `.mcp.json`; approve it on next launch.

## MCP servers (`.mcp.json`)

Approve the project MCP servers when Claude Code prompts on first launch (or
pre-enable them in `.claude/settings.local.json`).

- **`codebase-memory-mcp`** — needs `npx` + an index (ask the agent to "index this project", or run `codebase-memory-mcp cli index_repository --repo-path .`).
- **`markitdown`** — needs `uvx` (Python `uv`).
- **`ado`** (Azure DevOps) — runs `@azure-devops/mcp ${ADO_ORG:-<org>} --authentication interactive`.
  The org defaults to the value baked in at init, but is portable: set
  `export ADO_ORG=your-org` to point it elsewhere (no file edit needed). Needs an
  interactive Azure DevOps login on first use (`az login`).
- **`figma`** — points at Figma's local **Dev Mode MCP server**
  (`http://127.0.0.1:3845/mcp`). Requires a paid Figma Dev/Full seat and the
  Figma desktop app running with *Preferences → Enable Dev Mode MCP server* ON.
  If your Figma build exposes SSE instead, change the url to
  `http://127.0.0.1:3845/sse` in `.mcp.json`.

> Until Figma is reachable, the skill-load gate may **block** edits to files that
> declare a Figma node until that node is fetched. Add a
> `// skill-gate-bypass: <reason>` marker to such a file, or set
> `CLAUDE_SKILL_GATE=off`, for components with no Figma source.

## The SKILL.md security gate

`skillspector-scan.sh` runs **NVIDIA SkillSpector** on every `SKILL.md` you
write/edit and classifies it:

| Verdict | Trigger | Result |
|---|---|---|
| BLOCK | HIGH/CRITICAL severity, `DO_NOT_INSTALL`, or score > `SKILLSPECTOR_BLOCK_SCORE` (default 50) | edit blocked |
| CAUTION | MEDIUM severity | visible, non-blocking |
| SAFE | otherwise | visible, non-blocking |

Tuning / bypass (env): `SKILLSPECTOR_GATE=off`, `SKILLSPECTOR_BLOCK_SCORE=<0-100>`.

### Optional: LLM-backed scanning

The hook runs **static-only** (`--no-llm`) for speed. LLM mode catches semantic /
obfuscated threats static rules miss, at the cost of latency + tokens on every
edit. To enable: remove `--no-llm` from `.claude/hooks/skillspector-scan.sh` and
set a provider + key (`SKILLSPECTOR_PROVIDER=anthropic` + `ANTHROPIC_API_KEY`, or
`openai` + `OPENAI_API_KEY`, or `nv_inference`/`nv_build` + `NVIDIA_INFERENCE_KEY`).
Recommended: keep `--no-llm` in the hook and run full scans manually / in CI:
`SKILLSPECTOR_PROVIDER=anthropic skillspector scan .claude/skills/<name>`.
