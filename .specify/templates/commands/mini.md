---
author: Techvify
description: Old name of /speckit-fast (the mini flow became the fast flow in 0.14.0). Says so once and runs /speckit-fast with the same input. Kept for a few releases so old habits, docs and scripts keep working.
---

## User Input

```text
{ARGS}
```

## Renamed

The mini flow is called the **fast flow** since 0.14.0, and its entry point is
`__SPECKIT_COMMAND_FAST__`. This command is kept so the old name keeps working.

1. Tell the user in one line: "`/speckit-mini` is now `__SPECKIT_COMMAND_FAST__`; running it for you."
2. Then do exactly what `__SPECKIT_COMMAND_FAST__` does, with the same input `{ARGS}`: invoke that
   skill if your tool can, otherwise read `.claude/skills/speckit-fast/SKILL.md` and follow it.

Nothing else changes: a work item started under the old name on a `mini/<id>-<slug>` branch
resumes in the fast flow.
