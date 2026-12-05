#!/usr/bin/env bash
# Refresh tracking for files the framework writes into a project (sourced, not run).
#
# Every file materialize-commands.sh / materialize-runtime.sh writes is recorded with its
# sha256 in .specify/managed-files.json (commit it). On the next run a file is:
#
#   missing     -> create it
#   current     -> already identical to what the framework would write
#   stale       -> unedited since we wrote it, framework changed -> REFRESH it
#   customized  -> edited in the project since we wrote it       -> keep it
#   untracked   -> no record (scaffolded before tracking existed) -> keep it, unless
#                  it matches what the previous framework version would have written
#
# Without this, "never overwrite an existing file" froze every project at the version it
# was first scaffolded with: an upstream fix never reached a file nobody had touched.
#
# Needs jq; without it mf_status reports "untracked" for every existing file, which is
# the old never-overwrite behaviour.

MF_PATH=""
MF_JSON='{"schema":1,"files":{}}'
MF_DIRTY=false

mf_sha256() {
    if command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1"; else sha256sum "$1"; fi | cut -d' ' -f1
}

mf_load() {  # mf_load <project dir>
    MF_PATH="$1/.specify/managed-files.json"
    MF_DIRTY=false
    if [ -f "$MF_PATH" ] && command -v jq >/dev/null 2>&1 && jq -e '.files' "$MF_PATH" >/dev/null 2>&1; then
        MF_JSON="$(cat "$MF_PATH")"
    else
        MF_JSON='{"schema":1,"files":{}}'
    fi
}

mf_recorded() {  # mf_recorded <rel path> -> recorded sha or empty
    command -v jq >/dev/null 2>&1 || return 0
    printf '%s' "$MF_JSON" | jq -r --arg p "$1" '.files[$p] // empty'
}

# mf_status <abs target> <rel path> <rendered file> [<previous-version rendered file>]
mf_status() {
    local target="$1" rel="$2" rendered="$3" previous="${4:-}" cur rec
    [ -f "$target" ] || { echo missing; return; }
    cur="$(mf_sha256 "$target")"
    if [ "$cur" = "$(mf_sha256 "$rendered")" ]; then echo current; return; fi
    command -v jq >/dev/null 2>&1 || { echo untracked; return; }
    rec="$(mf_recorded "$rel")"
    if [ -n "$rec" ]; then
        if [ "$cur" = "$rec" ]; then echo stale; else echo customized; fi
        return
    fi
    if [ -n "$previous" ] && [ -f "$previous" ] && [ "$cur" = "$(mf_sha256 "$previous")" ]; then
        echo stale   # byte-identical to the previous framework's output: provably unedited
        return
    fi
    echo untracked
}

mf_record() {  # mf_record <rel path> <file whose content is now on disk>
    command -v jq >/dev/null 2>&1 || return 0
    local sha
    sha="$(mf_sha256 "$2")"
    [ "$(mf_recorded "$1")" = "$sha" ] && return 0
    MF_JSON="$(printf '%s' "$MF_JSON" | jq --arg p "$1" --arg s "$sha" '.files[$p] = $s')"
    MF_DIRTY=true
}

mf_forget() {  # mf_forget <rel path>
    command -v jq >/dev/null 2>&1 || return 0
    [ -n "$(mf_recorded "$1")" ] || return 0
    MF_JSON="$(printf '%s' "$MF_JSON" | jq --arg p "$1" 'del(.files[$p])')"
    MF_DIRTY=true
}

mf_save() {
    [ "$MF_DIRTY" = true ] || return 0
    command -v jq >/dev/null 2>&1 || return 0
    local tmp
    tmp="$(mktemp)"
    printf '%s' "$MF_JSON" | jq -S . > "$tmp"
    mkdir -p "$(dirname "$MF_PATH")"
    mv "$tmp" "$MF_PATH"
    MF_DIRTY=false
}

# Skill directory names an enabled preset owns (the engine composed them; not ours).
mf_preset_owned() {  # mf_preset_owned <project dir>
    local reg="$1/.specify/presets/.registry"
    [ -f "$reg" ] && command -v jq >/dev/null 2>&1 || return 0
    jq -r '.presets // {} | to_entries[] | select(.value.enabled != false) | .value.registered_skills[]?' "$reg" 2>/dev/null
}

# In a comma list?  in_list <name> <a,b,c|all>
in_list() {
    [ "$2" = all ] && return 0
    case ",$2," in *",$1,"*) return 0 ;; esac
    return 1
}
