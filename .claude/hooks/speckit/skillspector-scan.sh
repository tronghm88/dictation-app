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
# skillspector-scan.sh — PostToolUse on Edit|Write
#
# When a SKILL.md is written or edited, run NVIDIA SkillSpector over its skill
# directory to catch vulnerable or malicious skill content before it ships.
# See https://github.com/NVIDIA/SkillSpector.
#
# VISIBLE-ON-EVERY-SCAN: this hook emits a `systemMessage` (via JSON on stdout)
# for *every* SKILL.md scan — SAFE, CAUTION, and BLOCK — so you can always see
# the gate fire. The message includes an emoji, severity, recommendation, and a
# 10-segment risk bar built from the 0–100 score.
#
# Gate:
#   - BLOCK (JSON decision:block → feedback to the agent) on HIGH/CRITICAL
#     severity, a "DO NOT INSTALL" recommendation, or score > ${SKILLSPECTOR_BLOCK_SCORE:-50}.
#   - CAUTION (visible, non-blocking) on MEDIUM / CAUTION.
#   - SAFE (visible, non-blocking) otherwise.
#
# Fail-open: if SkillSpector or jq is missing, or the scan/parse fails, the hook
# never blocks on its own malfunction — it shows a "skipped" notice and exits 0.
#
# Bypass: set SKILLSPECTOR_GATE=off in the environment.
# Tune:   SKILLSPECTOR_BLOCK_SCORE=<0-100> (default 50).

set -u

[ "${SKILLSPECTOR_GATE:-}" = "off" ] && exit 0

INPUT=$(cat)

# jq is required to read the hook payload, parse the report, and emit JSON.
command -v jq >/dev/null 2>&1 || exit 0

FILE_PATH=$(printf '%s' "$INPUT" | jq -r '.tool_input.file_path // empty' 2>/dev/null)
[ -z "$FILE_PATH" ] && exit 0

# Only act on SKILL.md files.
case "$FILE_PATH" in
  */SKILL.md|SKILL.md) ;;
  *) exit 0 ;;
esac

SKILL_DIR=$(dirname "$FILE_PATH")
SKILL_NAME=$(basename "$SKILL_DIR")

# --- helpers ---------------------------------------------------------------

# emit_pass <systemMessage>  — visible, non-blocking.
emit_pass() {
  jq -cn --arg m "$1" '{systemMessage:$m, suppressOutput:true}'
  exit 0
}

# emit_block <systemMessage> <reason>  — visible AND blocks the agent.
emit_block() {
  jq -cn --arg m "$1" --arg r "$2" '{decision:"block", reason:$r, systemMessage:$m, suppressOutput:true}'
  exit 0
}

# risk_bar <score 0-100>  — 10-segment █/░ bar, rounded to nearest 10%.
risk_bar() {
  local score=${1:-0} filled i out=""
  [ -n "$score" ] || score=0
  filled=$(( (score + 5) / 10 ))
  [ "$filled" -gt 10 ] && filled=10
  [ "$filled" -lt 0 ] && filled=0
  for ((i=0; i<10; i++)); do
    if [ "$i" -lt "$filled" ]; then out="${out}█"; else out="${out}░"; fi
  done
  printf '%s' "$out"
}

# --- fail-open notices (still visible, never blocking) ---------------------

if ! command -v skillspector >/dev/null 2>&1; then
  emit_pass "⏭️  SkillSpector not installed — ${SKILL_NAME} not scanned (github.com/NVIDIA/SkillSpector)"
fi

[ -d "$SKILL_DIR" ] || emit_pass "⏭️  SkillSpector — ${SKILL_NAME}: skill dir vanished, skipped"

REPORT=$(mktemp 2>/dev/null) || exit 0
trap 'rm -f "$REPORT"' EXIT

# Static-only scan for speed inside a hook. SkillSpector exits non-zero when it
# finds issues but still writes the report — so gate on the report file.
skillspector scan "$SKILL_DIR" --no-llm --format json --output "$REPORT" >/dev/null 2>&1 || true
[ -s "$REPORT" ] || emit_pass "⏭️  SkillSpector — ${SKILL_NAME}: no report produced, allowed (fail-open)"

# --- parse report ----------------------------------------------------------

SEV=$(jq -r '(.risk_assessment.severity // .risk_severity // .severity // "") | ascii_upcase' "$REPORT" 2>/dev/null)
REC=$(jq -r '(.risk_assessment.recommendation // .risk_recommendation // .recommendation // "") | ascii_upcase' "$REPORT" 2>/dev/null)
SCORE=$(jq -r '(.risk_assessment.score // .risk_score // .score // empty)' "$REPORT" 2>/dev/null)
SCORE=${SCORE%%.*}   # integer part only
[ -n "$SCORE" ] || SCORE=0

BAR=$(risk_bar "$SCORE")
LIMIT=${SKILLSPECTOR_BLOCK_SCORE:-50}

BLOCK=0
case "$SEV" in *CRITICAL*|*HIGH*) BLOCK=1 ;; esac
case "$REC" in *DO?NOT?INSTALL*) BLOCK=1 ;; esac
if [ "$SCORE" -gt "$LIMIT" ] 2>/dev/null; then BLOCK=1; fi

# --- visible verdict -------------------------------------------------------

if [ "$BLOCK" = "1" ]; then
  MSG="🚫 SkillSpector — ${SKILL_NAME}: BLOCKED  [${BAR}] ${SCORE}/100  severity=${SEV:-?}  rec=${REC:-?}"
  REASON="SkillSpector flagged ${SKILL_DIR} as risky (severity=${SEV:-?}, score=${SCORE}/100, rec=${REC:-?}). Review with: skillspector scan \"${SKILL_DIR}\" — resolve findings before shipping (bypass: SKILLSPECTOR_GATE=off)."
  emit_block "$MSG" "$REASON"
fi

case "${SEV}|${REC}" in
  *MEDIUM*|*CAUTION*)
    emit_pass "⚠️  SkillSpector — ${SKILL_NAME}: CAUTION  [${BAR}] ${SCORE}/100  severity=${SEV:-?}  rec=${REC:-?}"
    ;;
esac

emit_pass "✅ SkillSpector — ${SKILL_NAME}: SAFE  [${BAR}] ${SCORE}/100  severity=${SEV:-LOW}  rec=${REC:-SAFE}"
