#!/usr/bin/env bash
# Install, update and author SpecKit extensions from the Techvify catalog, and customise
# core commands per project without forking them.
#
#   speckit-ext.sh search [query]          catalog extensions and presets
#   speckit-ext.sh info <id>               one catalog entry
#   speckit-ext.sh add <id> [--priority N] [--force]
#   speckit-ext.sh remove <id> [--purge-config]
#   speckit-ext.sh list                    installed extensions/presets vs the catalog
#   speckit-ext.sh update [<id>] [--ref <tag>|latest]
#   speckit-ext.sh sync [--ref <tag>]      refresh the local catalog checkout
#   speckit-ext.sh dev <path>              (re)install an extension from a working copy
#   speckit-ext.sh new <id> --into <speckit-extensions checkout> [--name "Name"]
#   speckit-ext.sh customize <command> [--strategy append|prepend|wrap|replace]
#   speckit-ext.sh uncustomize <command>   drop a customisation, back to the core command
#   speckit-ext.sh recompose               re-apply customisations after a core refresh
#   speckit-ext.sh sidecars                re-apply installed extensions' MCP servers/skills
#   speckit-ext.sh prune <id>              delete legacy skill copies an extension replaces
#   speckit-ext.sh hash <dir>              tree hash, as catalog.json records it
#
# The engine is the Techvify fork of the Spec Kit CLI (`tspecify`): it validates manifests,
# copies extensions into .specify/extensions/, registers their commands as skills and their
# hooks in .specify/extensions.yml. This script only adds what the engine cannot do here:
#
#   - Fetching. The engine downloads catalogs with python-urllib and only knows GitHub/ADO/
#     Bitbucket auth; Techvify's GitLab sits behind Cloudflare, which rejects urllib. git
#     already works for every engineer (it is how the plugin itself installs), so the
#     catalog is a shallow git checkout and the engine installs from it with --dev (a copy).
#   - Integrity. Before installing, the extension directory's tree hash is compared with
#     the one CI recorded in catalog.json.
#   - Sidecars. MCP servers and plain skills an extension declares in techvify.json, which
#     the upstream manifest format has no field for.
#   - Customisation. `customize` turns "our plan needs a data-migration section" into a
#     project-local preset that APPENDS to the core command, so the project keeps getting
#     upstream fixes instead of owning a forked copy.
#
# Configuration: .specify/techvify-extensions.json (committed, so the team shares one
# catalog version and one engine version). Environment overrides:
#   TSPECIFY            engine command, e.g. "tspecify" or "uvx --from /path/to/fork tspecify"
#   SPECKIT_EXT_SOURCE  use this local speckit-extensions checkout instead of git (CI, authors)
#   SPECKIT_EXT_CACHE   cache root (default: ${XDG_CACHE_HOME:-~/.cache}/techvify/speckit-extensions)
#
# Requires: bash, git, jq; uv (uvx) unless TSPECIFY is set. macOS bash 3.2 compatible.

set -e

PROJECT_DIR="${CLAUDE_PROJECT_DIR:-$(pwd)}"
PIN="$PROJECT_DIR/.specify/techvify-extensions.json"
EXT_DIR="$PROJECT_DIR/.specify/extensions"
EXT_REGISTRY="$EXT_DIR/.registry"
PRESET_REGISTRY="$PROJECT_DIR/.specify/presets/.registry"
SIDECAR_STATE="$EXT_DIR/.techvify-sidecars.json"
CUSTOM_DIR="$PROJECT_DIR/.specify/custom/presets"
LOCAL_PRESET="project-local"
MCP_FILE="$PROJECT_DIR/.mcp.json"
SKILLS_DIR="$PROJECT_DIR/.claude/skills"
SCRIPT_DIR="$(CDPATH="" cd "$(dirname "$0")" && pwd)"

DEFAULT_REPO="https://gitlab.techvify.dev/tc/solutions/agentic-development-life-cycle-solution/techvify-specify/speckit-extensions.git"
DEFAULT_REF="main"
DEFAULT_ENGINE="git+https://gitlab.techvify.dev/tc/solutions/agentic-development-life-cycle-solution/techvify-specify/techvify-specify.git@v0.5.1"

die()  { echo "ERROR: $*" >&2; exit 1; }
note() { echo "  $*"; }

# Abort with a clear message when an option that takes a value has none (a trailing
# `--ref` would otherwise shift past the end and exit silently under `set -e`).
need_value() {
    if [ $# -lt 2 ]; then
        die "$1 requires a value"
    fi
}

command -v jq >/dev/null 2>&1 || die "jq is required (brew install jq / apt install jq)"

# ------------------------------------------------------------------- configuration

pin_get() {
    local v=""
    [ -f "$PIN" ] && v="$(jq -r "$1 // empty" "$PIN" 2>/dev/null)"
    printf '%s' "${v:-$2}"
}
REPO="$(pin_get '.catalog.repo' "$DEFAULT_REPO")"
REF="$(pin_get '.catalog.ref' "$DEFAULT_REF")"
ENGINE_FROM="$(pin_get '.engine.from' "$DEFAULT_ENGINE")"
CACHE_ROOT="${SPECKIT_EXT_CACHE:-${XDG_CACHE_HOME:-$HOME/.cache}/techvify/speckit-extensions}"

pin_write() {  # pin_write <ref>
    local tmp
    tmp="$(mktemp)"
    if [ -f "$PIN" ]; then
        jq --arg ref "$1" '.catalog.ref = $ref' "$PIN" > "$tmp"
    else
        jq -n --arg repo "$REPO" --arg ref "$1" --arg eng "$ENGINE_FROM" \
            '{catalog: {repo: $repo, ref: $ref}, engine: {from: $eng}}' > "$tmp"
    fi
    mkdir -p "$(dirname "$PIN")"
    mv "$tmp" "$PIN"
    REF="$1"
}

# ------------------------------------------------------------------------- engine

# The engine resolves the project from its working directory, so always run it there.
engine() {
    if [ -n "${TSPECIFY:-}" ]; then
        # Deliberately word-split: TSPECIFY may be "uvx --from <path> tspecify".
        # shellcheck disable=SC2086
        (cd "$PROJECT_DIR" && $TSPECIFY "$@")
    elif command -v uvx >/dev/null 2>&1; then
        (cd "$PROJECT_DIR" && uvx -q --from "$ENGINE_FROM" tspecify "$@")
    elif command -v tspecify >/dev/null 2>&1; then
        (cd "$PROJECT_DIR" && tspecify "$@")
    else
        die "no engine: install uv (bash .specify/scripts/bash/bootstrap.sh does) or set TSPECIFY"
    fi
}

require_project() {
    [ -d "$PROJECT_DIR/.specify" ] || die "$PROJECT_DIR has no .specify/ — run /speckit:init (or tspecify init) first"
}

# ------------------------------------------------------------------ catalog source

sha256_stream() {
    if command -v shasum >/dev/null 2>&1; then shasum -a 256; else sha256sum; fi | cut -d' ' -f1
}

# Must match scripts/_lib.py tree_hash() in speckit-extensions: for every regular file
# (symlinks excluded), in byte order, "<relpath>\n<sha256 of content>\n"; hash of that.
tree_hash() {
    (
        cd "$1" && find . -type f -print | sed 's|^\./||' | LC_ALL=C sort |
            while IFS= read -r f; do
                printf '%s\n%s\n' "$f" "$(sha256_stream < "$f")"
            done
    ) | sha256_stream
}

cache_dir() {
    local slug
    slug="$(printf '%s' "$REPO" | sha256_stream | cut -c1-12)"
    printf '%s/%s/%s' "$CACHE_ROOT" "$slug" "$REF"
}

# A release tag never moves, so its checkout is reused; a branch is refetched when older
# than an hour, or always with `sync`.
sync_catalog() {  # sync_catalog [force]
    local dest tmp
    dest="$(cache_dir)"
    if [ -d "$dest/.git" ]; then
        case "$REF" in
            v[0-9]*.[0-9]*.[0-9]*) [ "${1:-}" = force ] || return 0 ;;
            *) [ "${1:-}" = force ] || [ -n "$(find "$dest/.git/HEAD" -mmin +60 2>/dev/null)" ] || return 0 ;;
        esac
        git -C "$dest" fetch -q --depth 1 origin "$REF" 2>/dev/null \
            || die "could not fetch '$REF' from $REPO (check access / git credentials)"
        git -C "$dest" reset -q --hard FETCH_HEAD
        touch "$dest/.git/HEAD"
        return 0
    fi
    mkdir -p "$(dirname "$dest")"
    tmp="$dest.tmp.$$"
    rm -rf "$tmp"
    if ! git clone -q --depth 1 --branch "$REF" "$REPO" "$tmp" 2>/dev/null; then
        rm -rf "$tmp"
        die "could not clone $REPO at '$REF'. Check that you can open the repo in GitLab and that git has credentials for it (the same ones the plugin marketplace uses)."
    fi
    mv "$tmp" "$dest"
}

# Echo the catalog root: a local checkout (SPECKIT_EXT_SOURCE) or the cached clone.
catalog_root() {
    if [ -n "${SPECKIT_EXT_SOURCE:-}" ]; then
        [ -f "$SPECKIT_EXT_SOURCE/catalog.json" ] || die "SPECKIT_EXT_SOURCE=$SPECKIT_EXT_SOURCE has no catalog.json"
        printf '%s' "$SPECKIT_EXT_SOURCE"
        return 0
    fi
    sync_catalog >&2
    printf '%s' "$(cache_dir)"
}

catalog_label() {
    if [ -n "${SPECKIT_EXT_SOURCE:-}" ]; then printf 'local %s' "$SPECKIT_EXT_SOURCE"; else printf '%s' "$REF"; fi
}

# --------------------------------------------------------------------- registries

# How this project's agent spells a command: "-" (/speckit-plan, Claude skills) or "."
# (/speckit.plan, Copilot and other command-file agents). Recorded by init.
invoke_separator() {
    local sep=""
    [ -f "$PROJECT_DIR/.specify/integration.json" ] && \
        sep="$(jq -r '.integration as $i | .integration_settings[$i].invoke_separator // empty' "$PROJECT_DIR/.specify/integration.json" 2>/dev/null)"
    printf '%s' "${sep:--}"
}

installed_version() {  # installed_version <id> -> version or empty
    [ -f "$EXT_REGISTRY" ] || return 0
    jq -r --arg id "$1" '.extensions[$id].version // empty' "$EXT_REGISTRY"
}

installed_ids() {
    [ -f "$EXT_REGISTRY" ] || return 0
    jq -r '.extensions // {} | keys[]' "$EXT_REGISTRY"
}

manifest_id() {  # manifest_id <dir>: extension.id from extension.yml without a YAML parser
    awk '/^extension:/{f=1; next} f && /^[^ #]/{f=0} f && /^  id:/{sub(/^  id:[[:space:]]*/, ""); gsub(/["'"'"']/, ""); sub(/[[:space:]]*#.*$/, ""); print; exit}' "$1/extension.yml"
}

# Skill names currently owned by an enabled preset (the engine composed them).
preset_owned_skills() {
    [ -f "$PRESET_REGISTRY" ] || return 0
    jq -r '.presets // {} | to_entries[] | select(.value.enabled != false) | .value.registered_skills[]?' "$PRESET_REGISTRY"
}

# ----------------------------------------------------------------------- sidecars
#
# techvify.json may declare mcpServers (merged into .mcp.json) and skills (copied into
# .claude/skills/). What was written is recorded in .techvify-sidecars.json, so `remove`
# deletes only what this script added — never a server the project already defined.

sidecar_state() {
    if [ -f "$SIDECAR_STATE" ]; then cat "$SIDECAR_STATE"; else echo '{}'; fi
}

save_json() {  # save_json <file> <json-on-stdin>
    local tmp
    tmp="$(mktemp)"
    cat > "$tmp"
    jq . "$tmp" > "$tmp.fmt" && mv "$tmp.fmt" "$tmp"
    mkdir -p "$(dirname "$1")"
    mv "$tmp" "$1"
}

apply_sidecar() {  # apply_sidecar <id>
    local id="$1" side="$EXT_DIR/$1/techvify.json" state mcp name def cur rec skill base mcp_changed=false
    [ -f "$side" ] || return 0
    state="$(sidecar_state)"
    if [ -f "$MCP_FILE" ]; then mcp="$(cat "$MCP_FILE")"; else mcp='{}'; fi

    for name in $(jq -r '.mcpServers // {} | keys[]' "$side"); do
        def="$(jq -c --arg n "$name" '.mcpServers[$n]' "$side")"
        cur="$(printf '%s' "$mcp" | jq -c --arg n "$name" '.mcpServers[$n] // empty')"
        rec="$(printf '%s' "$state" | jq -c --arg id "$id" --arg n "$name" '.[$id].mcpServers[$n] // empty')"
        if [ -z "$cur" ]; then
            mcp="$(printf '%s' "$mcp" | jq --arg n "$name" --argjson d "$def" '.mcpServers[$n] = $d')"
            state="$(printf '%s' "$state" | jq --arg id "$id" --arg n "$name" --argjson d "$def" '.[$id].mcpServers[$n] = $d')"
            mcp_changed=true
            note "MCP server '$name' added to .mcp.json (restart Claude Code and approve it)"
        elif [ -n "$rec" ] && [ "$cur" = "$rec" ] && [ "$cur" != "$def" ]; then
            # Ours and untouched since: follow the extension's new definition.
            mcp="$(printf '%s' "$mcp" | jq --arg n "$name" --argjson d "$def" '.mcpServers[$n] = $d')"
            state="$(printf '%s' "$state" | jq --arg id "$id" --arg n "$name" --argjson d "$def" '.[$id].mcpServers[$n] = $d')"
            mcp_changed=true
            note "MCP server '$name' updated in .mcp.json"
        elif [ -z "$rec" ]; then
            note "MCP server '$name' already defined in .mcp.json — kept yours"
        fi
    done
    [ "$mcp_changed" = true ] && printf '%s' "$mcp" | save_json "$MCP_FILE"

    for skill in $(jq -r '.skills // [] | .[]' "$side"); do
        base="$(basename "$skill")"
        if [ -d "$SKILLS_DIR/$base" ] && ! printf '%s' "$state" | jq -e --arg id "$id" --arg b "$base" '(.[$id].skills // []) | index($b)' >/dev/null; then
            note "skill '$base' already exists in .claude/skills — kept yours"
            continue
        fi
        mkdir -p "$SKILLS_DIR/$base"
        cp -R "$EXT_DIR/$id/$skill/." "$SKILLS_DIR/$base/"
        state="$(printf '%s' "$state" | jq --arg id "$id" --arg b "$base" '.[$id].skills = (((.[$id].skills // []) + [$b]) | unique)')"
    done
    printf '%s' "$state" | save_json "$SIDECAR_STATE"
}

remove_sidecar() {  # remove_sidecar <id>
    local id="$1" state mcp name rec cur base
    [ -f "$SIDECAR_STATE" ] || return 0
    state="$(sidecar_state)"
    printf '%s' "$state" | jq -e --arg id "$id" 'has($id)' >/dev/null || return 0
    if [ -f "$MCP_FILE" ]; then
        local mcp_changed=false
        mcp="$(cat "$MCP_FILE")"
        for name in $(printf '%s' "$state" | jq -r --arg id "$id" '.[$id].mcpServers // {} | keys[]'); do
            rec="$(printf '%s' "$state" | jq -c --arg id "$id" --arg n "$name" '.[$id].mcpServers[$n]')"
            cur="$(printf '%s' "$mcp" | jq -c --arg n "$name" '.mcpServers[$n] // empty')"
            if [ "$cur" = "$rec" ]; then
                mcp="$(printf '%s' "$mcp" | jq --arg n "$name" 'del(.mcpServers[$n])')"
                mcp_changed=true
                note "MCP server '$name' removed from .mcp.json"
            elif [ -n "$cur" ]; then
                note "MCP server '$name' was edited after install — left in .mcp.json"
            fi
        done
        [ "$mcp_changed" = true ] && printf '%s' "$mcp" | save_json "$MCP_FILE"
    fi
    for base in $(printf '%s' "$state" | jq -r --arg id "$id" '.[$id].skills // [] | .[]'); do
        rm -rf "${SKILLS_DIR:?}/$base"
        note "skill '$base' removed"
    done
    printf '%s' "$state" | jq --arg id "$id" 'del(.[$id])' | save_json "$SIDECAR_STATE"
}

legacy_notice() {  # legacy_notice <id>: skill copies this extension supersedes
    local side="$EXT_DIR/$1/techvify.json" old found=""
    [ -f "$side" ] || return 0
    for old in $(jq -r '.replaces.skills // [] | .[]' "$side"); do
        [ -d "$SKILLS_DIR/$old" ] && found="$found $old"
    done
    [ -n "$found" ] || return 0
    echo ""
    echo "Superseded copies from before this was an extension:$found"
    echo "  (in .claude/skills/). Remove them with: speckit-ext.sh prune $1"
}

# ------------------------------------------------------------------------ reinstall
#
# `extension remove --keep-config` keeps <id>-config.yml, but the engine's install then
# deletes the whole .specify/extensions/<id>/ before copying — taking the kept config
# with it. Every reinstall (update, add --force, dev) goes through here instead.

reinstall_engine() {  # reinstall_engine <id> <engine add args...>
    local id="$1" keep f
    shift
    keep="$(mktemp -d)"
    for f in "$id-config.yml" "$id-config.local.yml"; do
        [ -f "$EXT_DIR/$id/$f" ] && cp "$EXT_DIR/$id/$f" "$keep/$f"
    done
    if [ -n "$(installed_version "$id")" ]; then
        engine extension remove "$id" --keep-config --force >/dev/null || { rm -rf "$keep"; die "the engine could not remove '$id' to reinstall it"; }
    fi
    if ! engine extension add "$@"; then
        rm -rf "$keep"
        die "the engine refused to install '$id' (see above)"
    fi
    for f in "$id-config.yml" "$id-config.local.yml"; do
        [ -f "$keep/$f" ] && cp "$keep/$f" "$EXT_DIR/$id/$f"
    done
    rm -rf "$keep"
}

# --------------------------------------------------------------------- post-install

post_install() {  # post_install <id>
    local id="$1" d="$EXT_DIR/$1" cmds
    if [ -f "$d/config-template.yml" ] && [ ! -f "$d/$id-config.yml" ]; then
        cp "$d/config-template.yml" "$d/$id-config.yml"
        note "config: .specify/extensions/$id/$id-config.yml (from its template — review it; commit it)"
    fi
    apply_sidecar "$id"
    cmds="$(jq -r --arg id "$id" '.extensions[$id].registered_commands // {} | [.[][]] | unique | .[]' "$EXT_REGISTRY" 2>/dev/null \
        | sed "s/^/\//; s/\./$(invoke_separator)/g" | tr '\n' ' ')"
    [ -n "$cmds" ] && note "commands: $cmds"
    [ -f "$d/README.md" ] && note "docs: .specify/extensions/$id/README.md"
    legacy_notice "$id"
    return 0
}

# ------------------------------------------------------------------- subcommands

cmd_search() {
    local root q="${1:-}"
    root="$(catalog_root)"
    echo "Catalog: $(catalog_label)"
    jq -r --arg q "$q" '
      def hit: ($q == "") or ((.id + " " + (.name // "") + " " + (.description // "") + " " + ((.tags // []) | join(" "))) | ascii_downcase | contains($q | ascii_downcase));
      (.extensions // {} | to_entries[] | .value | select(hit) | "  ext     \(.id)  v\(.version)  \(.description)"),
      (.presets // {} | to_entries[] | .value | select(hit) | "  preset  \(.id)  v\(.version)  \(.description)")
    ' "$root/catalog.json"
}

cmd_info() {
    local root id="$1"
    [ -n "$id" ] || die "usage: speckit-ext.sh info <id>"
    root="$(catalog_root)"
    jq -e --arg id "$id" '.extensions[$id] // .presets[$id]' "$root/catalog.json" \
        || die "'$id' is not in the catalog ($(catalog_label))"
}

cmd_add() {
    local id="" priority=10 force=false root entry src expected actual have
    while [ $# -gt 0 ]; do
        case "$1" in
            --priority) need_value "$@"; shift; priority="$1" ;;
            --force)    force=true ;;
            -*)         die "unknown option: $1" ;;
            *)          id="$1" ;;
        esac
        shift
    done
    [ -n "$id" ] || die "usage: speckit-ext.sh add <id> [--priority N] [--force]"
    require_project
    root="$(catalog_root)"
    entry="$(jq -c --arg id "$id" '.extensions[$id] // empty' "$root/catalog.json")"
    [ -n "$entry" ] || die "'$id' is not in the catalog ($(catalog_label)). Try: speckit-ext.sh search"
    src="$root/$(printf '%s' "$entry" | jq -r .path)"
    expected="$(printf '%s' "$entry" | jq -r .sha256)"
    actual="$(tree_hash "$src")"
    [ "$actual" = "$expected" ] || die "integrity check failed for '$id': the checkout does not match catalog.json (expected $expected, got $actual). Run: speckit-ext.sh sync"

    have="$(installed_version "$id")"
    if [ -n "$have" ] && [ "$force" != true ]; then
        die "'$id' v$have is already installed. Use: speckit-ext.sh update $id (or add --force)"
    fi
    echo "Installing $id v$(printf '%s' "$entry" | jq -r .version) from $(catalog_label)"
    if [ ! -f "$PIN" ] && [ -z "${SPECKIT_EXT_SOURCE:-}" ]; then
        note "no .specify/techvify-extensions.json: following the catalog's '$REF' branch."
        note "Pin a release so the team shares one version: speckit-ext.sh update --ref latest"
    fi
    reinstall_engine "$id" --dev "$src" --priority "$priority"
    post_install "$id"
}

cmd_remove() {
    local id="" keep="--keep-config"
    while [ $# -gt 0 ]; do
        case "$1" in
            --purge-config) keep="" ;;
            -*) die "unknown option: $1" ;;
            *)  id="$1" ;;
        esac
        shift
    done
    [ -n "$id" ] || die "usage: speckit-ext.sh remove <id> [--purge-config]"
    require_project
    [ -n "$(installed_version "$id")" ] || die "'$id' is not installed"
    # shellcheck disable=SC2086
    engine extension remove "$id" $keep --force || die "the engine could not remove '$id'"
    remove_sidecar "$id"
    [ -n "$keep" ] && [ -f "$EXT_DIR/$id/$id-config.yml" ] && note "kept .specify/extensions/$id/$id-config.yml (--purge-config deletes it)"
    return 0
}

cmd_list() {
    local root id have avail
    require_project
    root="$(catalog_root 2>/dev/null)" || root=""
    echo "Extensions (catalog: $(catalog_label)):"
    if [ -z "$(installed_ids)" ]; then
        note "(none installed)"
    fi
    for id in $(installed_ids); do
        have="$(installed_version "$id")"
        avail=""
        [ -n "$root" ] && avail="$(jq -r --arg id "$id" '.extensions[$id].version // empty' "$root/catalog.json")"
        if [ -z "$avail" ]; then
            note "$id  v$have  (not in catalog — installed from a local path)"
        elif [ "$avail" = "$have" ]; then
            note "$id  v$have  up to date"
        else
            note "$id  v$have  -> v$avail available (speckit-ext.sh update $id)"
        fi
    done
    if [ -f "$PRESET_REGISTRY" ] && [ "$(jq '.presets // {} | length' "$PRESET_REGISTRY")" != 0 ]; then
        echo "Presets:"
        jq -r '.presets | to_entries[] | "  \(.key)  v\(.value.version)  priority \(.value.priority)  owns: \((.value.registered_skills // []) | join(", "))"' "$PRESET_REGISTRY"
    fi
}

cmd_sync() {
    while [ $# -gt 0 ]; do
        case "$1" in
            --ref) need_value "$@"; shift; REF="$1" ;;
            *) die "unknown option: $1" ;;
        esac
        shift
    done
    [ -z "${SPECKIT_EXT_SOURCE:-}" ] || { echo "Using local catalog $SPECKIT_EXT_SOURCE — nothing to sync."; return 0; }
    sync_catalog force
    echo "Catalog $REF synced: $(cache_dir)"
}

latest_tag() {
    git ls-remote --tags --refs "$REPO" 'v*' 2>/dev/null | sed 's|.*refs/tags/||' | sort -V | tail -n 1
}

cmd_update() {
    local id="" ref="" root targets t have avail updated=0
    while [ $# -gt 0 ]; do
        case "$1" in
            --ref) need_value "$@"; shift; ref="$1" ;;
            -*)    die "unknown option: $1" ;;
            *)     id="$1" ;;
        esac
        shift
    done
    require_project
    if [ -n "$ref" ]; then
        [ "$ref" = latest ] && { ref="$(latest_tag)"; [ -n "$ref" ] || die "no v* tags found on $REPO"; }
        pin_write "$ref"
        echo "Pinned catalog to $ref in .specify/techvify-extensions.json (commit it)"
    fi
    [ -n "${SPECKIT_EXT_SOURCE:-}" ] || sync_catalog force
    root="$(catalog_root)"
    targets="${id:-$(installed_ids)}"
    for t in $targets; do
        have="$(installed_version "$t")"
        [ -n "$have" ] || { note "$t is not installed — use: speckit-ext.sh add $t"; continue; }
        avail="$(jq -r --arg id "$t" '.extensions[$id].version // empty' "$root/catalog.json")"
        if [ -z "$avail" ]; then
            note "$t: not in catalog $(catalog_label) — left as is"
        elif [ "$avail" = "$have" ]; then
            note "$t: v$have is current"
        else
            echo "Updating $t v$have -> v$avail"
            cmd_add "$t" --force --priority "$(jq -r --arg id "$t" '.extensions[$id].priority // 10' "$EXT_REGISTRY")"
            updated=$((updated + 1))
        fi
    done
    echo "$updated updated."
}

cmd_dev() {
    local path="$1" id root
    [ -n "$path" ] && [ -f "$path/extension.yml" ] || die "usage: speckit-ext.sh dev <dir with extension.yml>"
    require_project
    path="$(CDPATH="" cd "$path" && pwd)"
    id="$(manifest_id "$path")"
    [ -n "$id" ] || die "could not read extension.id from $path/extension.yml"
    # Inside a speckit-extensions checkout, run the same validator CI runs (advisory here).
    root="$(dirname "$(dirname "$path")")"
    if [ -f "$root/scripts/validate.py" ] && command -v uv >/dev/null 2>&1; then
        echo "Validating $id (same checks as CI):"
        (cd "$root" && uv run -q --with pyyaml --with packaging python scripts/validate.py --root "$path") \
            || echo "  ^ fix these before opening a merge request (installing anyway for local testing)"
    fi
    reinstall_engine "$id" --dev "$path"
    post_install "$id"
}

cmd_new() {
    local id="" into="" name="" dest author repo_url env_id
    while [ $# -gt 0 ]; do
        case "$1" in
            --into) need_value "$@"; shift; into="$1" ;;
            --name) need_value "$@"; shift; name="$1" ;;
            -*)     die "unknown option: $1" ;;
            *)      id="$1" ;;
        esac
        shift
    done
    [ -n "$id" ] || die "usage: speckit-ext.sh new <id> --into <speckit-extensions checkout> [--name \"Name\"]"
    into="${into:-${SPECKIT_EXT_SOURCE:-}}"
    [ -n "$into" ] || die "--into <path to your speckit-extensions clone> is required (git clone ${REPO%.git})"
    [ -f "$into/templates/extension/extension.yml" ] || die "$into is not a speckit-extensions checkout (no templates/extension/)"
    case "$id" in
        *[!a-z0-9-]*|-*|*-|*--*|"") die "id '$id': lowercase letters, digits and single hyphens only" ;;
    esac
    dest="$into/extensions/$id"
    [ ! -e "$dest" ] || die "$dest already exists"

    [ -n "$name" ] || name="$(printf '%s' "$id" | tr '-' ' ' | awk '{for (i=1;i<=NF;i++) $i=toupper(substr($i,1,1)) substr($i,2)} 1')"
    author="$(git config user.name 2>/dev/null || true)"
    repo_url="$(git -C "$into" remote get-url origin 2>/dev/null || printf '%s' "$REPO")"
    repo_url="${repo_url%.git}"
    env_id="$(printf '%s' "$id" | tr 'a-z-' 'A-Z_')"

    cp -R "$into/templates/extension" "$dest"
    find "$dest" -type f | while IFS= read -r f; do
        X_ID="$id" X_NAME="$name" X_AUTHOR="${author:-Techvify}" X_REPO="$repo_url" X_ENV="$env_id" X_DATE="$(date +%Y-%m-%d)" \
            perl -pi -e 's/__EXT_ID__/$ENV{X_ID}/g; s/__EXT_NAME__/$ENV{X_NAME}/g; s/__AUTHOR__/$ENV{X_AUTHOR}/g; s/__REPO_URL__/$ENV{X_REPO}/g; s/__EXT_ENV__/$ENV{X_ENV}/g; s/__DATE__/$ENV{X_DATE}/g' "$f"
    done
    echo "Created $dest"
    if [ -d "$PROJECT_DIR/.specify" ]; then
        echo ""
        cmd_dev "$dest"
    fi
    cat <<EOF

Next:
  1. Edit $dest/commands/hello.md (rename it) and extension.yml.
  2. Re-install into this project while you iterate:  speckit-ext.sh dev $dest
  3. In $into:
       uv run --with pyyaml --with packaging python scripts/validate.py --only $id
       uv run --with pyyaml --with packaging python scripts/build_catalog.py
  4. Commit on a branch and open a merge request — CI re-runs the checks and a smoke install.
EOF
}

# ------------------------------------------------------------------ customisation
#
# A customisation is one file per core command in .specify/custom/presets/project-local/
# commands/speckit.<cmd>.md, whose frontmatter `strategy:` says how it combines with the
# core command (append by default). preset.yml is generated from those files, and the
# engine composes and registers the result. The source lives outside .specify/presets/,
# because installing a preset replaces its directory there.

core_command_name() {  # plan | speckit.plan | /speckit-plan -> plan
    printf '%s' "$1" | sed -e 's|^/||' -e 's/^speckit[.-]//'
}

frontmatter_value() {  # frontmatter_value <file> <key>
    awk -v k="$2" 'NR==1 && /^---[[:space:]]*$/{f=1; next} f && /^---[[:space:]]*$/{exit} f && index($0, k":")==1 {sub("^" k ":[[:space:]]*", ""); gsub(/^"|"$/, ""); print; exit}' "$1"
}

write_local_preset_manifest() {
    local dir="$CUSTOM_DIR/$LOCAL_PRESET" f cmd strategy desc
    {
        echo "# Generated by speckit-ext.sh from commands/*.md — edit those files, not this one."
        echo 'schema_version: "1.0"'
        echo "preset:"
        echo "  id: \"$LOCAL_PRESET\""
        echo "  name: \"Project customisations\""
        echo "  version: \"1.0.0\""
        echo "  description: \"This project's additions to core SpecKit commands\""
        echo "  author: \"project\""
        echo "requires:"
        echo "  speckit_version: \">=0.5.1\""
        echo "provides:"
        echo "  templates:"
        for f in "$dir"/commands/speckit.*.md; do
            [ -f "$f" ] || continue
            cmd="$(basename "$f" .md)"
            strategy="$(frontmatter_value "$f" strategy)"
            desc="$(frontmatter_value "$f" description | sed 's/"/\\"/g')"
            echo "    - type: \"command\""
            echo "      name: \"$cmd\""
            echo "      file: \"commands/$cmd.md\""
            echo "      description: \"${desc:-$cmd}\""
            echo "      strategy: \"${strategy:-append}\""
        done
    } > "$dir/preset.yml"
}

cmd_customize() {
    local cmd="" strategy="append" core dir frag desc
    while [ $# -gt 0 ]; do
        case "$1" in
            --strategy) need_value "$@"; shift; strategy="$1" ;;
            -*)         die "unknown option: $1" ;;
            *)          cmd="$(core_command_name "$1")" ;;
        esac
        shift
    done
    [ -n "$cmd" ] || die "usage: speckit-ext.sh customize <command> [--strategy append|prepend|wrap|replace]"
    case "$strategy" in append|prepend|wrap|replace) ;; *) die "strategy must be append, prepend, wrap or replace" ;; esac
    require_project
    core="$PROJECT_DIR/.specify/templates/commands/$cmd.md"
    [ -f "$core" ] || die "'$cmd' is not a core command (.specify/templates/commands/$cmd.md not found)"
    dir="$CUSTOM_DIR/$LOCAL_PRESET"
    frag="$dir/commands/speckit.$cmd.md"
    mkdir -p "$dir/commands"
    if [ -f "$frag" ]; then
        echo "Customisation for /speckit-$cmd already exists: ${frag#"$PROJECT_DIR"/}"
    else
        desc="$(frontmatter_value "$core" description | sed 's/"/\\"/g')"
        {
            echo "---"
            echo "description: \"$desc\""
            echo "strategy: $strategy"
            echo "---"
            echo ""
            case "$strategy" in
                append)  echo "## Project additions" ;;
                prepend) echo "## Project rules (read before the steps below)" ;;
                wrap)    printf '%s\n\n%s\n\n%s\n' "## Before" "{CORE_TEMPLATE}" "## After" ;;
                replace) awk 'BEGIN{c=0} /^---[[:space:]]*$/{c++; if(c<=2) next} c>=2{print}' "$core" ;;
            esac
        } > "$frag"
        [ -f "$dir/README.md" ] || cat > "$dir/README.md" <<'EOF'
# Project customisations

Each `commands/speckit.<command>.md` here changes one core SpecKit command for this
project only. The `strategy:` in its frontmatter says how it combines with the core
command: `append` (added after it), `prepend` (before it), `wrap` (around it, at
`{CORE_TEMPLATE}`) or `replace` (instead of it — you then stop receiving upstream fixes
for that command).

After editing, run `bash .specify/scripts/bash/speckit-ext.sh recompose`.
`preset.yml` is generated; don't edit it.
EOF
        echo "Created ${frag#"$PROJECT_DIR"/} (strategy: $strategy)"
        [ "$strategy" = replace ] && echo "  note: 'replace' copies the whole core command — this project will no longer receive upstream fixes to /speckit-$cmd."
    fi
    cmd_recompose
    echo "Edit ${frag#"$PROJECT_DIR"/}, then run: speckit-ext.sh recompose"
}

cmd_uncustomize() {
    local cmd frag
    cmd="$(core_command_name "${1:-}")"
    [ -n "$cmd" ] || die "usage: speckit-ext.sh uncustomize <command>"
    require_project
    frag="$CUSTOM_DIR/$LOCAL_PRESET/commands/speckit.$cmd.md"
    [ -f "$frag" ] || die "/speckit-$cmd has no customisation"
    rm -f "$frag"
    echo "Removed the customisation of /speckit-$cmd"
    cmd_recompose
}

# Reinstall every local preset so the engine recomposes it against the current core
# commands. The fork has no in-place reconcile, and remove + add is safe here because
# the source is in the repo. Commands a preset no longer owns go back to the framework
# rendering (materialize-commands.sh), so they keep receiving updates.
cmd_recompose() {
    local before after released dir id prio n
    require_project
    before="$(preset_owned_skills | sort -u)"
    for dir in "$CUSTOM_DIR"/*/; do
        [ -d "$dir" ] || continue
        id="$(basename "$dir")"
        [ "$id" = "$LOCAL_PRESET" ] && write_local_preset_manifest
        n=0
        for f in "$dir"commands/*.md; do [ -f "$f" ] && n=$((n + 1)); done
        prio=10
        if [ -f "$PRESET_REGISTRY" ] && jq -e --arg id "$id" '.presets[$id]' "$PRESET_REGISTRY" >/dev/null 2>&1; then
            prio="$(jq -r --arg id "$id" '.presets[$id].priority // 10' "$PRESET_REGISTRY")"
            engine preset remove "$id" >/dev/null || die "could not remove preset '$id' to recompose it"
        fi
        if [ "$n" -gt 0 ]; then
            engine preset add --dev "${dir%/}" --priority "$prio" >/dev/null || die "the engine refused preset '$id' — check ${dir#"$PROJECT_DIR"/}"
            echo "Recomposed $id: $(preset_owned_skills | sort -u | sed 's/^/\//' | tr '\n' ' ')"
        else
            rm -f "$dir/preset.yml"
            echo "$id has no customisations left — removed"
        fi
    done
    after="$(preset_owned_skills | sort -u)"
    released="$(comm -23 <(printf '%s\n' "$before" | sed '/^$/d') <(printf '%s\n' "$after" | sed '/^$/d') | sed 's/^speckit-//' | tr '\n' ',' | sed 's/,$//')"
    if [ -n "$released" ] && [ -f "$SCRIPT_DIR/materialize-commands.sh" ]; then
        CLAUDE_PROJECT_DIR="$PROJECT_DIR" bash "$SCRIPT_DIR/materialize-commands.sh" --only "$released" --force >/dev/null
        echo "Restored framework rendering for: $released"
    fi
    return 0
}

cmd_sidecars() {
    local id
    require_project
    for id in $(installed_ids); do
        [ "$(jq -r --arg id "$id" '.extensions[$id].enabled' "$EXT_REGISTRY")" = false ] && continue
        apply_sidecar "$id"
    done
    return 0
}

cmd_prune() {
    local id="$1" side old n=0
    [ -n "$id" ] || die "usage: speckit-ext.sh prune <id>"
    side="$EXT_DIR/$id/techvify.json"
    [ -f "$side" ] || die "'$id' is not installed or declares nothing to replace"
    for old in $(jq -r '.replaces.skills // [] | .[]' "$side"); do
        case "$old" in */*|.*|"") continue ;; esac
        if [ -d "$SKILLS_DIR/$old" ]; then
            rm -rf "${SKILLS_DIR:?}/$old"
            note "removed .claude/skills/$old"
            n=$((n + 1))
        fi
    done
    echo "$n superseded skill cop$( [ "$n" = 1 ] && echo y || echo ies ) removed."
}

usage() {
    sed -n '2,19p' "$0" | sed 's/^# \{0,1\}//'
    exit "${1:-0}"
}

sub="${1:-}"
[ $# -gt 0 ] && shift
case "$sub" in
    search)      cmd_search "$@" ;;
    info)        cmd_info "${1:-}" ;;
    add)         cmd_add "$@" ;;
    remove)      cmd_remove "$@" ;;
    list)        cmd_list ;;
    update)      cmd_update "$@" ;;
    sync)        cmd_sync "$@" ;;
    dev)         cmd_dev "${1:-}" ;;
    new)         cmd_new "$@" ;;
    customize|customise) cmd_customize "$@" ;;
    uncustomize|uncustomise) cmd_uncustomize "$@" ;;
    recompose)   cmd_recompose ;;
    sidecars)    cmd_sidecars ;;
    prune)       cmd_prune "${1:-}" ;;
    hash)        [ -d "${1:-}" ] || die "usage: speckit-ext.sh hash <dir>"; tree_hash "$1" ;;
    ""|-h|--help|help) usage 0 ;;
    *)           echo "Unknown command: $sub" >&2; usage 1 ;;
esac
