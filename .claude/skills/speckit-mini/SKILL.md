---
name: "speckit-mini"
description: "Old name of /speckit-fast (the mini flow became the fast flow in 0.14.0). Says so once and runs /speckit-fast with the same input. Kept for a few releases so old habits, docs and scripts keep working."
argument-hint: "Work-item ID, URL, or pasted request (bug, small feature, small business change)"
compatibility: "Requires spec-kit project structure with .specify/ directory"
metadata:
  author: "Techvify"
  flow: "fast"
  source: "templates/commands/mini.md"
user-invocable: true
disable-model-invocation: false
---


## User Input

```text
$ARGUMENTS
```

## Renamed

The mini flow is called the **fast flow** since 0.14.0, and its entry point is
`/speckit-fast`. This command is kept so the old name keeps working.

1. Tell the user in one line: "`/speckit-mini` is now `/speckit-fast`; running it for you."
2. Then do exactly what `/speckit-fast` does, with the same input `$ARGUMENTS`: invoke that
   skill if your tool can, otherwise read `.claude/skills/speckit-fast/SKILL.md` and follow it.

Nothing else changes: a work item started under the old name on a `mini/<id>-<slug>` branch
resumes in the fast flow.
