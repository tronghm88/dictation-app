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
# compact-context.sh — Re-inject critical context after compaction
#
# Two things were wrong here, and they compounded.
#
# 1. `cat <<'CONTEXT'` — a QUOTED heredoc delimiter disables expansion, so the
#    last two lines were handed to the model as the literal text
#    `$(cd "$CLAUDE_PROJECT_DIR" && git branch --show-current …)` rather than the
#    branch name. Every compaction, in every project.
#
# 2. The rules were another project's. `Either<Error, T>`, `$t() / useI18n()`,
#    `Client not School, Employer not SchoolEmployer` and "13 principles, 16
#    rules" all come from one Vue/.NET codebase this plugin was extracted from.
#    Shipping them told every project — Go, Python, a plain static site — to obey
#    constraints that do not apply and to expect a constitution it may not have.
#
# So: state only what this hook can actually know, and read the project's real
# principles out of its own constitution instead of asserting someone else's.

PROJECT_DIR="${CLAUDE_PROJECT_DIR:-.}"
CONSTITUTION="$PROJECT_DIR/.specify/memory/constitution.md"

branch=$(cd "$PROJECT_DIR" 2>/dev/null && git branch --show-current 2>/dev/null)
[ -n "$branch" ] || branch="unknown"

commits=$(cd "$PROJECT_DIR" 2>/dev/null && git log --oneline -3 2>/dev/null)
[ -n "$commits" ] || commits="none"

echo "Post-compaction reminders:"

if [ -f "$CONSTITUTION" ]; then
  echo "- Re-read .specify/memory/constitution.md before writing code. Its sections:"
  # Headings only — enough to recall what the project committed to without
  # replaying the whole file into a freshly compacted context.
  grep -E '^#{2,3} .' "$CONSTITUTION" 2>/dev/null \
    | sed -e 's/^#\{2,3\} */    · /' \
    | head -12
else
  echo "- This project has no .specify/memory/constitution.md."
  echo "  Run /speckit-constitution to author one before writing code."
fi

echo "- Run trace_path (direction=inbound) on a symbol before editing it, and detect_changes before committing."
echo "- Current branch: $branch"
echo "- Recent commits:"
printf '%s\n' "$commits" | sed 's/^/    /'

exit 0
