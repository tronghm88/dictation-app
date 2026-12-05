#!/usr/bin/env bash
# Materialise the SpecKit *runtime* into the project so the team can configure it.
#
# Source (plugin, read-only)      -> Target (project, yours to edit)
#   <plugin>/hooks/*.sh           -> .claude/hooks/speckit/*.sh
#   <plugin>/hooks/hooks.json     -> .claude/settings.json   (.hooks entries, merged)
#   <plugin>/.mcp.json            -> .mcp.json               (mcpServers, merged)
#   .specify/templates/skills/<n>/ -> .claude/skills/<n>/          (skills with no
#                                    command template — personas, markitdown, speckit-ext)
#
# Why: hooks and MCP servers shipped by the plugin are shared by every project and
# cannot be tuned per repo. A project that owns copies can widen the protected-file
# list, drop a gate it does not want, point figma at another port — and commit that
# for the whole team.
#
# Once a project copy of a hook exists, the plugin's own copy stands down (see the
# defer guard at the top of every hooks/*.sh), so nothing fires twice.
#
# Hook scripts and skills are refresh-tracked (managed-files.sh): a re-run refreshes a
# copy nobody edited and keeps one the project changed. The settings.json and .mcp.json
# merges are idempotent: a re-run replaces only speckit-owned entries and leaves
# everything else in those files untouched. Installed extensions' MCP servers and skills
# (their techvify.json) are re-applied last, by speckit-ext.sh.

set -e

FORCE=false
CHECK_ONLY=false
LOCAL_SETTINGS=false
PROJECT_DIR="${CLAUDE_PROJECT_DIR:-$(pwd)}"
PLUGIN_ROOT="${CLAUDE_PLUGIN_ROOT:-}"

# Abort with a clear message when an option that takes a value has none.
need_value() {
    if [ $# -lt 2 ]; then
        echo "Error: $1 requires a value" >&2
        exit 1
    fi
}

while [ $# -gt 0 ]; do
    case "$1" in
        --force)       FORCE=true ;;
        --check)       CHECK_ONLY=true ;;
        --local)       LOCAL_SETTINGS=true ;;
        # See need_value above: a trailing `--project` / `--plugin-root` used to
        # exit 1 silently via the loop's final `shift` under `set -e`.
        --project)     need_value "$@"; shift; PROJECT_DIR="$1" ;;
        --plugin-root) need_value "$@"; shift; PLUGIN_ROOT="$1" ;;
        --help|-h)
            echo "Usage: materialize-runtime.sh [--force] [--check] [--local] [--project <dir>] [--plugin-root <dir>]"
            echo ""
            echo "  --force        Overwrite project hook scripts / skills that already exist,"
            echo "                 and let plugin MCP server definitions win over the project's"
            echo "  --check        Report what would change; write nothing"
            echo "  --local        Write hooks to .claude/settings.local.json (not shared with the team)"
            echo "  --project      Project root (defaults to \$CLAUDE_PROJECT_DIR or cwd)"
            echo "  --plugin-root  Plugin root (defaults to \$CLAUDE_PLUGIN_ROOT)"
            exit 0
            ;;
        *) echo "Unknown option: $1" >&2; exit 1 ;;
    esac
    shift
done

if [ -z "$PLUGIN_ROOT" ] || [ ! -d "$PLUGIN_ROOT/hooks" ]; then
    echo "ERROR: plugin root not found. Pass --plugin-root <dir> or run this from a" >&2
    echo "       session where \$CLAUDE_PLUGIN_ROOT is set (i.e. via /speckit:init)." >&2
    exit 1
fi
if ! command -v jq >/dev/null 2>&1; then
    echo "ERROR: jq is required to merge settings.json / .mcp.json without clobbering" >&2
    echo "       your own entries. Install it (brew install jq) and re-run." >&2
    exit 1
fi

if [ "$LOCAL_SETTINGS" = true ]; then
    SETTINGS="$PROJECT_DIR/.claude/settings.local.json"
else
    SETTINGS="$PROJECT_DIR/.claude/settings.json"
fi
HOOK_DEST="$PROJECT_DIR/.claude/hooks/speckit"
PROJ_MCP="$PROJECT_DIR/.mcp.json"
STAMP="$(date +%Y%m%d-%H%M%S)"

. "$(dirname "$0")/managed-files.sh"
mf_load "$PROJECT_DIR"
KEPT=""

# managed_copy <src> <dest abs> <rel>: create/refresh per managed-files.sh; the action is
# left in MC_STATUS. Not echoed: a $(...) caller would run this in a subshell and lose the
# manifest update and the KEPT list.
MC_STATUS=""
managed_copy() {
    local src="$1" out="$2" rel="$3" st
    st="$(mf_status "$out" "$rel" "$src")"
    if [ "$FORCE" = true ] && [ "$st" != current ]; then st=force; fi
    case "$st" in
        missing|stale|force)
            if [ "$CHECK_ONLY" != true ]; then
                mkdir -p "$(dirname "$out")"; cp "$src" "$out"; mf_record "$rel" "$out"
            fi ;;
        current) [ "$CHECK_ONLY" = true ] || mf_record "$rel" "$out" ;;
        *) KEPT="$KEPT $rel" ;;
    esac
    MC_STATUS="$st"
}

# Nothing to back up on a first run — must still return 0, or `set -e` ends the run.
backup() {
    [ -f "$1" ] || return 0
    cp "$1" "$1.bak-speckit-$STAMP"
    echo "  backup: $(basename "$1").bak-speckit-$STAMP"
}

# ---------------------------------------------------------------- 1) hook scripts
echo "1) hook scripts -> .claude/hooks/speckit/"
h_created=0; h_kept=0; h_updated=0; h_current=0
[ "$CHECK_ONLY" = true ] || mkdir -p "$HOOK_DEST"
for src in "$PLUGIN_ROOT"/hooks/*.sh; do
    [ -f "$src" ] || continue
    name="$(basename "$src")"
    managed_copy "$src" "$HOOK_DEST/$name" ".claude/hooks/speckit/$name"
    case "$MC_STATUS" in
        missing) h_created=$((h_created + 1)) ;;
        stale|force) h_updated=$((h_updated + 1)) ;;
        current) h_current=$((h_current + 1)) ;;
        *) h_kept=$((h_kept + 1)) ;;
    esac
    [ "$CHECK_ONLY" = true ] || chmod +x "$HOOK_DEST/$name" 2>/dev/null || true
done
if [ "$CHECK_ONLY" = true ]; then
    echo "   would create $h_created, refresh $h_updated; $h_current current, $h_kept kept (edited here)"
else
    echo "   $h_created created, $h_updated refreshed, $h_current current, $h_kept kept (edited here)"
fi

# ------------------------------------------------------- 2) hook wiring: settings
echo "2) hook wiring -> $(basename "$SETTINGS")"
tmp_plug="$(mktemp)"; tmp_cur="$(mktemp)"; tmp_out="$(mktemp)"
trap 'rm -f "$tmp_plug" "$tmp_cur" "$tmp_out"' EXIT

# Retarget every command from the plugin dir to the project's own copy. Hooks under
# hooks/plugin-only/ (e.g. version-check.sh, which compares the plugin's version with the
# project's) must run from the plugin, so their wiring stays out of the project settings.
jq 'walk(
      if type == "object" and (.hooks? | type == "array")
      then .hooks |= map(select(((.command // "") | test("/hooks/plugin-only/")) | not))
      else . end)
    | walk(
      if type == "object" and (.command? | type == "string")
      then .command |= ( sub("\\$\\{CLAUDE_PLUGIN_ROOT\\}"; "${CLAUDE_PROJECT_DIR}")
                         | sub("/hooks/"; "/.claude/hooks/speckit/") )
      else . end)' "$PLUGIN_ROOT/hooks/hooks.json" > "$tmp_plug"

if [ -f "$SETTINGS" ]; then cp "$SETTINGS" "$tmp_cur"; else echo '{}' > "$tmp_cur"; fi

# Drop the speckit-owned hook entries we wrote last time (matched by their target
# path, so a hand-added hook in the same matcher group survives), then append ours.
jq --slurpfile plug "$tmp_plug" '
  ($plug[0].hooks // {}) as $ph
  | .hooks = ( reduce ($ph | to_entries[]) as $e ( (.hooks // {}) ;
        .[$e.key] = (
            ( (.[$e.key] // [])
              | map(.hooks |= map(select( ((.command // "") | test("\\.claude/hooks/speckit/")) | not )))
              | map(select((.hooks // []) | length > 0)) )
            + $e.value ) ) )
' "$tmp_cur" > "$tmp_out"

n_groups="$(jq '[.hooks // {} | .[][] | .hooks[] | select((.command // "") | test("\\.claude/hooks/speckit/"))] | length' "$tmp_out")"
if [ "$CHECK_ONLY" = true ]; then
    echo "   would wire $n_groups speckit hook command(s)"
elif cmp -s "$tmp_cur" "$tmp_out"; then
    echo "   already wired ($n_groups speckit hook command(s)) — unchanged"
else
    mkdir -p "$(dirname "$SETTINGS")"
    backup "$SETTINGS"
    mv "$tmp_out" "$SETTINGS"
    echo "   wired $n_groups speckit hook command(s); your other settings kept"
fi

# ------------------------------------------------------------------ 3) MCP servers
echo "3) MCP servers -> .mcp.json"
tmp_mcp_cur="$(mktemp)"; tmp_mcp_out="$(mktemp)"
trap 'rm -f "$tmp_plug" "$tmp_cur" "$tmp_out" "$tmp_mcp_cur" "$tmp_mcp_out"' EXIT
if [ -f "$PROJ_MCP" ]; then cp "$PROJ_MCP" "$tmp_mcp_cur"; else echo '{}' > "$tmp_mcp_cur"; fi

# Project definitions win on conflict (that is the point of owning them); --force
# resets them to the plugin's.
#
# Exception: a project entry byte-for-byte equal to a definition an earlier plugin
# version shipped was never edited, so it takes the plugin's current one — the same
# rule managed-files.sh applies to commands and hooks. That is how a fix to a server
# definition reaches existing projects. Retired defaults:
#   codebase-memory-mcp, unpinned `npx -y codebase-memory-mcp` (<= 0.7.2): 0.12.0's npm
#   postinstall rejects its own binary (above its 256 MiB extraction limit), so the
#   server never starts. Pinned to 0.11.0 until a fixed release ships.
RETIRED_MCP='{"codebase-memory-mcp":[{"type":"stdio","command":"npx","args":["-y","codebase-memory-mcp"]}]}'
jq -s --argjson force "$FORCE" --argjson retired "$RETIRED_MCP" '
  .[0] as $proj | .[1] as $plug
  | (($proj.mcpServers // {})
     | with_entries(select(.key as $k | .value as $v
         | (($retired[$k] // []) | any(. == $v)) and ($plug.mcpServers[$k] != null) | not))) as $owned
  | $proj
  | .mcpServers = ( if $force
                    then ($owned + ($plug.mcpServers // {}))
                    else (($plug.mcpServers // {}) + $owned) end )
' "$tmp_mcp_cur" "$PLUGIN_ROOT/.mcp.json" > "$tmp_mcp_out"
refreshed_mcp="$(jq -r -s --argjson retired "$RETIRED_MCP" '
  [(.[0].mcpServers // {}) | to_entries[]
   | select(.key as $k | .value as $v | ($retired[$k] // []) | any(. == $v)) | .key] | join(", ")
' "$tmp_mcp_cur" "$PLUGIN_ROOT/.mcp.json")"

added="$(jq -r -s '
  (.[0].mcpServers // {} | keys) as $before | (.[1].mcpServers // {} | keys) as $after
  | ($after - $before) | join(", ")' "$tmp_mcp_cur" "$tmp_mcp_out")"
if [ "$CHECK_ONLY" = true ]; then
    echo "   would add: ${added:-none (all present)}"
    if [ -n "$refreshed_mcp" ]; then echo "   would refresh (unedited, framework changed): $refreshed_mcp"; fi
elif cmp -s "$tmp_mcp_cur" "$tmp_mcp_out"; then
    echo "   all servers already present — unchanged"
else
    backup "$PROJ_MCP"
    mv "$tmp_mcp_out" "$PROJ_MCP"
    echo "   added: ${added:-none}; your existing server definitions kept"
    if [ -n "$refreshed_mcp" ]; then echo "   refreshed (unedited, framework changed): $refreshed_mcp"; fi
fi

# -------------------------------------------------- 4) skills with no command template
# materialize-commands.sh already owns everything in templates/commands/. These are the
# skills with no template — personas, markitdown-routing, speckit-ext — copied verbatim
# under their own bare name, matching what `specify init --integration claude` writes so
# the two layouts stay interchangeable.
echo "4) skills without a command template -> .claude/skills/"
s_created=0; s_kept=0; s_updated=0; s_current=0
# Source is the FRAMEWORK, not the plugin's own skills/ directory.
#
# These used to live in <plugin>/skills/ and be copied from there, which meant
# the plugin also OFFERED them as /speckit:<name> while the project had its own
# copy — the same command twice in the picker, for no benefit, since a
# project-local copy is the whole point of materialising. The plugin now ships
# exactly one invocable skill (/speckit:init, which bootstraps a project and
# therefore cannot be project-local), and everything else arrives through
# .specify/, which step 1 of /speckit:init copies and refreshes.
#
# The `[ "$name" = init ]` and "skip if a command template exists" guards are
# gone with the old source: this directory holds only skills that have no
# command template, by construction.
SKILL_SRC="$PROJECT_DIR/.specify/templates/skills"
for dir in "$SKILL_SRC"/*/; do
    [ -d "$dir" ] || continue
    name="$(basename "$dir")"
    # Per file, so an edited SKILL.md is kept while a changed reference beside it refreshes.
    s_state=current
    while IFS= read -r f; do
        rel=".claude/skills/$name/$f"
        managed_copy "$dir$f" "$PROJECT_DIR/$rel" "$rel"
        case "$MC_STATUS" in
            missing) [ "$s_state" = current ] && s_state=created ;;
            stale|force) s_state=updated ;;
            current) ;;
            *) s_state=kept ;;
        esac
    done < <(cd "$dir" && find . -type f | sed 's|^\./||' | LC_ALL=C sort)
    case "$s_state" in
        created) s_created=$((s_created + 1)) ;;
        updated) s_updated=$((s_updated + 1)) ;;
        kept)    s_kept=$((s_kept + 1)) ;;
        *)       s_current=$((s_current + 1)) ;;
    esac
done
if [ "$CHECK_ONLY" = true ]; then
    echo "   would create $s_created, refresh $s_updated; $s_current current, $s_kept kept (edited here)"
else
    echo "   $s_created created, $s_updated refreshed, $s_current current, $s_kept kept (edited here)"
fi
[ "$CHECK_ONLY" = true ] || mf_save
if [ -n "$KEPT" ]; then
    echo "   kept because they were edited here (or predate refresh tracking):"
    for k in $KEPT; do echo "     $k"; done
    echo "   To take the framework version of one, delete it and re-run (or --force for all)."
fi

# ------------------------------------------- 5) installed extensions' MCP servers / skills
if [ -x "$(dirname "$0")/speckit-ext.sh" ] || [ -f "$(dirname "$0")/speckit-ext.sh" ]; then
    if [ -f "$PROJECT_DIR/.specify/extensions/.registry" ]; then
        echo "5) extension sidecars (techvify.json) -> .mcp.json / .claude/skills/"
        if [ "$CHECK_ONLY" = true ]; then
            echo "   (skipped in --check)"
        else
            CLAUDE_PROJECT_DIR="$PROJECT_DIR" bash "$(dirname "$0")/speckit-ext.sh" sidecars | sed 's/^/ /'
        fi
    fi
fi

echo ""
if [ "$CHECK_ONLY" = true ]; then
    echo "Check only — nothing written."
else
    echo "Runtime materialised. Edit freely:"
    echo "  .claude/hooks/speckit/*.sh        the hook logic"
    echo "  $(basename "$SETTINGS")           which hooks run on which event"
    echo "  .mcp.json                         MCP servers"
    echo "The plugin's own hooks now stand down for any hook you have a copy of."
fi
exit 0
