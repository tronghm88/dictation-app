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
# protect-files.sh — Block edits to sensitive/generated files

INPUT=$(cat)
FILE_PATH=$(echo "$INPUT" | jq -r '.tool_input.file_path // empty')

if [ -z "$FILE_PATH" ]; then
  exit 0
fi

PROTECTED_PATTERNS=(
  ".env"
  "package-lock.json"
  ".git/"
  "node_modules/"
  "dist/"
  "coverage/"
)

for pattern in "${PROTECTED_PATTERNS[@]}"; do
  if [[ "$FILE_PATH" == *"$pattern"* ]]; then
    echo "Blocked: $FILE_PATH matches protected pattern '$pattern'" >&2
    exit 2
  fi
done

exit 0
