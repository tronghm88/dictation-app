#!/usr/bin/env bash
# Turn a feature's test-cases.md into JSON so the test-case executor works from data, not
# from re-reading markdown: one object per `### TC-NNN: <title>` block with its Field table
# (Linked, Priority, Type, Preconditions, Test Data), its Steps table and its Final State.
#
#   test-cases-json.sh <test-cases.md> [--scope "<filter>"]
#
# --scope (empty / "all" / "full suite" = every case) understands, case-insensitively:
#   TC-001,TC-007    only those cases
#   P1 / P1 P2       only those priorities
#   US2              only cases whose Linked field names that user story
#   negative only    only that Type (positive, negative, edge, non-functional / nfr)
# Kinds combine with AND (`P1 negative` = P1 negative cases); values of one kind with OR.
#
# Output: {"title","feature","scope","total","cases":[{id,title,linked,priority,type,
#          preconditions,test_data,steps:[{n,action,expected}],final_state}]}
# Exit 2 when the file is missing. An empty `cases` array means the filter matched nothing.
set -euo pipefail

FILE="${1:-}"; shift || true
SCOPE=""
while [ $# -gt 0 ]; do
    case "$1" in
        --scope) SCOPE="${2:-}"; shift 2 ;;
        *) echo "unknown argument: $1" >&2; exit 2 ;;
    esac
done
[ -n "$FILE" ] && [ -f "$FILE" ] || { echo "test-cases file not found: ${FILE:-<none>}" >&2; exit 2; }
command -v jq >/dev/null 2>&1 || { echo "jq is required" >&2; exit 2; }

# awk → tab-separated records: H title | FEAT id | TC id title | F key value | S n action expected | FS text
records="$(awk '
function trim(s) { gsub(/^[ \t]+|[ \t]+$/, "", s); return s }
function clean(s) { gsub(/\t/, " ", s); return trim(s) }
function cells(line, out,   n, i, parts) {
    sub(/^[ \t]*\|/, "", line); sub(/\|[ \t]*$/, "", line)
    n = split(line, parts, "|")
    for (i = 1; i <= n; i++) out[i] = clean(parts[i])
    return n
}
/^# Test Cases:/ { t = $0; sub(/^# Test Cases:[ \t]*/, "", t); print "H\t" clean(t); next }
/^\*\*Feature\*\*:/ && !intc { if (match($0, /#[0-9]+/)) print "FEAT\t" substr($0, RSTART + 1, RLENGTH - 1); next }
/^### TC-[0-9]+/ {
    intc = 1; insteps = 0
    h = $0; sub(/^### /, "", h)
    id = h; sub(/:.*/, "", id)
    title = h; if (index(title, ":")) { sub(/^[^:]*:[ \t]*/, "", title) } else { title = "" }
    print "TC\t" clean(id) "\t" clean(title); next
}
/^## / || /^### / { intc = 0; insteps = 0; next }
!intc { next }
/^\*\*Steps\*\*/ { insteps = 1; next }
/^\*\*Final State\*\*:/ { s = $0; sub(/^\*\*Final State\*\*:[ \t]*/, "", s); print "FS\t" clean(s); insteps = 0; next }
/^[ \t]*\|/ {
    delete c; n = cells($0, c)
    if (c[1] ~ /^:?-+:?$/) next
    if (insteps) {
        if (n >= 3 && c[1] ~ /^[0-9]+$/) print "S\t" c[1] "\t" c[2] "\t" c[3]
        next
    }
    if (n >= 2 && c[1] != "Field") {
        k = tolower(c[1]); gsub(/[^a-z0-9]+/, "_", k)
        print "F\t" k "\t" c[2]
    }
}
' "$FILE")"

printf '%s\n' "$records" | jq -R -s --arg scope "$SCOPE" '
  split("\n") | map(select(length > 0) | split("\t"))
  | reduce .[] as $r ({title: null, feature: null, cases: []};
      (.cases | length - 1) as $i
      | if   $r[0] == "H"    then .title = $r[1]
        elif $r[0] == "FEAT" then .feature = $r[1]
        elif $r[0] == "TC"   then .cases += [{id: $r[1], title: ($r[2] // ""), linked: "", priority: "",
                                              type: "", preconditions: "", test_data: "", steps: [], final_state: ""}]
        elif $i < 0          then .
        elif $r[0] == "F"    then .cases[$i][$r[1]] = ($r[2] // "")
        elif $r[0] == "S"    then .cases[$i].steps += [{n: ($r[1] | tonumber), action: ($r[2] // ""), expected: ($r[3] // "")}]
        elif $r[0] == "FS"   then .cases[$i].final_state = $r[1]
        else . end)
  | ($scope | ascii_downcase) as $s
  | ([$s | scan("tc-[0-9]+")] | map(ascii_upcase)) as $ids
  | ([$s | scan("\\bp[1-3]\\b")] | map(ascii_upcase)) as $prios
  | ([$s | scan("\\bus[0-9]+\\b")] | map(ascii_upcase)) as $stories
  | ([$s | scan("non-functional|nfr|negative|positive|edge")]
      | map(if . == "nfr" then "non-functional" else . end)) as $types
  | .total = (.cases | length)
  | .scope = (if ($ids + $prios + $stories + $types | length) == 0 then "full suite" else $scope end)
  | .cases |= map(select(
        (($ids | length) == 0 or (.id as $x | $ids | index($x)))
        and (($prios | length) == 0 or (.priority | ascii_upcase) as $p | ($prios | index($p)))
        and (($stories | length) == 0 or (.linked | ascii_upcase) as $l
                | any($stories[]; . as $u | $l | test("\\b" + $u + "\\b")))
        and (($types | length) == 0 or (.type | ascii_downcase) as $t | any($types[]; . as $y | $t | startswith($y)))
    ))
  | {title, feature, scope, total, cases}
'
