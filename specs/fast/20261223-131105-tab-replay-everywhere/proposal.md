# Proposal: Tab only replays, from anywhere on the lesson page

## Fast change

- **Work item**: #20261223-131105 — "Tab only replays" · requested by the project owner (no tracker item)
- **Branch**: `fast/20261223-131105-tab-replay-everywhere`
- **Owning spec**: [`specs/001-youtube-dictation-system/spec.md`](../../001-youtube-dictation-system/spec.md) — FR-025 (keyboard shortcuts)

> The person who ran `/speckit-fast` chose this flow. These files are the contract the merge
> request is reviewed against, with the tests and the code; the merge request is the one approval.

## Why

In the requester's words: Tab should "have only one function: replay", not move the focus to other
components, and it should still replay and focus the text box when the focus is elsewhere and when
the box is locked after a correct answer.

## What Changes

- **BREAKING**: on the lesson page Tab and Shift+Tab no longer move the keyboard focus. Tab replays
  at the primary speed, Shift+Tab at the secondary speed, and both focus the answer box.
- Exception: inside a text field, a dropdown or a form, Tab keeps its normal behaviour.
- A finished sentence's answer box is read-only (it was disabled), so it can take the focus.
- The shortcut panel no longer says that Esc brings back normal Tab.

## Capabilities

- `lesson-tab-replay`: where Tab works and where the focus goes.

## Impact

Web only (`apps/web/src/features/lesson/`). No API, data or dependency change.
