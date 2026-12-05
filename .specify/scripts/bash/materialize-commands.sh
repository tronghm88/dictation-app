#!/usr/bin/env bash
# Materialise the SpecKit command prompts into the project as invocable skills.
#
# Source : .specify/templates/commands/<name>.md   (canonical prompts, copied by /speckit:init)
# Target : .claude/skills/speckit-<name>/SKILL.md  (what the dev invokes as /speckit-<name>)
#
# Why: the plugin's own speckit:* skills are fixed — editing them means editing the
# plugin, which every project then shares. Projects differ, so each project gets its
# own copy here.
#
# Refresh (managed-files.sh): every file written is recorded in .specify/managed-files.json.
# A re-run REFRESHES a file nobody edited, so upstream fixes reach the project, and KEEPS a
# file the project changed. The durable way to change a command is a customisation
# (speckit-ext.sh customize <cmd>) — the engine composes it with the core command, so the
# project keeps receiving fixes; a command a preset owns is skipped here.
#
# Layout matches `specify init --integration claude` exactly, so a project scaffolded
# by the CLI and one scaffolded by the plugin are indistinguishable.
#
# Commands belong to a *flow* (.specify/flows.json): the feature cycle inherited from
# spec-kit, and Techvify's fast flow (/speckit-fast for small features and small business
# changes, /speckit-fix for bugs). Both
# materialise by default; --flow <id> narrows it to one, and the summary reports each flow
# separately. The fast flow was called `mini` before 0.14.0 and `bugfix` before 0.8.0, so both
# are accepted as its aliases.

set -e

FORCE=false
CHECK_ONLY=false
ONLY_FLOW=""
ONLY_NAMES=""
DIFF_NAMES=""
ADOPT_NAMES=""
CHANGES_NAMES=""
MERGE_NAMES=""
RESOLVED_NAMES=""
SOURCE_DIR=""
BASE_DIR=""
PREVIOUS_DIR="${SPECKIT_PREVIOUS_TEMPLATES:-}"
PROJECT_DIR="${CLAUDE_PROJECT_DIR:-$(pwd)}"

# Abort with a clear message when an option that takes a value has none.
need_value() {
    if [ $# -lt 2 ]; then
        echo "Error: $1 requires a value" >&2
        exit 1
    fi
}

while [ $# -gt 0 ]; do
    case "$1" in
        --force) FORCE=true ;;
        --check) CHECK_ONLY=true ;;
        # `need_value` before every shift. Without it, `--flow` as the final
        # argument shifted $# to 0, assigned an empty ONLY_FLOW, then hit the
        # loop's trailing `shift` with nothing left — which returns 1 and, under
        # `set -e`, killed the script with NO output at all. A bare typo looked
        # like a broken install.
        --flow) need_value "$@"; shift; ONLY_FLOW="$1" ;;
        --project) need_value "$@"; shift; PROJECT_DIR="$1" ;;
        --only)    need_value "$@"; shift; ONLY_NAMES="$1" ;;
        --diff)    need_value "$@"; shift; DIFF_NAMES="$1" ;;
        --adopt)   need_value "$@"; shift; ADOPT_NAMES="$1" ;;
        --previous) need_value "$@"; shift; PREVIOUS_DIR="$1" ;;
        --changes) need_value "$@"; shift; CHANGES_NAMES="$1" ;;
        --merge)   need_value "$@"; shift; MERGE_NAMES="$1" ;;
        --resolved) need_value "$@"; shift; RESOLVED_NAMES="$1" ;;
        --source)  need_value "$@"; shift; SOURCE_DIR="$1" ;;
        --base-dir) need_value "$@"; shift; BASE_DIR="$1" ;;
        --help|-h)
            echo "Usage: materialize-commands.sh [--force] [--check] [--flow <id>] [--only a,b]"
            echo "                               [--diff a,b|all] [--adopt a,b|all] [--previous <dir>] [--project <dir>]"
            echo "                               [--changes a,b|all] [--merge a,b] [--source <dir>]"
            echo ""
            echo "  --force     Overwrite every project command file, edited or not (a preset's are still skipped)"
            echo "  --check     Report what would change; write nothing"
            echo "  --flow      Only this flow (see .specify/flows.json: feature, fast; mini and bugfix = fast)"
            echo "  --only      Only these commands (comma list, e.g. plan,tasks)"
            echo "  --diff      Print what refreshing these would change (project file -> framework); write nothing"
            echo "  --adopt     Replace these kept files with the framework version and track them from now on"
            echo "  --previous  The command templates BEFORE this refresh; a file identical to their"
            echo "              rendering is provably unedited and is refreshed (set by /speckit:init)"
            echo "  --changes   For kept files: what speckit changed (base -> new) and what the project"
            echo "              changed (base -> project file), and whether --merge is possible; write nothing"
            echo "  --merge     Three-way merge of a kept file: the project's edit + the framework's change."
            echo "              Only when the base is provable (needs --previous, and the recorded hash must"
            echo "              equal the previous rendering); exit 3 when a merge left conflict markers"
            echo "  --resolved  After resolving a --merge conflict: check no markers are left, then record"
            echo "              the new version as the file's base (until then the old base stays)"
            echo "  --source    Render from these command templates instead of the project's (preview an"
            echo "              update against the plugin's templates before /speckit:init copies them)"
            echo "  --base-dir  <dir>/speckit-<name>/SKILL.md as the PREVIOUS speckit rendered them (its own"
            echo "              materializer — rendering can change between versions): a merge base when its"
            echo "              hash equals the recorded one (set by /speckit:update)"
            echo "  --project   Project root (defaults to \$CLAUDE_PROJECT_DIR or cwd)"
            exit 0
            ;;
        *) echo "Unknown option: $1" >&2; exit 1 ;;
    esac
    shift
done

case "$ONLY_FLOW" in mini|bugfix) ONLY_FLOW="fast" ;; esac  # its names before 0.14.0 / 0.8.0

SRC="${SOURCE_DIR:-$PROJECT_DIR/.specify/templates/commands}"

if [ ! -d "$SRC" ]; then
    echo "ERROR: $SRC not found. Run /speckit:init first to copy the framework." >&2
    exit 1
fi

FLOWS="$PROJECT_DIR/.specify/flows.json"
# Rendering from another framework (--source <.specify>/templates/commands): use its flows too.
[ -n "$SOURCE_DIR" ] && [ -f "$SOURCE_DIR/../../flows.json" ] && FLOWS="$SOURCE_DIR/../../flows.json"

# Which flow a command belongs to. flows.json is the authority; the fallback keeps
# this working on a project whose framework predates it, or without jq.
flow_of() {
    local name="$1" f=""
    if [ -f "$FLOWS" ] && command -v jq >/dev/null 2>&1; then
        f=$(jq -r --arg n "$name" '
            .flows | to_entries
            | map(select((.value.sequence + (.value.supporting // [])) | index($n)))
            | .[0].key // ""' "$FLOWS")
    fi
    if [ -z "$f" ]; then
        case "$name" in
            fast|mini|triage|reproduce|fix) f="fast" ;;
            "")                        f="other" ;;
            *)                         f="feature" ;;
        esac
    fi
    [ -z "$f" ] && f="other"
    # a flows.json from before 0.14.0 names the fast flow `mini`, and one from before 0.8.0 `bugfix`
    case "$f" in mini|bugfix) f="fast" ;; esac
    printf '%s' "$f"
}

# A flow's author, so a materialised command is not miscredited: the fast flow is
# Techvify's, the feature cycle is spec-kit's. An `author:` in the template wins.
author_of() {
    local tmpl="$1" flow="$2" a=""
    a=$(sed -n '/^---[[:space:]]*$/,/^---[[:space:]]*$/p' "$tmpl" \
        | sed -n 's/^author:[[:space:]]*//p' | head -n 1 | sed -e 's/^"//' -e 's/"$//')
    if [ -z "$a" ] && [ -f "$FLOWS" ] && command -v jq >/dev/null 2>&1; then
        a=$(jq -r --arg f "$flow" '.flows[$f].author // ""' "$FLOWS")
    fi
    if [ -z "$a" ]; then
        case "$flow" in
            fast|mini|bugfix) a="Techvify" ;;
            *)           a="github-spec-kit" ;;
        esac
    fi
    printf '%s' "$a"
}

# Argument hints, mirroring the CLI's ARGUMENT_HINTS so project skills carry the
# same affordances as CLI-scaffolded ones.
hint_for() {
    case "$1" in
        specify)       echo "Describe the feature you want to specify" ;;
        plan)          echo "Optional guidance for the planning phase" ;;
        tasks)         echo "Optional task generation constraints" ;;
        implement)     echo "Optional implementation guidance or task filter" ;;
        analyze)       echo "Optional focus areas for analysis" ;;
        clarify)       echo "Optional areas to clarify in the spec" ;;
        constitution)  echo "Principles or values for the project constitution" ;;
        checklist)     echo "Domain or focus area for the checklist" ;;
        taskstoissues) echo "Optional filter or label for GitHub issues" ;;
        preplan)       echo "Work-item ID, URL, or pasted user story to pre-analyse" ;;
        testing)       echo "Feature ID, base URL, or case filter (e.g. 'P1', 'TC-001,TC-003'); --skip-suites" ;;
        spectask)      echo "Work-item ID, URL, or pasted ticket text to convert into specify+plan prompts" ;;
        test-cases)    echo "Optional scope filter (e.g. 'P1 only', 'profile module', 'US2')" ;;
        execute-tests) echo "Optional scope (e.g. 'P1', 'TC-001,TC-002', 'US2'), --story <id>, --dry-run, --post <run>" ;;
        triage)        echo "Bug ID, work-item URL, or pasted bug report" ;;
        reproduce)     echo "Optional: unit-only | e2e-only" ;;
        fix)           echo "Bug ID, work-item URL, or pasted bug report — optionally --resume <stage>" ;;
        fast|mini)     echo "Work-item ID, URL, or pasted request (bug, small feature, small business change)" ;;
        *)             echo "" ;;
    esac
}

# Pull `description:` out of the template's own frontmatter (single-line form).
description_of() {
    sed -n '/^---[[:space:]]*$/,/^---[[:space:]]*$/p' "$1" \
        | sed -n 's/^description:[[:space:]]*//p' \
        | head -n 1 \
        | sed -e 's/^"//' -e 's/"$//'
}

# Everything after the closing frontmatter delimiter.
body_of() {
    awk 'BEGIN{c=0} /^---[[:space:]]*$/{c++; if(c<=2) next} c>=2{print}' "$1"
}

# The `scripts.sh:` value declared in frontmatter, which {SCRIPT} resolves to.
# Frontmatter stores it repo-relative ("scripts/bash/x.sh"); commands run it from
# the project root, so it needs the .specify/ prefix — matching CLI output.
script_of() {
    local v
    v=$(sed -n '/^---[[:space:]]*$/,/^---[[:space:]]*$/p' "$1" \
        | sed -n 's|^[[:space:]]*sh:[[:space:]]*||p' | head -n 1)
    [ -z "$v" ] && { printf ''; return; }
    case "$v" in
        .specify/*) printf '%s' "$v" ;;
        *)          printf '.specify/%s' "$v" ;;
    esac
}

# Resolve the placeholders the canonical templates use. Copying them raw would
# leave literal {SCRIPT} / {ARGS} / __SPECKIT_COMMAND_X__ in the project files.
#   {SCRIPT}                    -> the command's declared script invocation
#   {ARGS}                      -> $ARGUMENTS
#   __SPECKIT_COMMAND_SOME_CMD__ -> /speckit-some-cmd
resolve_placeholders() {
    local script_cmd="$1"
    awk -v script="$script_cmd" '
    {
        line = $0
        if (script != "") { gsub(/\{SCRIPT\}/, script, line) }
        gsub(/\{ARGS\}/, "$ARGUMENTS", line)
        gsub(/__AGENT__/, "Claude Code", line)
        gsub(/__CONTEXT_FILE__/, "CLAUDE.md", line)
        while (match(line, /__SPECKIT_COMMAND_[A-Z0-9_]+__/)) {
            ph = substr(line, RSTART, RLENGTH)
            # "__SPECKIT_COMMAND_" is 18 chars; the trailing "__" is 2. The name
            # therefore starts at 19 and runs for length-20.
            name = substr(ph, 19, length(ph) - 20)
            gsub(/_/, "-", name)
            cmd  = "/speckit-" tolower(name)
            line = substr(line, 1, RSTART - 1) cmd substr(line, RSTART + RLENGTH)
        }
        print line
    }'
}

# Templates reference paths repo-relatively (`templates/x.md`, `scripts/y.sh`), but in a
# project those live under .specify/. Mirrors CommandRegistrar.rewrite_project_relative_paths
# so a command materialised here looks for its assets in the same place a CLI-generated one
# does. Extension-local paths (.specify/extensions/<ext>/scripts/…) must stay intact, hence
# the leading-boundary guard rather than a blind replace.
rewrite_project_paths() {
    perl -pe '
        s{\.\./\.\./memory/}{.specify/memory/}g;
        s{\.\./\.\./scripts/}{.specify/scripts/}g;
        s{\.\./\.\./templates/}{.specify/templates/}g;
        s{(^|[\s`"\x27(])(?:\.?/)?memory/}{$1.specify/memory/}g;
        s{(^|[\s`"\x27(])(?:\.?/)?scripts/}{$1.specify/scripts/}g;
        s{(^|[\s`"\x27(])(?:\.?/)?templates/}{$1.specify/templates/}g;
        s{\.specify/\.specify/}{.specify/}g;
        s{\.specify\.specify/}{.specify/}g;
    '
}

. "$(dirname "$0")/managed-files.sh"
mf_load "$PROJECT_DIR"
OWNED="$(mf_preset_owned "$PROJECT_DIR")"
command -v jq >/dev/null 2>&1 || echo "note: jq not found — existing command files are kept as-is (no refresh tracking)."

# Render one command template to stdout. Field order and values mirror the CLI's
# _render_skill()/build_skill_frontmatter() exactly. user-invocable is what makes it
# available as a slash command, so it is not optional decoration.
render_command() {  # render_command <template> <name> <flow>
    local tmpl="$1" name="$2" flow="$3" desc hint author
    desc="$(description_of "$tmpl")"
    [ -z "$desc" ] && desc="SpecKit workflow command: $name"
    hint="$(hint_for "$name")"
    author="$(author_of "$tmpl" "$flow")"
    echo "---"
    echo "name: \"speckit-$name\""
    printf 'description: "%s"\n' "$(printf '%s' "$desc" | sed 's/"/\\"/g')"
    [ -n "$hint" ] && printf 'argument-hint: "%s"\n' "$(printf '%s' "$hint" | sed 's/"/\\"/g')"
    echo 'compatibility: "Requires spec-kit project structure with .specify/ directory"'
    echo 'metadata:'
    printf '  author: "%s"\n' "$author"
    echo "  flow: \"$flow\""
    echo "  source: \"templates/commands/$name.md\""
    echo 'user-invocable: true'
    echo 'disable-model-invocation: false'
    echo "---"
    echo
    body_of "$tmpl" | resolve_placeholders "$(script_of "$tmpl")" | rewrite_project_paths
}

RENDER_DIR="$(mktemp -d)"
trap 'rm -rf "$RENDER_DIR"' EXIT

created=0; refreshed=0; current=0; overwritten=0; customized=0; untracked=0; preset=0
KEPT_CUSTOM=""; KEPT_UNTRACKED=""; REFRESHED=""; REFRESHED_OLD=""; OWNED_LIST=""

# A project set up before managed-files.json has no record of what init wrote, so every
# command file reads "untracked". known-renders.json lists the sha256 of every command file
# an earlier speckit commit rendered: a match is an unedited copy of an older version, safe
# to refresh. Anything else was edited here and is kept. (tools/build-known-renders.sh)
KNOWN_RENDERS="$PROJECT_DIR/.specify/known-renders.json"
is_known_render() {  # is_known_render <name> <file>
    [ -f "$KNOWN_RENDERS" ] && command -v jq >/dev/null 2>&1 || return 1
    jq -e --arg n "$1" --arg h "$(mf_sha256 "$2")" '(.sha256[$n] // []) | index($h) != null' "$KNOWN_RENDERS" >/dev/null 2>&1
}
FLOW_REPORT=""
MERGE_SEEN=""; MERGE_REFUSED=0; MERGE_CONFLICTS=0
for tmpl in "$SRC"/*.md; do
    [ -f "$tmpl" ] || continue
    name="$(basename "$tmpl" .md)"
    flow="$(flow_of "$name")"
    if [ -n "$ONLY_FLOW" ] && [ "$flow" != "$ONLY_FLOW" ]; then
        continue
    fi
    if [ -n "$ONLY_NAMES" ] && ! in_list "$name" "$ONLY_NAMES"; then
        continue
    fi
    rel=".claude/skills/speckit-$name/SKILL.md"
    out="$PROJECT_DIR/$rel"
    FLOW_REPORT="$FLOW_REPORT$flow /speckit-$name
"
    if printf '%s\n' "$OWNED" | grep -qx "speckit-$name"; then
        preset=$((preset + 1)); OWNED_LIST="$OWNED_LIST /speckit-$name"
        continue
    fi

    rendered="$RENDER_DIR/$name.md"
    render_command "$tmpl" "$name" "$flow" > "$rendered"
    previous=""
    if [ -n "$PREVIOUS_DIR" ] && [ -f "$PREVIOUS_DIR/$name.md" ]; then
        previous="$RENDER_DIR/$name.previous.md"
        render_command "$PREVIOUS_DIR/$name.md" "$name" "$flow" > "$previous"
        # The flow id is part of the rendering, and the fast flow was `mini` before 0.14.0
        # and `bugfix` before 0.8.0 — so an unedited copy from then matches its previous
        # template only under the old id. Without this it would be kept as "untracked" and
        # miss every fix.
        if [ "$flow" = fast ] && [ -f "$out" ]; then
            for old_id in mini bugfix; do
                [ "$(mf_sha256 "$out")" = "$(mf_sha256 "$previous")" ] && break
                render_command "$PREVIOUS_DIR/$name.md" "$name" "$old_id" > "$previous"
            done
        fi
    fi
    status="$(mf_status "$out" "$rel" "$rendered" "$previous")"
    if [ "$status" = untracked ] && is_known_render "$name" "$out"; then
        status="known_old"
    fi

    # The version the project's edit started from (the merge base) — known only when the hash
    # recorded at the last write equals the previous rendering, or the copy kept for it in
    # .specify/merge-base/ (saved the first time the file was kept, so a later update can still
    # merge). Anything else is unknown: merging against the wrong base would silently undo
    # framework fixes, so --merge is refused.
    saved="$PROJECT_DIR/.specify/merge-base/speckit-$name.md"
    base=""
    if [ "$status" = customized ]; then
        rec="$(mf_recorded "$rel")"
        if [ -n "$BASE_DIR" ] && [ -f "$BASE_DIR/speckit-$name/SKILL.md" ] && [ "$rec" = "$(mf_sha256 "$BASE_DIR/speckit-$name/SKILL.md")" ]; then
            base="$BASE_DIR/speckit-$name/SKILL.md"
        elif [ -n "$previous" ] && [ "$rec" = "$(mf_sha256 "$previous")" ]; then
            base="$previous"
        elif [ -f "$saved" ] && [ "$rec" = "$(mf_sha256 "$saved")" ]; then
            base="$saved"
        fi
    fi

    if [ -n "$CHANGES_NAMES" ]; then
        if in_list "$name" "$CHANGES_NAMES" && { [ "$status" = customized ] || [ "$status" = untracked ]; }; then
            if [ -n "$base" ] && cmp -s "$base" "$rendered"; then
                echo "=== /speckit-$name ($status) merge: not needed — speckit did not change this command; your edit stays as it is"
            elif [ -n "$base" ]; then
                echo "=== /speckit-$name ($status) merge: available"
                echo "--- what speckit changed (the version you edited from -> new)"
                diff -u "$base" "$rendered" --label "speckit, before" --label "speckit, new" || true
                echo "--- what this project changed (the version you edited from -> your file)"
                diff -u "$base" "$out" --label "speckit, before" --label "project $rel" || true
            else
                echo "=== /speckit-$name ($status) merge: unavailable (the version this file was edited from is not known)"
                echo "--- your file -> new version"
                diff -u "$out" "$rendered" --label "project $rel" --label "speckit, new" || true
            fi
        fi
        continue
    fi

    if [ -n "$RESOLVED_NAMES" ]; then
        in_list "$name" "$RESOLVED_NAMES" || continue
        MERGE_SEEN="$MERGE_SEEN $name"
        if grep -qE '^(<<<<<<< this project|>>>>>>> speckit, new)' "$out" 2>/dev/null; then
            echo "/speckit-$name: conflict markers are still in $rel — resolve them first"
            MERGE_REFUSED=$((MERGE_REFUSED + 1)); continue
        fi
        [ "$CHECK_ONLY" = true ] || {
            mf_record "$rel" "$rendered"
            mkdir -p "$(dirname "$saved")"; cp "$rendered" "$saved"
        }
        echo "/speckit-$name: resolved — the new version is now its base"
        continue
    fi

    if [ -n "$MERGE_NAMES" ]; then
        in_list "$name" "$MERGE_NAMES" || continue
        MERGE_SEEN="$MERGE_SEEN $name"
        if grep -qE '^(<<<<<<< this project|>>>>>>> speckit, new)' "$out" 2>/dev/null; then
            echo "/speckit-$name: not merged — it still has conflict markers from an earlier merge; resolve them, then --resolved $name"
            MERGE_REFUSED=$((MERGE_REFUSED + 1)); continue
        fi
        if [ -z "$base" ]; then
            echo "/speckit-$name: not merged — the version it was edited from is not known (status: $status). Choose: take the new version (--adopt), keep yours, or a customisation."
            MERGE_REFUSED=$((MERGE_REFUSED + 1)); continue
        fi
        command -v git >/dev/null 2>&1 || { echo "/speckit-$name: not merged — git is required for a three-way merge"; MERGE_REFUSED=$((MERGE_REFUSED + 1)); continue; }
        merged="$RENDER_DIR/$name.merged.md"; cp "$out" "$merged"
        set +e
        git merge-file -L "this project" -L "speckit, before" -L "speckit, new" "$merged" "$base" "$rendered"
        rc=$?
        set -e
        if [ "$rc" -lt 0 ] || [ "$rc" -gt 127 ]; then
            echo "/speckit-$name: merge failed (git merge-file exit $rc); file unchanged"; MERGE_REFUSED=$((MERGE_REFUSED + 1)); continue
        fi
        [ "$CHECK_ONLY" = true ] || {
            cp "$merged" "$out"
            mkdir -p "$(dirname "$saved")"
            if [ "$rc" -eq 0 ]; then
                mf_record "$rel" "$rendered"   # clean: the new version is the base from now on
                cp "$rendered" "$saved"
            else
                # Conflicts: the base stays the old one until --resolved (a revert or "keep mine"
                # must not leave a record claiming the edit started from the new version).
                [ "$base" = "$saved" ] || cp "$base" "$saved"
            fi
        }
        if [ "$rc" -eq 0 ]; then
            echo "/speckit-$name: merged — your edit kept, speckit's changes applied"
        else
            echo "/speckit-$name: merged with $rc conflict(s) — resolve the <<<<<<< / >>>>>>> blocks in $rel, then run --resolved $name"
            MERGE_CONFLICTS=$((MERGE_CONFLICTS + rc))
        fi
        continue
    fi

    if [ -n "$DIFF_NAMES" ]; then
        if in_list "$name" "$DIFF_NAMES" && [ "$status" != current ] && [ "$status" != missing ]; then
            echo "=== /speckit-$name ($status): project file -> framework version"
            diff -u "$out" "$rendered" --label "project $rel" --label "framework templates/commands/$name.md" || true
        fi
        continue
    fi

    action=""
    if [ "$FORCE" = true ] || { [ -n "$ADOPT_NAMES" ] && in_list "$name" "$ADOPT_NAMES" && [ "$status" != missing ]; }; then
        case "$status" in
            current) action="record"; current=$((current + 1)) ;;
            *)       action="write"; overwritten=$((overwritten + 1)) ;;
        esac
    else
        case "$status" in
            missing)    action="write"; created=$((created + 1)) ;;
            current)    action="record"; current=$((current + 1)) ;;
            stale)      action="write"; refreshed=$((refreshed + 1)); REFRESHED="$REFRESHED /speckit-$name" ;;
            known_old)  action="write"; refreshed=$((refreshed + 1)); REFRESHED_OLD="$REFRESHED_OLD /speckit-$name" ;;
            customized) customized=$((customized + 1)); KEPT_CUSTOM="$KEPT_CUSTOM $name" ;;
            untracked)  untracked=$((untracked + 1)); KEPT_UNTRACKED="$KEPT_UNTRACKED $name" ;;
        esac
    fi
    [ "$CHECK_ONLY" = true ] && continue
    case "$action" in
        write)
            mkdir -p "$(dirname "$out")"
            cp "$rendered" "$out"
            mf_record "$rel" "$out"
            rm -f "$saved"
            ;;
        record) mf_record "$rel" "$out"; rm -f "$saved" ;;
        "")     # kept: remember the version the edit started from, for a later --merge
            if [ "$status" = customized ] && [ -n "$base" ] && [ "$base" != "$saved" ]; then
                mkdir -p "$(dirname "$saved")"; cp "$base" "$saved"
            fi ;;
    esac
done
[ -n "$DIFF_NAMES" ] || [ -n "$CHANGES_NAMES" ] && exit 0
if [ -n "$MERGE_NAMES$RESOLVED_NAMES" ]; then
    [ "$CHECK_ONLY" = true ] || mf_save
    for n in ${MERGE_NAMES//,/ } ${RESOLVED_NAMES//,/ }; do
        case " $MERGE_SEEN " in *" $n "*) ;; *) echo "/speckit-$n: no such command"; MERGE_REFUSED=$((MERGE_REFUSED + 1)) ;; esac
    done
    [ "$MERGE_CONFLICTS" -eq 0 ] || exit 3
    [ "$MERGE_REFUSED" -eq 0 ] || exit 4
    exit 0
fi
[ "$CHECK_ONLY" = true ] || mf_save

if [ -n "$ONLY_FLOW" ]; then
    echo "Flow: $ONLY_FLOW only."
fi
if [ -n "$FLOW_REPORT" ] && [ -z "$ONLY_NAMES" ]; then
    echo "$FLOW_REPORT" | grep -v '^$' | sort | awk '
        { if ($1 != cur) { if (cur != "") printf "\n"; printf "  %s: %s", $1, $2; cur = $1 }
          else printf ", %s", $2 }
        END { if (cur != "") printf "\n" }'
fi
verb="Project commands in .claude/skills/:"
[ "$CHECK_ONLY" = true ] && verb="Would change, in .claude/skills/:"
echo "$verb $created created, $refreshed refreshed, $overwritten overwritten, $current current, $customized customized (kept), $untracked untracked (kept), $preset preset-owned."
[ -n "$REFRESHED" ] && echo "  refreshed (unedited, framework changed):$REFRESHED"
[ -n "$REFRESHED_OLD" ] && echo "  refreshed (unedited copy of an earlier speckit version, now tracked):$REFRESHED_OLD"
if [ -n "$KEPT_CUSTOM" ]; then
    echo "  edited in this project, kept:$(printf ' /speckit-%s' $KEPT_CUSTOM)"
    echo "    These no longer receive framework fixes. To keep your change AND get fixes, move it"
    echo "    into a customisation (speckit-ext.sh customize <cmd>), then --adopt <cmd>."
fi
if [ -n "$KEPT_UNTRACKED" ]; then
    echo "  untracked (from before refresh tracking), kept:$(printf ' /speckit-%s' $KEPT_UNTRACKED)"
    echo "    Review with --diff $(printf '%s' "$KEPT_UNTRACKED" | sed 's/^ //; s/ /,/g'), then --adopt the ones with no local edits."
fi
[ -n "$OWNED_LIST" ] && echo "  owned by a preset (the engine composes them):$OWNED_LIST"
exit 0
