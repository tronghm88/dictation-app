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
# markitdown-route-gate.sh — PreToolUse on Read
#
# Enforces the markitdown-routing convention: document-shaped files (PDF / Office
# / EPUB / RTF) should be read through the markitdown MCP
# (mcp__markitdown__convert_to_markdown), which returns compact Markdown, instead
# of the raw Read tool — Read can't render these binary formats and, for the ones
# it can, floods the context with raw bytes.
#
# Blocks (PreToolUse exit 2) a Read of a doc-shaped file and tells the agent to
# call convert_to_markdown with a file: URI instead.
#
# Figma is unaffected: design context is fetched via mcp__figma__* tools, never
# the Read tool, so this gate never touches it.
#
# Fail-open: missing jq / no file path → exit 0 (never blocks on malfunction).
# Bypass: set MARKITDOWN_GATE=off in the environment.

set -u

[ "${MARKITDOWN_GATE:-}" = "off" ] && exit 0
command -v jq >/dev/null 2>&1 || exit 0

INPUT=$(cat)
FILE_PATH=$(printf '%s' "$INPUT" | jq -r '.tool_input.file_path // empty' 2>/dev/null)
[ -z "$FILE_PATH" ] && exit 0

# Document-shaped formats markitdown converts well (binary/rich docs Read handles poorly).
case "$(printf '%s' "$FILE_PATH" | tr '[:upper:]' '[:lower:]')" in
  *.pdf|*.docx|*.doc|*.pptx|*.ppt|*.xlsx|*.xls|*.odt|*.odp|*.ods|*.rtf|*.epub)
    echo "📄 Read blocked for a document file — use markitdown instead (returns clean Markdown):" >&2
    echo "   mcp__markitdown__convert_to_markdown({ \"uri\": \"file://$FILE_PATH\" })" >&2
    echo "   Document files only; Figma design context is unaffected. Bypass: MARKITDOWN_GATE=off." >&2
    exit 2
    ;;
esac

exit 0
