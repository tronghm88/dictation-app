#!/bin/bash
# codebase-memory-index.sh — Nudge the agent to index this repo if the
# codebase-memory-mcp knowledge graph has no project for it yet.
#
# Fires on SessionStart. Emits a one-line hint the agent will see and act on.
#
# Unlike a per-repo index directory, codebase-memory-mcp keeps its graph in a
# shared cache ($CBM_CACHE_DIR, default ~/.cache/codebase-memory-mcp) and a
# background watcher re-indexes incrementally on git changes — so there is no
# staleness threshold to police here, only the first-index case.
#
# We match on the project's `root_path`, NOT its name: the name is a
# path-derived slug (e.g. "Users-me-code-my-app"), not the directory basename,
# so matching on basename gives false "not indexed" nudges.
#
# Fail-open by design: if the CLI is unavailable (npm/npx-only install, or the
# binary is not on PATH) we say nothing rather than nag on every session.

CACHE_DIR="${CBM_CACHE_DIR:-$HOME/.cache/codebase-memory-mcp}"
PROJECT_DIR="${CLAUDE_PROJECT_DIR:-$PWD}"
# Resolve symlinks so the comparison matches the path the indexer recorded.
PROJECT_DIR="$(cd "$PROJECT_DIR" 2>/dev/null && pwd -P || echo "$PROJECT_DIR")"

NUDGE="codebase-memory-mcp has not indexed this repo. Run index_repository({repo_path: \"$PROJECT_DIR\", mode: \"moderate\"}) before relying on search_graph / trace_path / detect_changes, or graph queries will return nothing."

# No CLI on PATH → the MCP server still indexes on demand. Stay quiet unless
# the cache is missing entirely, which means nothing has ever been indexed.
if ! command -v codebase-memory-mcp >/dev/null 2>&1; then
  [ -d "$CACHE_DIR" ] || echo "$NUDGE"
  exit 0
fi

# `cli [--progress] [--json] <tool>` — --json precedes the tool name; there is no --quiet.
projects=$(codebase-memory-mcp cli --json list_projects 2>/dev/null)
if [ -z "$projects" ]; then
  echo "codebase-memory-mcp index not readable. $NUDGE"
  exit 0
fi

# Match the recorded root_path exactly, delimited by quotes.
if ! printf '%s' "$projects" | grep -q "\"$PROJECT_DIR\""; then
  echo "$NUDGE"
fi

exit 0
