---
name: "markitdown-routing"
description: "Convert docs (URLs, Office files, PDFs) to compact Markdown via markitdown before reading."
metadata:
  author: "techvify"
  type: "reference"
user-invocable: true
disable-model-invocation: false
---

## Purpose

Document-shaped sources (rendered web pages, Office files, PDFs, raw HTML
fields like Azure DevOps work-item descriptions) arrive as huge, markup-heavy
payloads. Reading them raw floods the context window. The `markitdown` MCP
server exposes one tool — `mcp__markitdown__convert_to_markdown(uri)` — that
returns clean Markdown instead, typically **80–94% fewer characters** with the
meaning preserved.

## When to route through markitdown

Before reading any of the following, call
`mcp__markitdown__convert_to_markdown({ uri })` and read the Markdown result
rather than the raw source:

- **URLs / web pages** — pass the `https:` URI directly (prefer this over a raw fetch).
- **Office documents** — `.docx`, `.pptx`, `.xlsx` (use a `file:` URI).
- **PDFs** — `.pdf` (`file:` URI).
- **Rich-text / HTML field values** — e.g. an ADO Description or Acceptance
  Criteria field that came back as HTML: pass it as a `data:` URI.

`uri` accepts `http:`, `https:`, `file:`, and `data:` schemes.

## 🚫 Never route Figma through markitdown

Figma design context (`get_design_context`, `get_screenshot`, `get_metadata`,
`get_variable_defs`) must reach the agent **intact** — flattening it to Markdown
would drop the layout/token fidelity needed to implement a design correctly.
Read Figma directly via the Figma MCP, full-fidelity. markitdown is for
*document* noise, never for design context.

## What markitdown does NOT solve

Reach for the right lever — markitdown only owns the HTML/Office/PDF lane:

- **Structured JSON bloat** (e.g. a full ADO work-item field dump) → request
  only the fields you need at the source (ADO `fields` selector), not markitdown.
- **Code / symbol search** → use codebase-memory-mcp (`search_graph`/`trace_path`),
  which returns a call graph instead of raw text matches.
- **Broad file/grep sweeps** → delegate to a summarizing subagent that returns
  conclusions, not raw dumps.

## Setup note

The `markitdown` MCP server is wired into `.mcp.json` by `tspecify init`
(portable `uvx markitdown-mcp`; opt out with `--no-markitdown`). If the
`mcp__markitdown__*` tools are unavailable, fall back to reading the source
directly and surface that the server isn't configured.
