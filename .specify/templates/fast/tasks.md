# Tasks: [SHORT TITLE]

<!-- Work the groups in order and tick each box as it is done; re-running /speckit-fast <id>
     picks up at the first open box. Each task says how it is verified. -->

## 1. Red

<!-- A failing test per requirement before any production code. Added → new test; changed →
     update the test that asserted the old behaviour; removed → invert or remove it. Each must
     fail on its assertion, not on a fixture, selector or import error. -->

- [ ] 1.1 Failing test for "[requirement]": `[path]` — fails with: `[assertion message]`
- [ ] 1.2 [User-visible change] e2e scenario in `[module].feature`, tagged `@fast-[id]`

## 2. Build

<!-- The smallest change that turns the red tests green; one task per depth-1 caller to update. -->

- [ ] 2.1 `[path]` — [change]; the red tests for it pass

## 3. Verify

- [ ] 3.1 Run the red tests and the full unit suite and confirm both are green
- [ ] 3.2 Run the affected e2e module (scenarios tagged `@fast-[id]`) and confirm it is green
- [ ] 3.3 Run `detect_changes` and confirm the changed files are inside design.md's Predicted files; justify or revert anything else

## 4. Writeback

<!-- Only when a speckit spec owns the area (proposal.md: Owning spec), once per owning spec.
     Otherwise delete this group: this change's specs/ are the record. -->

- [ ] 4.1 Apply every requirement to the owning spec, dated and citing #[id] — added: append under the owning story; changed: rewrite in place and add `(changed YYYY-MM-DD, #[id]; was: "[old]")`; removed: strike through and add `(removed YYYY-MM-DD, #[id]: [reason])`, never delete
- [ ] 4.2 Update the owning `test-cases.md` and confirm no retired case remains
- [ ] 4.3 Re-read the owning spec and confirm nothing still asserts the old behaviour

## 5. Close

- [ ] 5.1 Run `/speckit-execute-tests --story [owning story]` for each owning spec with test cases (or note why not)
- [ ] 5.2 Write the merge request: quote the requirements from `specs/`, list the red → green tests, link the work item; ask a person to review — spec and code together are the one approval
- [ ] 5.3 Propose moving the work item to Resolved (do not transition it yourself)

## Evidence

<!-- Filled during group 3 and 5: test results with the failure message each red test had,
     the acceptance run, the MR link (or the MR draft when there is no MR tool). -->
