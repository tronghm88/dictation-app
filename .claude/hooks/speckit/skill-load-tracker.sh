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
# skill-load-tracker.sh — PostToolUse on Read and Skill
#
# Records when the agent loads a skill, so skill-load-gate can later verify the skill
# was loaded recently enough. Counted:
#   Read  of <any>/skills/<name>/SKILL.md  (.github, .claude, .agents, plugin caches)
#   Skill tool, tool_input.skill = "<name>" or "<plugin>:<name>" (both recorded)
#   Read  of .specify/memory/constitution.md, under the pseudo-skill `__constitution__`,
#         so the gate can require a fresh read before editing domains/** or backend/api/**.
#
# In a project set up by speckit 0.13–0.14, which also added the openspec-tvf layer, this is
# the one tracker: that layer leaves its own copy unwired once this one handles the Skill tool (it greps for
# tool_input.skill), so keep that field name if this script changes.
#
# Skill loads are tracked in .claude/.context-loads.json (gitignored).
# This script must fail-open (exit 0) on any internal error — never
# block a Read.

set -u

INPUT=$(cat)
[ -n "${CLAUDE_PROJECT_DIR:-}" ] || exit 0
FILE_PATH=$(printf '%s' "$INPUT" | jq -r '.tool_input.file_path // empty' 2>/dev/null)
SKILL=$(printf '%s' "$INPUT" | jq -r '.tool_input.skill // empty' 2>/dev/null)

NAMES=()
case "$FILE_PATH" in
  */skills/*/SKILL.md)
    NAMES+=("$(printf '%s' "$FILE_PATH" | sed -E 's|.*/skills/([^/]+)/SKILL\.md$|\1|')") ;;
  *.specify/memory/constitution.md)
    NAMES+=("__constitution__") ;;
esac
if [ -n "$SKILL" ]; then
  NAMES+=("$SKILL")
  # "plugin:name" also satisfies a gate that names the bare skill
  case "$SKILL" in *:*) NAMES+=("${SKILL##*:}") ;; esac
fi
[ ${#NAMES[@]} -gt 0 ] || exit 0

STATE_FILE="$CLAUDE_PROJECT_DIR/.claude/.context-loads.json"
NOW=$(date -u +"%Y-%m-%dT%H:%M:%SZ")

# Initialise the state file if missing or unreadable
if ! jq -e . "$STATE_FILE" >/dev/null 2>&1; then
  mkdir -p "$(dirname "$STATE_FILE")" 2>/dev/null || exit 0
  echo '{"skills":{},"figma":{}}' > "$STATE_FILE" 2>/dev/null || exit 0
fi

# Update timestamps for every name in one write — fail-open if jq write fails.
# Files before --args: everything after it is a positional string, not an input file.
TMP=$(mktemp) || exit 0
if jq --arg now "$NOW" '.skills = ((.skills // {}) + ($ARGS.positional | map({(.): $now}) | add))' \
     "$STATE_FILE" --args "${NAMES[@]}" > "$TMP" 2>/dev/null; then
  mv "$TMP" "$STATE_FILE"
else
  rm -f "$TMP"
fi

exit 0
