#!/usr/bin/env bash
# Azure DevOps evidence for /speckit-execute-tests: the fixed, repeatable half of the
# test-case executor. The agent drives the browser and decides pass/fail; every ADO call goes
# through here (the ADO REST API via curl, a token from `az`), so it is the same on every run
# and can be tested without ADO.
#
# Settings — environment variables, else the run file the command writes before it spawns the
# executor (.specify/.ado-run.env, KEY=value lines; dry run is on if EITHER source says 1):
#   ADO_ORG       organisation name, e.g. contoso  (https://dev.azure.com/<ADO_ORG>)
#   ADO_PROJECT   project name, URL-decoded, e.g. "My Project"
#   ADO_DRY_RUN=1 print each write instead of sending it (nothing is written to ADO); the reads
#                 (bug search, story lookup) still run, so a dry run proves the target is right
# Approval — RUN FILE ONLY: no write is sent unless the run file says ADO_APPROVED=1, which the
# command adds only after the user said yes to the preview. Missing = held, never live.
# Sign-in: AZURE_DEVOPS_EXT_PAT (a PAT with Work Items read & write — the variable the az devops
# extension uses), else `az login` to a tenant whose account can open the organisation.
# Needs curl and jq (and az, unless a PAT is set).
#
#   ado-evidence.sh upload <png> [file-name]      upload a screenshot, delete the local file,
#                                                 print the attachment URL
#   ado-evidence.sh comment <work-item> <html>    add an HTML comment to an item
#   ado-evidence.sh find-bug <TC-NNN> <story>     print the id of the newest open bug for this
#                                                 test case + story, or nothing
#   ado-evidence.sh create-bug <TC-NNN> <story> <P1|P2|P3> <title> <repro-html>
#                                                 create the bug ("[TC-NNN] <title> — failing on
#                                                 #<story>"), area + iteration from the story,
#                                                 severity from the priority; print its id
#   ado-evidence.sh link <bug> <story>            make the bug a child of the story
#                                                 (falls back to a Related link)
#   ado-evidence.sh plan <outbox>                 preview a held run: what each case would post
#                                                 and where (reads only — the bug search)
#   ado-evidence.sh post <outbox> [TC-001,…]      post a held run (all cases, or the listed ones);
#                                                 each posted case leaves the outbox
#
# Outbox (.specify/.ado-outbox/<run>/, written by the executor and the command, never committed):
#   target.env       ADO_ORG, ADO_PROJECT, STORY — must match the run file, or nothing is posted
#   TC-NNN.json      {"id","result":"pass"|"fail","title","priority"}
#   TC-NNN.png       the screenshot (optional)
#   TC-NNN.comment.html   pass: the story comment · fail: the "still failing" comment for an open bug
#   TC-NNN.repro.html     fail: the new bug's repro steps
#   {{SCREENSHOT}} in the HTML is replaced by the uploaded image.
#
# `upload` deletes the screenshot whether the upload worked or not; `post` deletes a case's files
# once it is posted.
# The access token is never printed: it goes to curl in a private header file, deleted on exit.
set -euo pipefail

ADO_RESOURCE="499b84ac-1321-427f-aa17-267ca6975798"   # Azure DevOps app id, for the token
API="api-version=7.1"
RUN_FILE="$(CDPATH="" cd "$(dirname "$0")/../.." && pwd)/.ado-run.env"
# Every temp file lives in WORK, made here in the parent shell: files created inside a $(...)
# subshell are still removed on exit (a subshell runs neither this trap nor updates TMPS).
WORK="$(mktemp -d)"; chmod 700 "$WORK"
TMPS=()
cleanup() { rm -rf -- "$WORK"; [ "${#TMPS[@]}" -eq 0 ] || rm -f -- "${TMPS[@]}"; }
trap cleanup EXIT

die() { echo "ado-evidence: $*" >&2; exit 2; }
# file_val FILE KEY — the value of KEY in a KEY=value file (no sourcing: only known keys are read).
file_val() { [ -f "$1" ] && sed -n "s/^$2=//p" "$1" | tail -n 1 | sed 's/^"\(.*\)"$/\1/' || true; }
run_val() { file_val "$RUN_FILE" "$1"; }
ADO_ORG="${ADO_ORG:-$(run_val ADO_ORG)}"
ADO_PROJECT="${ADO_PROJECT:-$(run_val ADO_PROJECT)}"
DRY=0
if [ "${ADO_DRY_RUN:-0}" = 1 ] || [ "$(run_val ADO_DRY_RUN)" = 1 ]; then DRY=1; fi
APPROVED=0   # from the run file only — an environment variable cannot approve a write
if [ "$(run_val ADO_APPROVED)" = 1 ]; then APPROVED=1; fi

need_env() {
    [ -n "$ADO_ORG" ] || die "ADO_ORG is not set (environment or $RUN_FILE)"
    [ -n "$ADO_PROJECT" ] || die "ADO_PROJECT is not set (environment or $RUN_FILE)"
    local t; for t in jq curl; do command -v "$t" >/dev/null 2>&1 || die "$t is required"; done
    [ -n "${AZURE_DEVOPS_EXT_PAT:-}" ] || command -v az >/dev/null 2>&1 || die "az is required (or set AZURE_DEVOPS_EXT_PAT)"
}
ORG_URL() { printf 'https://dev.azure.com/%s' "$ADO_ORG"; }
PROJ_URL() { printf '%s/%s' "$(ORG_URL)" "$(jq -rn --arg p "$ADO_PROJECT" '$p|@uri')"; }

HDR="$WORK/auth.hdr"
auth() {   # called once, in the parent: the Authorization header goes to a private file
    if [ -n "${AZURE_DEVOPS_EXT_PAT:-}" ]; then
        ( umask 077; printf 'Authorization: Basic %s\n' "$(printf ':%s' "$AZURE_DEVOPS_EXT_PAT" | base64 | tr -d '\n')" > "$HDR" )
        return 0
    fi
    local tok; tok="$(az account get-access-token --resource "$ADO_RESOURCE" --query accessToken -o tsv 2>/dev/null)" \
        || die "no Azure DevOps token — run: az login"
    [ -n "$tok" ] || die "no Azure DevOps token — run: az login"
    ( umask 077; printf 'Authorization: Bearer %s\n' "$tok" > "$HDR" )
}
# http <METHOD> <url> <content-type> <body-file|-> — a READ, or the transport for a write.
http() {
    local method="$1" url="$2" ctype="$3" body="$4" out code
    [ -s "$HDR" ] || die "internal: no auth header"
    out="$(mktemp "$WORK/resp.XXXXXX")"
    local args=(-sS -X "$method" -H "@$HDR" -o "$out" -w '%{http_code}' "$url")
    [ "$body" = "-" ] || args+=(-H "Content-Type: $ctype" --data-binary "@$body")
    code="$(curl "${args[@]}")" || die "$method $url: request failed"
    case "$code" in
        2*) cat "$out" ;;
        401|203) die "$method $url: not signed in to '$ADO_ORG' (HTTP $code). The signed-in account cannot open this organisation — run \`az login --tenant <the organisation's tenant>\`, or set AZURE_DEVOPS_EXT_PAT." ;;
        *) die "$method $url: HTTP $code $(head -c 300 "$out")" ;;
    esac
}
# write <METHOD> <url> <content-type> <body-file> — a WRITE: sent, or printed in a dry run.
write() {
    if [ "$DRY" = 1 ]; then
        local b
        case "$3" in
            application/octet-stream) b="<$(wc -c < "$4" | tr -d ' ') bytes>" ;;
            *) b="$(head -c 400 "$4")" ;;
        esac
        printf 'DRY-RUN %s %s\n  %s\n' "$1" "$2" "$b" >&2
        return 0
    fi
    [ "$APPROVED" = 1 ] || die "held: posting to Azure DevOps has not been approved (no ADO_APPROVED=1 in $RUN_FILE) — nothing was sent"
    http "$@"
}
jsonfile() { local f; f="$(mktemp "$WORK/body.XXXXXX")"; cat > "$f"; printf '%s' "$f"; }
num() { [[ "$1" =~ ^[0-9]+$ ]] || die "not a work item id: $1"; }
severity() {
    case "$1" in
        P1) echo "2 - High" ;; P2) echo "3 - Medium" ;; P3) echo "4 - Low" ;;
        *) die "priority must be P1, P2 or P3 (got: ${1:-<none>})" ;;
    esac
}
tcid() { [[ "$1" =~ ^TC-[0-9]+$ ]] || die "not a test case id: $1"; }

cmd_upload() {
    local png="${1:-}" name="${2:-}"
    [ -n "$png" ] && [ -f "$png" ] || die "screenshot not found: ${png:-<none>}"
    TMPS+=("$png")                                  # deleted on exit, whatever happens
    [ -n "$name" ] || name="$(basename "$png")"
    local url out
    url="$(PROJ_URL)/_apis/wit/attachments?fileName=$(jq -rn --arg n "$name" '$n|@uri')&$API"
    out="$(write POST "$url" application/octet-stream "$png")"
    if [ "$DRY" = 1 ]; then echo "dry-run://attachments/$name"; return 0; fi
    printf '%s' "$out" | jq -er .url || die "no attachment url in the response"
}

cmd_comment() {
    local id="${1:-}" html="${2:-}" body
    num "$id"; [ -f "$html" ] || die "comment file not found: ${html:-<none>}"
    body="$(jq -cRs '{text: .}' < "$html" | jsonfile)"
    write POST "$(PROJ_URL)/_apis/wit/workItems/$id/comments?api-version=7.1-preview.4" application/json "$body" >/dev/null
}

cmd_find_bug() {
    local tc="${1:-}" story="${2:-}" q body
    tcid "$tc"; num "$story"
    q="SELECT [System.Id] FROM WorkItems
WHERE [System.WorkItemType] = 'Bug'
  AND [System.TeamProject] = @project
  AND [System.State] NOT IN ('Closed', 'Resolved', 'Done', 'Removed')
  AND [System.Title] CONTAINS '[$tc]'
  AND [System.Title] CONTAINS '#$story'
ORDER BY [System.ChangedDate] DESC"
    body="$(jq -cn --arg q "$q" '{query: $q}' | jsonfile)"
    http POST "$(PROJ_URL)/_apis/wit/wiql?$API" application/json "$body" \
        | jq -r '.workItems[0].id // empty'
}

cmd_create_bug() {
    local tc="${1:-}" story="${2:-}" prio="${3:-}" title="${4:-}" html="${5:-}"
    tcid "$tc"; num "$story"
    [ -n "$title" ] || die "bug title is empty"
    [ -f "$html" ] || die "repro file not found: ${html:-<none>}"
    local sev; sev="$(severity "$prio")"
    local fields area="" iter=""
    if fields="$(http GET "$(ORG_URL)/_apis/wit/workitems/$story?fields=System.AreaPath,System.IterationPath&$API" - -)"; then
        area="$(printf '%s' "$fields" | jq -r '.fields["System.AreaPath"] // empty')"
        iter="$(printf '%s' "$fields" | jq -r '.fields["System.IterationPath"] // empty')"
    fi
    local body out
    body="$(jq -cn --rawfile repro "$html" --arg title "[$tc] $title — failing on #$story" \
        --arg sev "$sev" --arg area "$area" --arg iter "$iter" '
        [ {op: "add", path: "/fields/System.Title", value: $title},
          {op: "add", path: "/fields/Microsoft.VSTS.TCM.ReproSteps", value: $repro},
          {op: "add", path: "/fields/Microsoft.VSTS.Common.Severity", value: $sev} ]
        + (if $area == "" then [] else [{op: "add", path: "/fields/System.AreaPath", value: $area}] end)
        + (if $iter == "" then [] else [{op: "add", path: "/fields/System.IterationPath", value: $iter}] end)' | jsonfile)"
    out="$(write POST "$(PROJ_URL)/_apis/wit/workitems/\$Bug?$API" application/json-patch+json "$body")"
    if [ "$DRY" = 1 ]; then echo 0; return 0; fi
    printf '%s' "$out" | jq -er .id || die "no bug id in the response"
}

cmd_link() {
    local bug="${1:-}" story="${2:-}" rel body
    num "$bug"; num "$story"
    for rel in System.LinkTypes.Hierarchy-Reverse System.LinkTypes.Related; do
        body="$(jq -cn --arg rel "$rel" --arg u "$(ORG_URL)/_apis/wit/workItems/$story" \
            '[{op: "add", path: "/relations/-", value: {rel: $rel, url: $u}}]' | jsonfile)"
        if (write PATCH "$(ORG_URL)/_apis/wit/workitems/$bug?$API" application/json-patch+json "$body" >/dev/null); then
            return 0
        fi
    done
    die "could not link #$bug to #$story"
}

# ---- held runs: preview, then post what the user approved --------------------------------------
STORY=""
outbox() {   # outbox <dir> — check it and that it targets the org/project this run file names
    OB="${1:-}"
    [ -n "$OB" ] && [ -f "$OB/target.env" ] || die "not an outbox (no target.env): ${OB:-<none>}"
    local o p
    o="$(file_val "$OB/target.env" ADO_ORG)"; p="$(file_val "$OB/target.env" ADO_PROJECT)"
    STORY="$(file_val "$OB/target.env" STORY)"; num "$STORY"
    [ "$o" = "$ADO_ORG" ] && [ "$p" = "$ADO_PROJECT" ] \
        || die "the held run targets $o/$p, this run file $ADO_ORG/$ADO_PROJECT — nothing done"
}
cases_in() { local j; for j in "$OB"/TC-*.json; do if [ -f "$j" ]; then basename "$j" .json; fi; done; }
field() { jq -r --arg k "$2" '.[$k] // empty' "$OB/$1.json"; }

cmd_plan() {
    outbox "${1:-}"
    local id res title prio img bug n=0
    printf '| Case | Result | Will post | Where |\n|---|---|---|---|\n'
    for id in $(cases_in); do
        tcid "$id"; res="$(field "$id" result)"; title="$(field "$id" title)"; prio="$(field "$id" priority)"
        img=""; [ -f "$OB/$id.png" ] && img=" + screenshot"
        case "$res" in
            pass) printf '| %s | ✅ pass | comment%s | user story #%s |\n' "$id" "$img" "$STORY" ;;
            fail)
                bug="$(cmd_find_bug "$id" "$STORY")" || exit 2
                if [ -n "$bug" ]; then
                    printf '| %s | ❌ fail | "still failing" comment%s | open bug #%s |\n' "$id" "$img" "$bug"
                else
                    printf '| %s | ❌ fail | new bug "[%s] %s — failing on #%s" (%s → severity %s)%s, child of #%s | new bug |\n' \
                        "$id" "$id" "$title" "$STORY" "$prio" "$(severity "$prio")" "$img" "$STORY"
                fi ;;
            *) die "$id: result must be pass or fail (got: ${res:-<none>})" ;;
        esac
        n=$((n + 1))
    done
    [ "$n" -gt 0 ] || die "nothing held in $OB"
}

# with_image <id> <html> — the html with {{SCREENSHOT}} replaced by the uploaded image (or a note)
with_image() {
    local id="$1" html="$2" tag="" url out
    if [ -f "$OB/$id.png" ]; then
        if url="$(cmd_upload "$OB/$id.png" "$id-$(basename "$OB").png")" && [ -n "$url" ]; then
            tag="<img src=\"$url\" alt=\"$id\" width=\"900\"/>"
        else
            tag="<em>screenshot upload failed</em>"
        fi
    fi
    out="$(mktemp "$WORK/html.XXXXXX")"
    jq -Rrs --arg t "$tag" 'if test("\\{\\{SCREENSHOT\\}\\}") then gsub("\\{\\{SCREENSHOT\\}\\}"; $t)
        elif $t == "" then . else . + "<p>" + $t + "</p>" end' < "$html" > "$out" || die "$id: cannot read $html"
    printf '%s' "$out"
}
post_one() {   # runs in a subshell: a failure ends this case only (every failure path calls die)
    local id="$1" res title prio html bug
    res="$(field "$id" result)"; title="$(field "$id" title)"; prio="$(field "$id" priority)"
    [ -f "$OB/$id.comment.html" ] || die "$id: no comment.html"
    case "$res" in
        pass)
            html="$(with_image "$id" "$OB/$id.comment.html")"
            cmd_comment "$STORY" "$html"
            echo "$id: comment on user story #$STORY" ;;
        fail)
            [ -f "$OB/$id.repro.html" ] || die "$id: no repro.html"
            bug="$(cmd_find_bug "$id" "$STORY")" || exit 2   # searched again: the preview may be stale
            if [ -n "$bug" ]; then
                html="$(with_image "$id" "$OB/$id.comment.html")"
                cmd_comment "$bug" "$html"
                echo "$id: comment on open bug #$bug"
            else
                html="$(with_image "$id" "$OB/$id.repro.html")"
                bug="$(cmd_create_bug "$id" "$STORY" "$prio" "$title" "$html")" || exit 2
                cmd_link "$bug" "$STORY"
                echo "$id: new bug #$bug, child of #$STORY"
            fi ;;
        *) die "$id: result must be pass or fail (got: ${res:-<none>})" ;;
    esac
}
cmd_post() {
    outbox "${1:-}"
    local only="${2:-}" id posted=0 failed=()
    [ "$DRY" = 1 ] || [ "$APPROVED" = 1 ] \
        || die "held: posting to Azure DevOps has not been approved (no ADO_APPROVED=1 in $RUN_FILE) — nothing was sent"
    if [ -n "$only" ]; then
        for id in ${only//,/ }; do tcid "$id"; [ -f "$OB/$id.json" ] || die "$id is not held in $OB"; done
    fi
    for id in $(cases_in); do
        tcid "$id"
        if [ -n "$only" ] && [[ ",${only// /}," != *",$id,"* ]]; then continue; fi
        if ( post_one "$id" ); then
            posted=$((posted + 1))
            [ "$DRY" = 1 ] || rm -f -- "$OB/$id".*          # posted: it leaves the outbox
        else
            failed+=("$id")
        fi
    done
    if [ "$DRY" != 1 ] && [ -z "$(cases_in)" ]; then rm -rf -- "$OB"; fi
    [ "${#failed[@]}" -eq 0 ] || die "not posted (still held in $OB): ${failed[*]}"
    [ "$posted" -gt 0 ] || die "nothing to post in $OB"
}

sub="${1:-}"; shift || true
case "$sub" in
    upload)     need_env; auth; cmd_upload "$@" ;;
    comment)    need_env; auth; cmd_comment "$@" ;;
    find-bug)   need_env; auth; cmd_find_bug "$@" ;;
    create-bug) need_env; auth; cmd_create_bug "$@" ;;
    link)       need_env; auth; cmd_link "$@" ;;
    plan)       need_env; auth; cmd_plan "$@" ;;
    post)       need_env; auth; cmd_post "$@" ;;
    *) sed -n '2,45p' "$0" | sed 's/^# \{0,1\}//'; [ -z "$sub" ] || exit 2 ;;
esac
