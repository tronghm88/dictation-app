#!/bin/bash
# --- defer to the project's own copy, if /speckit:init materialised one -------
# Both this plugin copy and .claude/hooks/speckit/<name> are wired to the same event
# once a project owns a copy. The project copy wins; this one exits quietly.
# Compare RESOLVED paths, not raw strings. `$0` is whatever the caller typed:
# a relative path, a symlinked one (/tmp -> /private/tmp on macOS), or a
# CLAUDE_PROJECT_DIR with a trailing slash all produce a different spelling of
# the same file. The old `[ "$0" != "$__speckit_own" ]` string compare then read
# "a project copy exists and I am not it" while looking straight at itself, and
# the hook exited 0 — silently disabling ALL of them, project copy included,
# with no output to suggest anything had happened.
__speckit_own="${CLAUDE_PROJECT_DIR:-}/.claude/hooks/speckit/$(basename "$0")"
__speckit_norm() {
  # dirname -P + basename: normalises `.`, `..` and symlinks without needing
  # realpath/readlink -f, neither of which is portable to macOS bash 3.2.
  local __d
  __d=$(CDPATH="" cd "$(dirname "$1")" 2>/dev/null && pwd -P) || return 1
  printf '%s/%s' "$__d" "$(basename "$1")"
}
if [ -n "${CLAUDE_PROJECT_DIR:-}" ] && [ -f "$__speckit_own" ] \
   && [ "$(__speckit_norm "$0")" != "$(__speckit_norm "$__speckit_own")" ]; then
  exit 0
fi
# figma-fetch-tracker.sh — PostToolUse on Figma MCP data-fetch calls
#
# Records timestamps when the agent fetches design context for a
# Figma node, so the skill-load-gate can verify the right node was
# fetched recently before any .vue under domains/ is edited.
#
# Tracks calls to:
#   mcp__figma__get_design_context
#   mcp__figma__get_screenshot
#   mcp__figma__get_metadata
#   mcp__figma__get_variable_defs
#
# Node IDs are stored in .claude/.context-loads.json under .figma.
# Must fail-open (exit 0) on any internal error.

set -u

INPUT=$(cat)
TOOL_NAME=$(echo "$INPUT" | jq -r '.tool_name // empty' 2>/dev/null)

case "$TOOL_NAME" in
  mcp__figma__get_design_context|mcp__figma__get_screenshot|mcp__figma__get_metadata|mcp__figma__get_variable_defs)
    ;;
  *)
    exit 0
    ;;
esac

# Figma MCP node IDs come through as nodeId, node_id, or sometimes inside an
# array of nodeIds. Try the common keys; bail if none found.
NODE_ID=$(echo "$INPUT" | jq -r '
  .tool_input.nodeId //
  .tool_input.node_id //
  (.tool_input.nodeIds // [] | .[0]) //
  empty
' 2>/dev/null)

if [ -z "$NODE_ID" ] || [ "$NODE_ID" = "null" ]; then
  exit 0
fi

STATE_FILE="$CLAUDE_PROJECT_DIR/.claude/.context-loads.json"
NOW=$(date -u +"%Y-%m-%dT%H:%M:%SZ")

if [ ! -f "$STATE_FILE" ]; then
  echo '{"skills":{},"figma":{}}' > "$STATE_FILE"
fi

TMP=$(mktemp)
if jq --arg node "$NODE_ID" --arg now "$NOW" \
     '.figma[$node] = $now' \
     "$STATE_FILE" > "$TMP" 2>/dev/null; then
  mv "$TMP" "$STATE_FILE"
else
  rm -f "$TMP"
fi

exit 0
