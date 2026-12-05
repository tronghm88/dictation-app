#!/usr/bin/env bash
# What's new between two speckit versions: the CHANGELOG.md sections with  from < version <= to.
#
#   whats-new.sh <from> [<to>]
#     <from>  the project's version (.specify/init-options.json speckit_version); "unknown" or
#             empty → only the newest section, with a note that the starting version is unknown
#     <to>    default: the plugin.json version beside this framework, else the newest section
#
# Prints nothing (exit 0) when <from> is already at or past <to>.
set -euo pipefail
HERE="$(CDPATH="" cd "$(dirname "$0")" && pwd)"
LOG="${SPECKIT_CHANGELOG:-$HERE/../../CHANGELOG.md}"
[ -f "$LOG" ] || { echo "whats-new: no changelog at $LOG" >&2; exit 2; }
from="${1:-}"; to="${2:-}"
[ "$from" = unknown ] && from=""
if [ -z "$to" ] && [ -f "$HERE/../../../.claude-plugin/plugin.json" ] && command -v jq >/dev/null 2>&1; then
    to="$(jq -r '.version // empty' "$HERE/../../../.claude-plugin/plugin.json")"
fi
versions="$(sed -n 's/^## \([0-9][0-9.]*\).*/\1/p' "$LOG")"
[ -n "$to" ] || to="$(printf '%s\n' "$versions" | head -n 1)"
le() { [ "$(printf '%s\n%s\n' "$1" "$2" | sort -V | head -n 1)" = "$1" ]; }   # $1 <= $2

pick=""
if [ -z "$from" ]; then
    pick="$(printf '%s\n' "$versions" | while read -r v; do le "$v" "$to" && { echo "$v"; break; }; done)"
    echo "(The project's previous speckit version is not recorded — showing the latest release only.)"
    echo
else
    le "$to" "$from" && exit 0
    pick="$(printf '%s\n' "$versions" | while read -r v; do
        if le "$v" "$to" && ! le "$v" "$from"; then echo "$v"; fi; done)"
fi
[ -n "$pick" ] || { echo "(No changelog entry between $from and $to.)"; exit 0; }
awk -v want="$(printf '%s ' $pick)" '
    BEGIN { n = split(want, w, " "); for (i = 1; i <= n; i++) keep[w[i]] = 1 }
    /^## / { v = $2; on = (v in keep) }
    on { print }' "$LOG"
