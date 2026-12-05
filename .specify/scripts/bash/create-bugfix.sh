#!/usr/bin/env bash
# Create a bug-fix workspace: branch `fix/<bug-id>-<slug>`, directory
# `specs/fix/<bug-id>-<slug>/`, and a `bugfix.md` seeded from the template.
#
# Differs from create-new-feature.sh in three ways that matter:
#   1. Bug IDs come from the tracker (ADO/Jira/Linear) — never auto-incremented.
#   2. Output lands under specs/fix/ rather than flat specs/.
#   3. It resolves the ORACLE — the original spec whose acceptance criteria the
#      bug violates — across every location specs are known to live in.
#
# Because common.sh's find_feature_dir_by_prefix() globs only `specs/<prefix>-*`,
# it cannot see specs/fix/. We therefore persist the resolved directory into
# .specify/feature.json, which get_feature_paths() honours ahead of the branch
# lookup — so downstream /speckit-tasks, :implement and :analyze work unchanged.
#
# `--kind fast` makes the fast flow's workspace the same way: branch `fast/<id>-<slug>` and
# `specs/fast/<id>-<slug>/` laid out like an OpenSpec change (0.15.1) — proposal.md, design.md
# and tasks.md from .specify/templates/fast/, plus specs/ for the delta specs the agent writes
# (specs/<capability>/spec.md). The owning spec is resolved like a bug's oracle (`--owner` is
# the same as `--oracle`).
# `--kind mini` (the name before 0.14.0) is the same as `--kind fast`.

set -e

JSON_MODE=false
DRY_RUN=false
ALLOW_EXISTING=false
KIND="bug"
BUG_ID=""
SLUG=""
ORACLE_ID=""
ARGS=()

i=1
while [ $i -le $# ]; do
    arg="${!i}"
    case "$arg" in
        --json) JSON_MODE=true ;;
        --dry-run) DRY_RUN=true ;;
        --allow-existing-branch) ALLOW_EXISTING=true ;;
        --bug|--id|--slug|--oracle|--owner|--kind)
            opt="$arg"
            if [ $((i + 1)) -gt $# ]; then
                echo "Error: $opt requires a value" >&2
                exit 1
            fi
            i=$((i + 1))
            next_arg="${!i}"
            if [[ "$next_arg" == --* ]]; then
                echo "Error: $opt requires a value" >&2
                exit 1
            fi
            case "$opt" in
                --bug|--id) BUG_ID="$next_arg" ;;
                --slug) SLUG="$next_arg" ;;
                --oracle|--owner) ORACLE_ID="$next_arg" ;;
                --kind) KIND="$next_arg" ;;
            esac
            ;;
        --help|-h)
            echo "Usage: $0 --bug <id> --slug <short-name> [--oracle <story-id>] [--json] [--dry-run] [--allow-existing-branch]"
            echo "       $0 --kind fast --id <id> --slug <short-name> [--owner <story-id>] [--json] [--dry-run] [--allow-existing-branch]"
            echo ""
            echo "Options:"
            echo "  --bug <id>          Bug work-item ID from the tracker (required for a bug)"
            echo "  --id <id>           Same as --bug"
            echo "  --slug <name>       Short kebab-case description, 2-5 words (required)"
            echo "  --oracle <id>       Work-item ID of the story (or fast change) whose AC the bug violates"
            echo "  --owner <id>        Same as --oracle; for --kind fast, the story that owns the area"
            echo "  --kind <bug|fast>   bug (default): specs/fix/<id>-<slug>/bugfix.md; fast: specs/fast/<id>-<slug>/{proposal,design,tasks}.md + specs/"
            echo "  --json              Output in JSON format"
            echo "  --dry-run           Compute paths without creating branch, dirs, or files"
            echo "  --allow-existing-branch  Switch to the branch if it already exists"
            echo ""
            echo "Examples:"
            echo "  $0 --bug 1234 --slug 'totals-missing-from-summary' --oracle 1200 --json"
            exit 0
            ;;
        *) ARGS+=("$arg") ;;
    esac
    i=$((i + 1))
done

SCRIPT_DIR="$(CDPATH="" cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/common.sh"

# --- portability across SpecKit versions -----------------------------------
# Older .specify installs ship a leaner common.sh: no resolve_template, no
# json_escape, no feature.json support. Define fallbacks rather than requiring
# projects to upgrade their framework before they can fix a bug.

if ! declare -f resolve_template >/dev/null 2>&1; then
    resolve_template() {
        local name="$1" root="$2"
        local candidate
        for candidate in \
            "$root/.specify/templates/overrides/${name}.md" \
            "$root/.specify/templates/${name}.md"; do
            [ -f "$candidate" ] && echo "$candidate" && return 0
        done
        return 1
    }
fi

if ! declare -f json_escape >/dev/null 2>&1; then
    json_escape() {
        local s="$1"
        s="${s//\\/\\\\}"
        s="${s//\"/\\\"}"
        s="${s//$'\n'/\\n}"
        s="${s//$'\t'/\\t}"
        s="${s//$'\r'/\\r}"
        printf '%s' "$s"
    }
fi

REPO_ROOT=$(get_repo_root)
cd "$REPO_ROOT"

if has_git; then HAS_GIT=true; else HAS_GIT=false; fi

# Does this install resolve FEATURE_DIR from .specify/feature.json? If not, the
# bug-fix directory is still found: the `fix/<id>-<slug>` branch name falls
# through find_feature_dir_by_prefix's exact-match branch to `specs/fix/<id>-<slug>`.
# We write feature.json regardless — harmless when unsupported, authoritative when not.
SUPPORTS_FEATURE_JSON=false
if grep -q 'feature.json' "$SCRIPT_DIR/common.sh" 2>/dev/null; then
    SUPPORTS_FEATURE_JSON=true
fi

# --- validate inputs -------------------------------------------------------

case "$KIND" in
    bug)  WS_PREFIX="fix"; WS_FILE="bugfix.md"; WS_TEMPLATE="bugfix-template"
          JSON_KIND="bugfix"; LOG="[bugfix]"; WORK_NOUN="bug fix" ;;
    fast|mini)
          KIND="fast"
          WS_PREFIX="fast"; WS_FILE="proposal.md"; WS_TEMPLATE="fast/proposal"
          JSON_KIND="fast"; LOG="[fast]"; WORK_NOUN="fast change" ;;
    *)    echo "Error: --kind '$KIND' is not one of: bug, fast." >&2; exit 1 ;;
esac

if [ -z "$BUG_ID" ]; then
    echo "Error: --bug <id> (or --id) is required. IDs come from the tracker; this script never invents one." >&2
    exit 1
elif ! echo "$BUG_ID" | grep -Eq '^[A-Za-z]*-?[0-9]+$'; then
    # A fast change with no tracker item uses a YYYYMMDD-HHMMSS stamp as its ID.
    if [ "$KIND" != fast ] || ! echo "$BUG_ID" | grep -Eq '^[0-9]{8}-[0-9]{6}$'; then
        echo "Error: --id '$BUG_ID' is not a recognisable work-item ID (expected 4941 or ENG-123)." >&2
        exit 1
    fi
fi

clean_slug() {
    echo "$1" | tr '[:upper:]' '[:lower:]' | sed 's/[^a-z0-9]/-/g' | sed 's/-\+/-/g' | sed 's/^-//' | sed 's/-$//'
}

if [ -z "$SLUG" ]; then
    if [ ${#ARGS[@]} -gt 0 ]; then
        SLUG="${ARGS[*]}"
    else
        echo "Error: --slug <short-name> is required (e.g. 'totals-missing-from-summary')." >&2
        exit 1
    fi
fi
SLUG=$(clean_slug "$SLUG")
if [ -z "$SLUG" ]; then
    echo "Error: --slug reduced to an empty string after normalisation." >&2
    exit 1
fi

BUG_ID_LOWER=$(echo "$BUG_ID" | tr '[:upper:]' '[:lower:]')
DIR_NAME="${BUG_ID_LOWER}-${SLUG}"
BRANCH_NAME="${WS_PREFIX}/${DIR_NAME}"

# GitHub/GitLab cap branch names at 244 bytes.
MAX_BRANCH_LENGTH=244
if [ ${#BRANCH_NAME} -gt $MAX_BRANCH_LENGTH ]; then
    KEEP=$((MAX_BRANCH_LENGTH - ${#BUG_ID_LOWER} - ${#WS_PREFIX} - 2))  # '<prefix>/' + '-'
    SLUG=$(echo "$SLUG" | cut -c1-"$KEEP" | sed 's/-$//')
    DIR_NAME="${BUG_ID_LOWER}-${SLUG}"
    BRANCH_NAME="${WS_PREFIX}/${DIR_NAME}"
    >&2 echo "$LOG Warning: branch name exceeded ${MAX_BRANCH_LENGTH} bytes; truncated to $BRANCH_NAME"
fi

BUGFIX_DIR="$REPO_ROOT/specs/$WS_PREFIX/$DIR_NAME"
BUGFIX_FILE="$BUGFIX_DIR/$WS_FILE"

# --- resolve the ORACLE ----------------------------------------------------
# The original spec whose acceptance criteria the bug violates. Specs are known to live
# in several places; a lookup hardcoded to specs/feature/ misses real ones (e.g. a story
# at specs/<id>-<slug>/). A fast change is the record of what it made true, so a later bug
# can regress it: specs/fast/<id>-* is searched, and its delta specs (specs/<capability>/
# spec.md, possibly several) are the oracle. So are the older records of small changes:
# OpenSpec changes from 0.12–0.14 (openspec/changes/[archive/<date>-]<id>-*) and pre-0.12
# specs/mini/ items.
ORACLE_DIR=""
ORACLE_SPEC=""
ORACLE_SPECS=""   # newline-separated: every delta spec when the oracle is a fast change (or a 0.12–0.14 OpenSpec change)
ORACLE_SEARCHED="specs/<id>-*, specs/feature/<id>-*, specs/fast/<id>-*, specs/fix/<id>-*, specs/mini/<id>-*, .specify/features/<id>-*, openspec/changes/[archive/<date>-]<id>-*"

find_oracle() {
    local id="$1"
    local base
    for base in "$REPO_ROOT/specs" "$REPO_ROOT/specs/feature" "$REPO_ROOT/specs/fast" "$REPO_ROOT/specs/fix" "$REPO_ROOT/specs/mini" "$REPO_ROOT/.specify/features" "$REPO_ROOT/openspec/changes"; do
        [ -d "$base" ] || continue
        local dir
        for dir in "$base/$id"-*; do
            [ -d "$dir" ] || continue
            echo "$dir"
            return 0
        done
    done
    # Archived OpenSpec changes carry a date prefix; anchor it so an ID never matches the date.
    for dir in "$REPO_ROOT/openspec/changes/archive/"[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]-"$id"-*; do
        [ -d "$dir" ] || continue
        echo "$dir"
        return 0
    done
    return 1
}

# Pick the first spec-shaped file present; casing varies across the corpus
# (SPEC.md and Preplan.md both occur in real repos).
find_oracle_spec() {
    local dir="$1"
    local candidate
    for candidate in "$dir/spec.md" "$dir/SPEC.md" "$dir/Spec.md" "$dir/mini-spec.md"; do
        [ -f "$candidate" ] && echo "$candidate" && return 0
    done
    # A fast change (or a 0.12–0.14 OpenSpec change): its delta specs under specs/<capability>/spec.md (first one).
    if [ -d "$dir/specs" ]; then
        candidate="$(find "$dir/specs" -name spec.md -type f 2>/dev/null | LC_ALL=C sort | head -n 1)"
        [ -n "$candidate" ] && echo "$candidate" && return 0
    fi
    return 1
}

# Does this project have ANY specs? A missing oracle means different things depending on the
# answer: with specs present it is a scope decision (SPEC-GAP); with none it is a brownfield
# project (NO-SPEC) and triage must fall to a lower rung of the oracle ladder instead of
# routing the bug to the feature flow as new scope.
HAS_SPEC_CORPUS=false
for base in "$REPO_ROOT/specs" "$REPO_ROOT/specs/feature" "$REPO_ROOT/.specify/features"; do
    [ -d "$base" ] || continue
    for d in "$base"/*/; do
        [ -d "$d" ] || continue
        # bug, fast and (pre-0.12) mini workspaces are not a spec corpus: each records one
        # small change, so its presence does not mean anyone scoped the rest of the product
        case "$(basename "$d")" in fix|fast|mini) continue;; esac
        HAS_SPEC_CORPUS=true; break 2
    done
done

if [ -n "$ORACLE_ID" ]; then
    if ORACLE_DIR=$(find_oracle "$ORACLE_ID"); then
        ORACLE_SPEC=$(find_oracle_spec "$ORACLE_DIR" || echo "")
        if [ -z "$ORACLE_SPEC" ]; then
            >&2 echo "$LOG Warning: found $ORACLE_DIR but no spec.md inside — the AC oracle is incomplete."
        elif [ -d "$ORACLE_DIR/specs" ]; then
            # A fast change can touch several capabilities; ORACLE_SPEC is only the first.
            ORACLE_SPECS="$(find "$ORACLE_DIR/specs" -name spec.md -type f 2>/dev/null | LC_ALL=C sort)"
            n_specs=$(printf '%s\n' "$ORACLE_SPECS" | grep -c .)
            if [ "$n_specs" -gt 1 ]; then
                >&2 echo "$LOG Note: $ORACLE_DIR changed $n_specs capabilities (ORACLE_SPECS); cite the one whose requirement the bug violates."
            fi
        fi
    else
        ORACLE_DIR=""
        >&2 echo "$LOG Warning: no spec directory found for oracle story '$ORACLE_ID'."
        >&2 echo "$LOG          Searched: $ORACLE_SEARCHED"
        if [ "$KIND" = fast ]; then
            >&2 echo "$LOG          A fast change with no owning spec is fine: its own spec.md is the record."
        elif [ "$HAS_SPEC_CORPUS" = true ]; then
            >&2 echo "$LOG          Other specs DO exist here, so this is a SPEC-GAP candidate:"
            >&2 echo "$LOG          someone scoped this area and left this behaviour out."
        else
            >&2 echo "$LOG          This project has NO specs at all — that is NO-SPEC, not SPEC-GAP."
            >&2 echo "$LOG          Triage must fall to the oracle ladder: rung 2 (an existing test that"
            >&2 echo "$LOG          encodes the contract) or rung 3 (a derived contract, ratified by a"
            >&2 echo "$LOG          named human). Rung 3 also requires characterization tests."
        fi
    fi
fi

# --- create ----------------------------------------------------------------

if [ "$DRY_RUN" != true ]; then
    if [ "$HAS_GIT" = true ]; then
        if ! branch_error=$(git checkout -q -b "$BRANCH_NAME" 2>&1); then
            current_branch="$(git rev-parse --abbrev-ref HEAD 2>/dev/null || true)"
            if git branch --list "$BRANCH_NAME" | grep -q .; then
                if [ "$ALLOW_EXISTING" = true ]; then
                    if [ "$current_branch" != "$BRANCH_NAME" ]; then
                        if ! switch_error=$(git checkout -q "$BRANCH_NAME" 2>&1); then
                            >&2 echo "Error: failed to switch to existing branch '$BRANCH_NAME'. Resolve local changes and retry."
                            [ -n "$switch_error" ] && >&2 printf '%s\n' "$switch_error"
                            exit 1
                        fi
                    fi
                else
                    >&2 echo "Error: branch '$BRANCH_NAME' already exists. Pass --allow-existing-branch to resume this $WORK_NOUN."
                    exit 1
                fi
            else
                >&2 echo "Error: failed to create git branch '$BRANCH_NAME'."
                [ -n "$branch_error" ] && >&2 printf '%s\n' "$branch_error"
                exit 1
            fi
        fi
    else
        >&2 echo "$LOG Warning: git repository not detected; skipped branch creation for $BRANCH_NAME"
    fi

    mkdir -p "$BUGFIX_DIR"

    # A bug gets one file; a fast change gets proposal.md, design.md, tasks.md and specs/.
    ws_files="$WS_FILE:$WS_TEMPLATE"
    [ "$KIND" = fast ] && ws_files="proposal.md:fast/proposal design.md:fast/design tasks.md:fast/tasks"
    for pair in $ws_files; do
        f="${pair%%:*}"; tname="${pair#*:}"
        [ -f "$BUGFIX_DIR/$f" ] && continue
        TEMPLATE=$(resolve_template "$tname" "$REPO_ROOT") || true
        if [ -n "$TEMPLATE" ] && [ -f "$TEMPLATE" ]; then
            cp "$TEMPLATE" "$BUGFIX_DIR/$f"
        else
            >&2 echo "Warning: template $tname not found; created empty $f"
            touch "$BUGFIX_DIR/$f"
        fi
    done
    [ "$KIND" = fast ] && mkdir -p "$BUGFIX_DIR/specs"

    # Persist the resolved directory so common.sh's get_feature_paths() picks it
    # up (priority 2) — this is what lets the existing /speckit-tasks and
    # /speckit-implement operate on specs/fix/ without any core-script change.
    FEATURE_JSON="$REPO_ROOT/.specify/feature.json"
    REL_DIR="specs/$WS_PREFIX/$DIR_NAME"
    if command -v jq >/dev/null 2>&1; then
        if [ -f "$FEATURE_JSON" ]; then
            tmp=$(mktemp)
            jq --arg d "$REL_DIR" --arg b "$BRANCH_NAME" --arg k "$JSON_KIND" \
               '.feature_directory=$d | .branch=$b | .kind=$k' \
               "$FEATURE_JSON" > "$tmp" && mv "$tmp" "$FEATURE_JSON"
        else
            jq -n --arg d "$REL_DIR" --arg b "$BRANCH_NAME" --arg k "$JSON_KIND" \
               '{feature_directory:$d, branch:$b, kind:$k}' > "$FEATURE_JSON"
        fi
    else
        printf '{"feature_directory":"%s","branch":"%s","kind":"%s"}\n' \
            "$(json_escape "$REL_DIR")" "$(json_escape "$BRANCH_NAME")" "$JSON_KIND" > "$FEATURE_JSON"
    fi
fi

# --- report ----------------------------------------------------------------

DIR_KEY="BUGFIX_DIR"; FILE_KEY="BUGFIX_FILE"; ID_KEY="BUG_ID"
[ "$KIND" = fast ] && { DIR_KEY="FAST_DIR"; FILE_KEY="FAST_FILE"; ID_KEY="WORK_ITEM_ID"; }

if $JSON_MODE; then
    if command -v jq >/dev/null 2>&1; then
        jq -cn \
            --arg branch "$BRANCH_NAME" \
            --arg dir "$BUGFIX_DIR" \
            --arg file "$BUGFIX_FILE" \
            --arg bug "$BUG_ID" \
            --arg oracle_dir "$ORACLE_DIR" \
            --arg oracle_spec "$ORACLE_SPEC" \
            --arg searched "$ORACLE_SEARCHED" \
            --arg oracle_specs "$ORACLE_SPECS" \
            --argjson has_specs "$HAS_SPEC_CORPUS" \
            --argjson dry "$($DRY_RUN && echo true || echo false)" \
            --arg dk "$DIR_KEY" --arg fk "$FILE_KEY" --arg ik "$ID_KEY" \
            '{BRANCH_NAME:$branch,($dk):$dir,($fk):$file,($ik):$bug,ORACLE_DIR:$oracle_dir,ORACLE_SPEC:$oracle_spec,ORACLE_SPECS:($oracle_specs | split("\n") | map(select(length > 0))),ORACLE_SEARCHED:$searched,HAS_SPEC_CORPUS:$has_specs,DRY_RUN:$dry}
             + (if $ik == "WORK_ITEM_ID" then {FAST_PROPOSAL:$file, FAST_DESIGN:($dir+"/design.md"), FAST_TASKS:($dir+"/tasks.md"), FAST_SPECS_DIR:($dir+"/specs")} else {} end)'
    else
        specs_json=""
        while IFS= read -r f; do
            [ -n "$f" ] && specs_json="${specs_json:+$specs_json,}\"$(json_escape "$f")\""
        done <<< "$ORACLE_SPECS"
        printf '{"BRANCH_NAME":"%s","%s":"%s","%s":"%s","%s":"%s","ORACLE_DIR":"%s","ORACLE_SPEC":"%s","ORACLE_SPECS":[%s],"DRY_RUN":%s}\n' \
            "$(json_escape "$BRANCH_NAME")" "$DIR_KEY" "$(json_escape "$BUGFIX_DIR")" "$FILE_KEY" "$(json_escape "$BUGFIX_FILE")" \
            "$ID_KEY" "$(json_escape "$BUG_ID")" "$(json_escape "$ORACLE_DIR")" "$(json_escape "$ORACLE_SPEC")" \
            "$specs_json" "$($DRY_RUN && echo true || echo false)"
    fi
else
    echo "BRANCH_NAME: $BRANCH_NAME"
    echo "$DIR_KEY: $BUGFIX_DIR"
    echo "$FILE_KEY: $BUGFIX_FILE"
    echo "$ID_KEY: $BUG_ID"
    if [ "$SUPPORTS_FEATURE_JSON" != true ]; then
        echo "FEATURE_JSON_SUPPORT: no (older .specify) — FEATURE_DIR resolves via the $WS_PREFIX/ branch name"
    fi
    if [ -n "$ORACLE_DIR" ]; then
        echo "ORACLE_DIR: $ORACLE_DIR"
        echo "ORACLE_SPEC: ${ORACLE_SPEC:-<none found>}"
        if [ "$(printf '%s\n' "$ORACLE_SPECS" | grep -c .)" -gt 1 ]; then
            printf '%s\n' "$ORACLE_SPECS" | sed 's/^/ORACLE_SPECS: /'
        fi
    else
        echo "ORACLE_DIR: <unresolved>"
    fi
fi
