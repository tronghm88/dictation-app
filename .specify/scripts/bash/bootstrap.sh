#!/usr/bin/env bash
# bootstrap.sh — one-shot setup for a fresh clone of a Techvify SpecKit project.
#
# The repo ships the config (.claude/ skills + hooks, .specify/, .mcp.json) but
# every hook and MCP server shells out to external tools and credentials that
# `git clone` does NOT bring with it. This installs / verifies those tools and
# points you at the auth steps it can't do for you.
#
# Safe to run repeatedly (idempotent). Never uses sudo. Best-effort: a tool it
# can't install is reported, not fatal — the matching hook fails-open anyway.
#
# Usage:
#   bash .specify/scripts/bash/bootstrap.sh            # check + auto-install
#   CHECK_ONLY=1 bash .specify/scripts/bash/bootstrap.sh   # report only

set -uo pipefail

CHECK_ONLY="${CHECK_ONLY:-0}"
# Resolve the project root by walking up from this script to the nearest dir
# carrying a project marker, so the same script works from .specify/scripts/bash
# or a repo root.
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$SCRIPT_DIR"
while [ "$PROJECT_DIR" != "/" ]; do
  if [ -e "$PROJECT_DIR/.mcp.json" ] || [ -d "$PROJECT_DIR/.specify" ] || [ -d "$PROJECT_DIR/.git" ]; then
    break
  fi
  PROJECT_DIR="$(dirname "$PROJECT_DIR")"
done
[ "$PROJECT_DIR" = "/" ] && PROJECT_DIR="$SCRIPT_DIR"

green() { printf '\033[32m%s\033[0m\n' "$*"; }
yellow() { printf '\033[33m%s\033[0m\n' "$*"; }
red() { printf '\033[31m%s\033[0m\n' "$*"; }
bold() { printf '\033[1m%s\033[0m\n' "$*"; }
have() { command -v "$1" >/dev/null 2>&1; }

MISSING=()
note_missing() { MISSING+=("$1"); }

bold "> SpecKit bootstrap — $PROJECT_DIR"
echo

BREW=""; have brew && BREW=1
brew_install() {  # brew_install <formula> <human name>
  [ "$CHECK_ONLY" = "1" ] && return 1
  if [ -n "$BREW" ]; then green "  installing $2 via Homebrew..."; brew install "$1" >/dev/null && return 0; fi
  return 1
}

bold "1) jq — required by most hooks (gates silently no-op without it)"
if have jq; then green "  ok jq $(jq --version)"; else
  brew_install jq jq || { red "  missing jq"; note_missing "jq — brew install jq  (or: apt-get install jq)"; }
fi
echo

bold "2) node + npx — codebase-memory-mcp, Azure DevOps MCP, prettier"
if have node && have npx; then green "  ok node $(node --version), npx present"; else
  brew_install node "Node.js" || { red "  missing node/npx"; note_missing "node — https://nodejs.org or: brew install node"; }
fi
echo

bold "3) uv + uvx — markitdown MCP and (preferred) skillspector installer"
if have uvx || have uv; then green "  ok uv present"; else
  if [ "$CHECK_ONLY" != "1" ]; then
    green "  installing uv (astral.sh)..."
    curl -LsSf https://astral.sh/uv/install.sh | sh >/dev/null 2>&1 || true
  fi
  if have uv || have uvx; then green "  ok uv installed"; else red "  missing uv"; note_missing "uv — https://astral.sh/uv (powers markitdown MCP)"; fi
fi
echo

bold "4) skillspector — the SKILL.md security gate"
if have skillspector; then green "  ok $(skillspector --version 2>&1 | head -1)"; else
  if [ "$CHECK_ONLY" != "1" ]; then
    if have uv; then green "  installing skillspector via 'uv tool install'..."; uv tool install "git+https://github.com/NVIDIA/SkillSpector" >/dev/null 2>&1 || true; fi
    if ! have skillspector && have pipx; then green "  trying pipx..."; pipx install "git+https://github.com/NVIDIA/SkillSpector" >/dev/null 2>&1 || true; fi
    if ! have skillspector && have pip3; then green "  trying pip3 --user..."; pip3 install --user "git+https://github.com/NVIDIA/SkillSpector" >/dev/null 2>&1 || true; fi
  fi
  if have skillspector; then green "  ok skillspector installed"; else
    red "  missing skillspector"
    note_missing "skillspector — uv tool install git+https://github.com/NVIDIA/SkillSpector (it is not on PyPI). Ensure ~/.local/bin is on PATH."
  fi
fi
echo

bold "5) codebase-memory-mcp code index — graph tools + index hook"
# Match the recorded root_path, not the project name: the name is a path-derived
# slug (e.g. "Users-me-code-my-app"), not the directory basename.
CBM_ROOT="$(cd "$PROJECT_DIR" 2>/dev/null && pwd -P || echo "$PROJECT_DIR")"
if have codebase-memory-mcp && codebase-memory-mcp cli --json list_projects 2>/dev/null | grep -q "\"$CBM_ROOT\""; then
  green "  ok codebase-memory index present"
else
  if [ "$CHECK_ONLY" != "1" ] && have codebase-memory-mcp; then
    green "  building index: codebase-memory-mcp cli index_repository (mode=moderate)..."
    codebase-memory-mcp cli index_repository --repo-path "$CBM_ROOT" --mode moderate >/dev/null 2>&1 \
      || yellow "  ! index build failed — ask the agent to 'index this project'"
  else
    yellow "  ! no index — the MCP server indexes on demand; ask the agent to 'index this project'"
    note_missing "codebase-memory index — ask the agent to 'index this project' (or install the native binary for CLI use: https://github.com/DeusData/codebase-memory-mcp)"
  fi
fi
echo

bold "6) MCP auth — these need a human; this script can't do them for you"
yellow "  - Azure DevOps (ado): first use opens an interactive login to your org. Pre-auth: az login"
yellow "  - Figma (figma): the 'figma' .mcp.json server points at Figma's local Dev Mode MCP server"
echo  "      (http://127.0.0.1:3845/mcp). Needs a paid Figma Dev/Full seat AND the Figma desktop app"
echo  "      running with Preferences -> 'Enable Dev Mode MCP server' ON. SSE build? use .../3845/sse."
yellow "  - In Claude Code, approve the project MCP servers when prompted (codebase-memory-mcp, markitdown, ado, figma)."
echo

bold "> Summary"
if [ ${#MISSING[@]} -eq 0 ]; then
  green "  All scriptable dependencies are in place. Finish the auth steps above and you're ready."
else
  red "  Still missing (hooks fail-open, so these degrade gracefully but won't enforce):"
  for m in "${MISSING[@]}"; do echo "     - $m"; done
fi
echo
echo "  See .specify/SETUP.md for the full explanation and the optional LLM-backed scan mode."
