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
# format-on-edit.sh — Auto-format files after Claude edits them

INPUT=$(cat)
FILE_PATH=$(echo "$INPUT" | jq -r '.tool_input.file_path // empty')

if [ -z "$FILE_PATH" ]; then
  exit 0
fi

# Claude sends an ABSOLUTE file_path. Normalise to absolute anyway, so a
# relative payload also works, and never re-prefix an already-absolute path.
#
# This used to pass "$CLAUDE_PROJECT_DIR/$FILE_PATH" to prettier, which for the
# absolute path Claude actually sends produced
# `/repo//repo/frontend/src/x.vue` — a file that does not exist. prettier
# errored, `2>/dev/null` hid it, the hook exited 0, and nothing was ever
# formatted. Silent for as long as it has shipped.
case "$FILE_PATH" in
  /*) ABS_PATH="$FILE_PATH" ;;
  *)  ABS_PATH="${CLAUDE_PROJECT_DIR:-.}/$FILE_PATH" ;;
esac

# Only format frontend files that Prettier supports
case "$ABS_PATH" in
  *.ts|*.js|*.vue|*.json|*.css|*.scss|*.html|*.md)
    # Only inside the frontend workspace — that is where the prettier config is.
    if [[ "$ABS_PATH" == *"/frontend/"* ]]; then
      [ -f "$ABS_PATH" ] || exit 0
      cd "${CLAUDE_PROJECT_DIR:-.}/frontend" 2>/dev/null || exit 0
      npx prettier --write "$ABS_PATH" >/dev/null 2>&1 || {
        # Report rather than vanish: a formatter that quietly does nothing is
        # indistinguishable from one that is working.
        echo "format-on-edit: prettier failed on $ABS_PATH" >&2
      }
    fi
    ;;
esac

exit 0
