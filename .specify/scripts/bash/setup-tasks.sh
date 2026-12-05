#!/usr/bin/env bash

set -e

# Parse command line arguments
JSON_MODE=false
BUGFIX_MODE=false

for arg in "$@"; do
    case "$arg" in
        --json) JSON_MODE=true ;;
        --bugfix) BUGFIX_MODE=true ;;
        --mini) echo "ERROR: --mini is gone since 0.12.0: run /speckit-fast <work-item> (specs/fast/<id>-<slug>/)." >&2; exit 1 ;;
        --help|-h)
            echo "Usage: $0 [--json] [--bugfix]"
            echo "  --json    Output results in JSON format"
            echo "  --bugfix  Bug-fix workspace: require bugfix.md in place of plan.md + spec.md"
            echo "  --help    Show this help message"
            exit 0
            ;;
        *) echo "ERROR: Unknown option '$arg'" >&2; exit 1 ;;
    esac
done

# Source common functions
SCRIPT_DIR="$(CDPATH="" cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/common.sh"

# Get feature paths
_paths_output=$(get_feature_paths) || { echo "ERROR: Failed to resolve feature paths" >&2; exit 1; }
eval "$_paths_output"
unset _paths_output

# Validate branch
# If feature.json pins an existing feature directory, branch naming is not required.
if ! feature_json_matches_feature_dir "$REPO_ROOT" "$FEATURE_DIR"; then
    check_feature_branch "$CURRENT_BRANCH" "$HAS_GIT" || exit 1
fi

# A bug-fix workspace carries a single bugfix.md and deliberately has no
# plan.md and no spec.md — the bug cites the spec it broke rather than authoring
# one. Without this branch, `/speckit-tasks` aborted on the missing plan.md, so
# the T2 path in the fix skill ("run tasks to produce a proper tasks.md") could
# never run. check-prerequisites.sh already had --bugfix; this script was simply
# never given the matching flag.
BUGFIX_DOC="$FEATURE_DIR/bugfix.md"

if $BUGFIX_MODE; then
    if [[ ! -f "$BUGFIX_DOC" ]]; then
        echo "ERROR: bugfix.md not found in $FEATURE_DIR" >&2
        echo "Run /speckit-fix or /speckit-triage first to create the bug-fix workspace." >&2
        exit 1
    fi
else
    if [[ ! -f "$IMPL_PLAN" ]]; then
        echo "ERROR: plan.md not found in $FEATURE_DIR" >&2
        echo "Run /speckit-plan first to create the implementation plan." >&2
        if [[ -f "$BUGFIX_DOC" ]]; then
            echo "(This looks like a bug-fix workspace — pass --bugfix; bug fixes have no plan.md.)" >&2
        fi
        exit 1
    fi

    if [[ ! -f "$FEATURE_SPEC" ]]; then
        echo "ERROR: spec.md not found in $FEATURE_DIR" >&2
        echo "Run /speckit-specify first to create the feature structure." >&2
        exit 1
    fi
fi

# Build available docs list
docs=()
# Bug-fix workspaces surface bugfix.md as their primary document, mirroring
# check-prerequisites.sh --bugfix.
$BUGFIX_MODE && [[ -f "$BUGFIX_DOC" ]] && docs+=("bugfix.md")
[[ -f "$RESEARCH" ]] && docs+=("research.md")
[[ -f "$DATA_MODEL" ]] && docs+=("data-model.md")
if [[ -d "$CONTRACTS_DIR" ]] && [[ -n "$(ls -A "$CONTRACTS_DIR" 2>/dev/null)" ]]; then
    docs+=("contracts/")
fi
[[ -f "$QUICKSTART" ]] && docs+=("quickstart.md")

# Resolve tasks template through override stack
TASKS_TEMPLATE=$(resolve_template "tasks-template" "$REPO_ROOT") || true
if [[ -z "$TASKS_TEMPLATE" ]] || [[ ! -f "$TASKS_TEMPLATE" ]]; then
    echo "ERROR: Could not resolve required tasks-template from the template override stack for $REPO_ROOT" >&2
    echo "Template 'tasks-template' was not found in any supported location (overrides, presets, extensions, or shared core). Add an override at .specify/templates/overrides/tasks-template.md, or run 'specify init' / reinstall shared infra to restore the core .specify/templates/tasks-template.md template." >&2
    exit 1
fi

# Output results
if $JSON_MODE; then
    if has_jq; then
        if [[ ${#docs[@]} -eq 0 ]]; then
            json_docs="[]"
        else
            json_docs=$(printf '%s\n' "${docs[@]}" | jq -R . | jq -s .)
        fi
        jq -cn \
            --arg feature_dir "$FEATURE_DIR" \
            --argjson docs "$json_docs" \
            --arg tasks_template "${TASKS_TEMPLATE:-}" \
            '{FEATURE_DIR:$feature_dir,AVAILABLE_DOCS:$docs,TASKS_TEMPLATE:$tasks_template}'
    else
        if [[ ${#docs[@]} -eq 0 ]]; then
            json_docs="[]"
        else
            json_docs=$(for d in "${docs[@]}"; do printf '"%s",' "$(json_escape "$d")"; done)
            json_docs="[${json_docs%,}]"
        fi
        printf '{"FEATURE_DIR":"%s","AVAILABLE_DOCS":%s,"TASKS_TEMPLATE":"%s"}\n' \
            "$(json_escape "$FEATURE_DIR")" "$json_docs" "$(json_escape "${TASKS_TEMPLATE:-}")"
    fi
else
    echo "FEATURE_DIR: $FEATURE_DIR"
    echo "TASKS_TEMPLATE: ${TASKS_TEMPLATE:-not found}"
    echo "AVAILABLE_DOCS:"
    check_file "$RESEARCH" "research.md"
    check_file "$DATA_MODEL" "data-model.md"
    check_dir "$CONTRACTS_DIR" "contracts/"
    check_file "$QUICKSTART" "quickstart.md"
fi
