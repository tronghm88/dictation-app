# Proposal: [SHORT TITLE]

## Fast change

- **Work item**: #[ID] — "[title as filed]" · requested by [name / role]
- **Branch**: `fast/[id]-[slug]`
- **Owning spec**: [`specs/…/spec.md`, the story's spec that owns this area — or "none: this change's specs are the record"] — [how you found it: parent link, or search_graph → spec]
  <!-- A change spanning more than one story lists each owning spec with the requirements it owns. -->

> The person who ran `/speckit-fast` chose this flow. These files are the contract the merge
> request is reviewed against, with the tests and the code; the merge request is the one approval.

## Why

<!-- 1-2 sentences: the problem or opportunity, in the requester's words. If the ticket gives no reason, say so; do not invent one. -->

## What Changes

<!-- Bullets: new behaviour, changed behaviour, removed behaviour. Mark breaking changes **BREAKING**. -->

## Capabilities

<!-- One capability per behaviour area, kebab-case (e.g. vacancy-details). Each gets
     specs/<capability>/spec.md. A change spanning more than one owning story has one
     capability per story. Reuse a capability name from an earlier fast change under
     specs/fast/ when it covers the same behaviour. -->
- `[capability]`: [what requirement is added, changed or removed]

## Impact

<!-- Affected code, APIs, dependencies, systems. design.md has the detail. -->
