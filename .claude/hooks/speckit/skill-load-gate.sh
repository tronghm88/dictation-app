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
# skill-load-gate.sh — PreToolUse on Edit|Write
#
# Blocks Edit/Write operations on tracked file paths unless the
# relevant project skills were Read recently AND (for .vue files
# under domains/) the file's declared Figma node was fetched recently.
#
# Threshold: 30 minutes. State lives in .claude/.context-loads.json.
#
# Bypass mechanisms (all logged to stderr):
#   - Set CLAUDE_SKILL_GATE=off in env
#   - File contains `skill-gate-bypass: <reason>` comment
#
# Exit codes:
#   0 — allow (no rule matched, or all required context is fresh)
#   2 — block (PreToolUse blocking exit code; stderr explains)
#
# This hook MUST fail-open on internal errors (missing state file,
# jq parse failure, etc.). The only intended block path is the
# explicit "required context not loaded" case.

set -u

THRESHOLD_SECONDS=1800   # 30 minutes
STATE_FILE="$CLAUDE_PROJECT_DIR/.claude/.context-loads.json"

INPUT=$(cat)
FILE_PATH=$(echo "$INPUT" | jq -r '.tool_input.file_path // empty' 2>/dev/null)

if [ -z "$FILE_PATH" ]; then
  exit 0
fi

# Bypass via env var
if [ "${CLAUDE_SKILL_GATE:-}" = "off" ]; then
  echo "skill-load-gate: bypassed via CLAUDE_SKILL_GATE=off for $FILE_PATH" >&2
  exit 0
fi

# Bypass via file-local marker
if [ -f "$FILE_PATH" ] && grep -q "skill-gate-bypass:" "$FILE_PATH" 2>/dev/null; then
  REASON=$(grep -m1 "skill-gate-bypass:" "$FILE_PATH" 2>/dev/null | sed -E 's/.*skill-gate-bypass:[[:space:]]*//')
  echo "skill-load-gate: bypassed via file marker for $FILE_PATH — reason: $REASON" >&2
  exit 0
fi

# Worktrees are isolated; don't gate them
case "$FILE_PATH" in
  *.claude/worktrees/*) exit 0 ;;
esac

# ---------------------------------------------------------------------------
# Determine which skills this path requires
# ---------------------------------------------------------------------------
REQUIRED_SKILLS=()
REQUIRES_FIGMA_NODE=0

# Frontend Vue files
case "$FILE_PATH" in
  *.vue)
    REQUIRED_SKILLS+=("vue-best-practices")
    REQUIRED_SKILLS+=("__constitution__")
    case "$FILE_PATH" in
      *frontend/src/domains/*)
        REQUIRED_SKILLS+=("shared-component-reuse")
        REQUIRES_FIGMA_NODE=1
        ;;
      *frontend/src/shared/components/*)
        REQUIRED_SKILLS+=("shared-component-reuse")
        ;;
    esac
    ;;
esac

# Pinia stores
case "$FILE_PATH" in
  *frontend/src/*stores/*.ts|*frontend/src/*use*Store.ts)
    REQUIRED_SKILLS+=("vue-pinia-best-practices")
    REQUIRED_SKILLS+=("__constitution__")
    ;;
esac

# Vitest / Playwright tests
case "$FILE_PATH" in
  *__tests__/*.spec.ts|*frontend/e2e/specs/*.spec.ts)
    REQUIRED_SKILLS+=("vue-testing-best-practices")
    ;;
esac

# .NET backend
case "$FILE_PATH" in
  *backend/api/*.cs)
    REQUIRED_SKILLS+=("dotnet-csharp-standards")
    REQUIRED_SKILLS+=("__constitution__")
    case "$FILE_PATH" in
      *EF/Configurations/*.cs|*Migrations/*.cs|*DbContext*.cs)
        REQUIRED_SKILLS+=("dotnet-efcore-patterns")
        ;;
    esac
    ;;
esac

# App-shell layouts are exempt from shared-component-reuse / Figma checks
case "$FILE_PATH" in
  *frontend/src/shared/components/The*.vue)
    REQUIRES_FIGMA_NODE=0
    # vue-best-practices still applies
    REQUIRED_SKILLS=("vue-best-practices")
    ;;
esac

# Only demand a Figma node from projects that have opted in.
#
# Same reasoning as the installed-skills filter below: a project with no Figma
# source cannot produce a node id, so requiring one blocks every new component
# in domains/** with no honest way through except a blanket bypass comment.
#
# The signal is an explicit flag, NOT the presence of a figma MCP server:
# /speckit:init installs that server into every project's .mcp.json, so keying
# off it would make the requirement unconditional again — which is precisely the
# bug this is meant to fix, and it survived a first attempt at this check.
#
# Opt in per project with `"figma_design_gate": true` in
# .specify/init-options.json. Absent, false, or unreadable → not enforced.
if [ "$REQUIRES_FIGMA_NODE" -eq 1 ]; then
  __figma_gate=$(jq -r '.figma_design_gate // false' \
    "$CLAUDE_PROJECT_DIR/.specify/init-options.json" 2>/dev/null || echo false)
  if [ "$__figma_gate" != "true" ]; then
    REQUIRES_FIGMA_NODE=0
    echo "skill-load-gate: figma_design_gate not enabled in .specify/init-options.json — design-node requirement skipped." >&2
  fi
fi

# No skills required for this path → allow
if [ ${#REQUIRED_SKILLS[@]} -eq 0 ] && [ "$REQUIRES_FIGMA_NODE" -eq 0 ]; then
  exit 0
fi

# ---------------------------------------------------------------------------
# State file: if missing, treat all skills as "never loaded"
# ---------------------------------------------------------------------------
if [ ! -f "$STATE_FILE" ]; then
  echo '{"skills":{},"figma":{}}' > "$STATE_FILE"
fi

NOW_EPOCH=$(date -u +%s)
MISSING=()

# ---------------------------------------------------------------------------
# Check each required skill
# ---------------------------------------------------------------------------
# Deduplicate
UNIQUE_SKILLS=($(printf "%s\n" "${REQUIRED_SKILLS[@]}" | sort -u))

# ---------------------------------------------------------------------------
# Drop requirements this project cannot possibly satisfy
# ---------------------------------------------------------------------------
# The gate demands `.github/skills/<name>/SKILL.md` and
# `.specify/memory/constitution.md`. A project with neither — every fresh
# `/speckit:init` scaffold, since nothing in the framework creates them — got
# exit 2 on any .vue/.cs edit, with remediation instructing it to Read files
# that do not exist. The only escape was CLAUDE_SKILL_GATE=off: turning the gate
# off permanently the first time it ever fired.
#
# Blocking on an unsatisfiable requirement is exactly the case this hook's own
# header says it must fail open on. Enforce what is installed; report the rest
# once, on stderr, without blocking.
AVAILABLE_SKILLS=()
SKIPPED_SKILLS=()
for skill in "${UNIQUE_SKILLS[@]}"; do
  if [ "$skill" = "__constitution__" ]; then
    __target="$CLAUDE_PROJECT_DIR/.specify/memory/constitution.md"
  else
    __target="$CLAUDE_PROJECT_DIR/.github/skills/$skill/SKILL.md"
  fi
  if [ -f "$__target" ]; then
    AVAILABLE_SKILLS+=("$skill")
  else
    SKIPPED_SKILLS+=("$skill")
  fi
done

if [ ${#SKIPPED_SKILLS[@]} -gt 0 ]; then
  echo "skill-load-gate: not present in this project, requirement skipped: ${SKIPPED_SKILLS[*]}" >&2
fi

# Nothing installed to enforce, and no Figma requirement → allow.
if [ ${#AVAILABLE_SKILLS[@]} -eq 0 ] && [ "$REQUIRES_FIGMA_NODE" -eq 0 ]; then
  exit 0
fi

UNIQUE_SKILLS=()
if [ ${#AVAILABLE_SKILLS[@]} -gt 0 ]; then
  UNIQUE_SKILLS=("${AVAILABLE_SKILLS[@]}")
fi

for skill in ${UNIQUE_SKILLS[@]+"${UNIQUE_SKILLS[@]}"}; do
  LOADED_AT=$(jq -r --arg s "$skill" '.skills[$s] // empty' "$STATE_FILE" 2>/dev/null)
  if [ -z "$LOADED_AT" ]; then
    MISSING+=("$skill (never loaded)")
    continue
  fi
  # Convert ISO timestamp to epoch — portable across macOS / GNU date
  if date --version >/dev/null 2>&1; then
    LOADED_EPOCH=$(date -u -d "$LOADED_AT" +%s 2>/dev/null || echo 0)
  else
    LOADED_EPOCH=$(date -u -j -f "%Y-%m-%dT%H:%M:%SZ" "$LOADED_AT" +%s 2>/dev/null || echo 0)
  fi
  AGE=$((NOW_EPOCH - LOADED_EPOCH))
  if [ "$AGE" -gt "$THRESHOLD_SECONDS" ]; then
    AGE_MIN=$((AGE / 60))
    MISSING+=("$skill (last loaded ${AGE_MIN} min ago, threshold $((THRESHOLD_SECONDS / 60)) min)")
  fi
done

# ---------------------------------------------------------------------------
# Check Figma node (only for .vue under domains/)
# ---------------------------------------------------------------------------
FIGMA_MISSING=""
if [ "$REQUIRES_FIGMA_NODE" -eq 1 ]; then
  # Find the figma marker in the file
  NODE_ID=""
  if [ -f "$FILE_PATH" ]; then
    NODE_ID=$(grep -m1 -oE "figma:[[:space:]]*nodeId=[0-9]+:[0-9]+|figma:[[:space:]]*[0-9]+:[0-9]+" "$FILE_PATH" 2>/dev/null \
              | sed -E 's/.*figma:[[:space:]]*(nodeId=)?([0-9]+:[0-9]+).*/\2/')
  fi

  if [ -z "$NODE_ID" ]; then
    FIGMA_MISSING="No figma node marker in file. Add \`// figma: <nodeId>\` (e.g. \`// figma: 1234:5678\`) after fetching the design context via mcp__figma__get_design_context, OR add \`// skill-gate-bypass: <reason>\` if this component has no Figma source."
  else
    FETCHED_AT=$(jq -r --arg n "$NODE_ID" '.figma[$n] // empty' "$STATE_FILE" 2>/dev/null)
    if [ -z "$FETCHED_AT" ]; then
      FIGMA_MISSING="Figma node $NODE_ID has never been fetched this session. Call mcp__figma__get_design_context with this node id before editing."
    else
      if date --version >/dev/null 2>&1; then
        FETCHED_EPOCH=$(date -u -d "$FETCHED_AT" +%s 2>/dev/null || echo 0)
      else
        FETCHED_EPOCH=$(date -u -j -f "%Y-%m-%dT%H:%M:%SZ" "$FETCHED_AT" +%s 2>/dev/null || echo 0)
      fi
      AGE=$((NOW_EPOCH - FETCHED_EPOCH))
      if [ "$AGE" -gt "$THRESHOLD_SECONDS" ]; then
        AGE_MIN=$((AGE / 60))
        FIGMA_MISSING="Figma node $NODE_ID was last fetched ${AGE_MIN} min ago (threshold $((THRESHOLD_SECONDS / 60)) min). Re-fetch with mcp__figma__get_design_context."
      fi
    fi
  fi
fi

# ---------------------------------------------------------------------------
# Report or allow
# ---------------------------------------------------------------------------
if [ ${#MISSING[@]} -eq 0 ] && [ -z "$FIGMA_MISSING" ]; then
  exit 0
fi

{
  echo "BLOCKED: Edit/Write on $FILE_PATH"
  echo ""
  if [ ${#MISSING[@]} -gt 0 ]; then
    echo "Required context not loaded recently enough:"
    for m in "${MISSING[@]}"; do
      # Translate the pseudo-skill name back to the actual file path
      DISPLAY=$(echo "$m" | sed 's|__constitution__|.specify/memory/constitution.md (project constitution)|')
      echo "  - $DISPLAY"
    done
    echo ""
    echo "Read each missing file first:"
    for skill in "${UNIQUE_SKILLS[@]}"; do
      if [ "$skill" = "__constitution__" ]; then
        echo "  Read .specify/memory/constitution.md"
      else
        echo "  Read .github/skills/$skill/SKILL.md"
      fi
    done
    echo ""
  fi
  if [ -n "$FIGMA_MISSING" ]; then
    echo "Figma design context required:"
    echo "  $FIGMA_MISSING"
    echo ""
  fi
  echo "This gate enforces Step 5a and 5b of speckit.implement.agent.md."
  echo "Threshold: $((THRESHOLD_SECONDS / 60)) minutes since last load."
  echo "Bypass for legitimate cases: \`skill-gate-bypass: <reason>\` comment in the file,"
  echo "or set CLAUDE_SKILL_GATE=off in the environment."
} >&2

exit 2
