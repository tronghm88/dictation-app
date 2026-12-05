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
# catalogue-lookup-gate.sh — PreToolUse on Edit|Write
#
# Enforces Constitution Principle IV.A "Catalogue Lookup Before Every New
# Element". Blocks Edit/Write operations on `frontend/src/domains/**/*.vue`
# that introduce a raw framework primitive when a shared wrapper exists.
#
# Forbidden patterns (each has a shared-component equivalent — see
# .github/skills/shared-component-reuse/SKILL.md decision tree):
#
#   <router-link        → BaseLink (handles internal routes + external + mailto + tel)
#   <a href=…           → BaseLink
#   <a :href=…          → BaseLink
#   <v-btn              → BaseBtn
#   <v-checkbox         → BaseCheckbox
#   <v-switch           → BaseToggle
#   <v-dialog           → BaseDialog or dialog/PromiseDialog
#   <v-alert            → InfoAlert
#   <v-snackbar         → useToast() composable (ToastQueue mounted in layout)
#   <v-pagination       → BasePagination
#   v-html              → RichTextDisplay (sanitises via DOMPurify)
#
# We do NOT forbid Vuetify input primitives that have no project wrapper:
# `<v-text-field>`, `<v-select>`, `<v-textarea>`, `<v-autocomplete>` are
# explicitly allowed per the SKILL (no shared wrapper exists for those).
#
# A change is BLOCKED only when it INTRODUCES a forbidden primitive — refactors
# of existing usages are not blocked, only net-new additions.
#
# Bypass mechanisms (all logged to stderr):
#   - Set CLAUDE_CATALOGUE_GATE=off in env
#   - File contains `shared-fallback-skip: <reason>` comment anywhere
#   - Line immediately above the primitive has `<!-- shared-fallback: <reason> -->`
#
# Exit codes:
#   0 — allow (no rule matched, or all introductions are justified)
#   2 — block (PreToolUse blocking exit code; stderr explains)
#
# Fail-open on internal errors (missing jq, malformed input) — only block on
# the explicit "introduces a raw primitive without justification" case.

set -u

INPUT=$(cat)
TOOL_NAME=$(echo "$INPUT" | jq -r '.tool_name // empty' 2>/dev/null)
FILE_PATH=$(echo "$INPUT" | jq -r '.tool_input.file_path // empty' 2>/dev/null)

# ---------------------------------------------------------------------------
# Rules come from the PROJECT, not from this plugin
# ---------------------------------------------------------------------------
# This gate used to hard-code one project's component catalogue — Vuetify
# primitives mapped to that repo's BaseBtn / BaseLink / InfoAlert wrappers, under
# that repo's frontend/src/domains layout. Every project installing the plugin
# inherited it. A Vue project with the same folder shape but different wrappers
# got blocked for using components it does not have; a Go or Python project
# carried a dead hook.
#
# Projects are independent, so the catalogue is now project-supplied:
#
#   .specify/catalogue-rules.json
#   {
#     "paths": ["*/frontend/src/domains/*.vue"],
#     "rules": [ { "pattern": "<v-btn\\b", "replacement": "BaseBtn" } ],
#     "source_of_truth": ".github/skills/shared-component-reuse/SKILL.md"
#   }
#
# No file → the gate is inert and exits silently. The Vue/Vuetify set that used
# to be hard-coded here ships as .specify/catalogue-rules.example.json.
RULES_FILE="${CLAUDE_PROJECT_DIR:-.}/.specify/catalogue-rules.json"
[ -f "$RULES_FILE" ] || exit 0
command -v jq >/dev/null 2>&1 || exit 0   # fail open, as the header promises

# Gate only the paths the project nominated.
PATH_MATCHED=0
while IFS= read -r glob; do
  [ -n "$glob" ] || continue
  # shellcheck disable=SC2254  # the glob is data: it must stay unquoted here
  case "$FILE_PATH" in
    $glob) PATH_MATCHED=1; break ;;
  esac
done <<EOF
$(jq -r '.paths[]? // empty' "$RULES_FILE" 2>/dev/null)
EOF
[ "$PATH_MATCHED" -eq 1 ] || exit 0

# Env bypass
if [ "${CLAUDE_CATALOGUE_GATE:-}" = "off" ]; then
  echo "catalogue-lookup-gate: bypassed via CLAUDE_CATALOGUE_GATE=off for $FILE_PATH" >&2
  exit 0
fi

# Worktrees are isolated; don't gate them
case "$FILE_PATH" in
  *.claude/worktrees/*) exit 0 ;;
esac

# Extract the proposed new content for Write, and old/new for Edit.
NEW_CONTENT=""
OLD_CONTENT=""
case "$TOOL_NAME" in
  Write)
    NEW_CONTENT=$(echo "$INPUT" | jq -r '.tool_input.content // empty' 2>/dev/null)
    if [ -f "$FILE_PATH" ]; then
      OLD_CONTENT=$(cat "$FILE_PATH" 2>/dev/null || echo "")
    fi
    ;;
  Edit)
    NEW_CONTENT=$(echo "$INPUT" | jq -r '.tool_input.new_string // empty' 2>/dev/null)
    OLD_CONTENT=$(echo "$INPUT" | jq -r '.tool_input.old_string // empty' 2>/dev/null)
    ;;
  *)
    exit 0
    ;;
esac

if [ -z "$NEW_CONTENT" ]; then
  exit 0
fi

# File-wide skip marker (matches the existing skill-gate-bypass pattern)
if echo "$NEW_CONTENT" | grep -q "shared-fallback-skip:"; then
  REASON=$(echo "$NEW_CONTENT" | grep -m1 "shared-fallback-skip:" | sed -E 's/.*shared-fallback-skip:[[:space:]]*//')
  echo "catalogue-lookup-gate: bypassed via file marker for $FILE_PATH — reason: $REASON" >&2
  exit 0
fi

# Load the rules into two PARALLEL arrays, deliberately not one
# "regex|replacement" string.
#
# The rules used to be packed into single strings split on the first `|`. An ERE
# alternation contains `|` too, so the `<a href=…>` rule — the only one whose
# regex needs one — was silently truncated to `<a[[:space:]]+[^>]*\b(href`, an
# unbalanced group. `grep -cE` then exited 2, a `|| echo 0` swallowed the error,
# both counts became 0, and the rule could never fire. Dead from the day it was
# written, and it read as passing. Reading the two fields as separate JSON keys
# makes that class of bug impossible.
#
# Index i in PATTERNS pairs with index i in REPLACEMENTS.
# Read pattern and replacement as ALTERNATING RAW LINES, not @tsv.
#
# `@tsv` escapes backslashes, so a regex like `<v-btn\b` came back as
# `<v-btn\\b` and grep then hunted for a literal backslash — every rule matched
# nothing. `jq -r` emits the string verbatim. (Consequence: a pattern may not
# contain a newline. None of these do, and an ERE for a single tag never needs
# one.)
declare -a PATTERNS=()
declare -a REPLACEMENTS=()
while IFS= read -r _pat && IFS= read -r _rep; do
  [ -n "$_pat" ] || continue
  PATTERNS+=("$_pat")
  REPLACEMENTS+=("${_rep:-a shared component}")
done <<EOF
$(jq -r '.rules[]? | select(.pattern != null) | .pattern, (.replacement // "a shared component")' "$RULES_FILE" 2>/dev/null)
EOF

if [ "${#PATTERNS[@]}" -eq 0 ]; then
  exit 0
fi

SOURCE_OF_TRUTH=$(jq -r '.source_of_truth // empty' "$RULES_FILE" 2>/dev/null)

# Count matches, treating an INVALID regex as loud rather than as zero matches.
# grep exits 0 on match, 1 on no match, >1 on error; the old `|| echo 0` mapped
# all three onto "no violation", which is how the broken rule stayed hidden.
count_matches() {
  local pattern="$1" text="$2" out rc
  out=$(printf '%s\n' "$text" | grep -cE "$pattern" 2>/dev/null)
  rc=$?
  if [ "$rc" -gt 1 ]; then
    echo "catalogue-lookup-gate: INVALID REGEX, rule skipped: $pattern" >&2
    printf 'x'   # sentinel — the caller skips the rule rather than scoring it 0
    return 0
  fi
  printf '%s' "$out" | tr -d '[:space:]'
}

VIOLATIONS=()

for i in $(seq 0 $(( ${#PATTERNS[@]} - 1 ))); do
  PATTERN="${PATTERNS[$i]}"
  REPLACEMENT="${REPLACEMENTS[$i]}"

  NEW_COUNT=$(count_matches "$PATTERN" "$NEW_CONTENT")
  OLD_COUNT=$(count_matches "$PATTERN" "$OLD_CONTENT")
  # A bad pattern has reported itself; do not let it read as clean.
  if [ "$NEW_COUNT" = "x" ] || [ "$OLD_COUNT" = "x" ]; then
    continue
  fi

  # count_matches already strips whitespace; this only covers an empty result.
  NEW_COUNT=${NEW_COUNT:-0}
  OLD_COUNT=${OLD_COUNT:-0}

  if [ "$NEW_COUNT" -gt "$OLD_COUNT" ]; then
    DELTA=$((NEW_COUNT - OLD_COUNT))

    # Per-line bypass: check whether each NEW occurrence is preceded by
    # a `<!-- shared-fallback: <reason> -->` marker on the previous line.
    # We do this by counting markers in NEW that don't appear in OLD.
    MARKER_NEW=$(echo "$NEW_CONTENT" | grep -cE "shared-fallback:" 2>/dev/null || echo 0)
    MARKER_OLD=$(echo "$OLD_CONTENT" | grep -cE "shared-fallback:" 2>/dev/null || echo 0)
    MARKER_NEW=$(echo "$MARKER_NEW" | tr -d '[:space:]')
    MARKER_OLD=$(echo "$MARKER_OLD" | tr -d '[:space:]')
    MARKER_NEW=${MARKER_NEW:-0}
    MARKER_OLD=${MARKER_OLD:-0}
    NEW_MARKERS=$((MARKER_NEW - MARKER_OLD))

    UNJUSTIFIED=$((DELTA - NEW_MARKERS))
    if [ "$UNJUSTIFIED" -gt 0 ]; then
      VIOLATIONS+=("$PATTERN → $REPLACEMENT ($UNJUSTIFIED new unjustified occurrence(s))")
    fi
  fi
done

if [ ${#VIOLATIONS[@]} -eq 0 ]; then
  exit 0
fi

{
  echo "BLOCKED: Edit/Write on $FILE_PATH"
  echo ""
  echo "Catalogue lookup — use the shared component, not the raw primitive"
  echo ""
  echo "This file introduces a raw framework primitive that your project's"
  echo "catalogue already wraps. Replace each one below, or justify it."
  echo ""
  for v in "${VIOLATIONS[@]}"; do
    echo "  - $v"
  done
  echo ""
  echo "Rules: .specify/catalogue-rules.json"
  [ -n "$SOURCE_OF_TRUTH" ] && echo "Source of truth: $SOURCE_OF_TRUTH"
  echo ""
  echo "Bypass for legitimate cases:"
  echo "  - Inline:  <!-- shared-fallback: <reason> --> on the line ABOVE each primitive"
  echo "  - File:    add a // shared-fallback-skip: <reason> comment anywhere in the file"
  echo "  - Env:     export CLAUDE_CATALOGUE_GATE=off"
  echo ""
  echo "Inline bypass example:"
  echo "  <!-- shared-fallback: BaseLink doesn't support the <area> element for image maps -->"
  echo "  <a href=\"...\" coords=\"...\">...</a>"
} >&2

exit 2
