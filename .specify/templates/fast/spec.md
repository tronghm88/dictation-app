# Spec Delta: [capability]

<!-- One file per capability in proposal.md: specs/<capability>/spec.md.
     Observable behaviour a tester can check from outside the code; reuse the wording of
     criteria the work item's owner already wrote. Requirements use SHALL / MUST; every
     requirement has at least one scenario; scenarios use exactly four hashes (####).
     Delete the sections you do not use. -->

## ADDED Requirements

### Requirement: [name]
The system SHALL [new behaviour].

#### Scenario: [name]
- **WHEN** [condition]
- **THEN** [expected outcome]

## MODIFIED Requirements

<!-- Copy the whole requirement being changed and edit it. Quote what it replaces verbatim,
     with the file and a stable locator (AC number, requirement name or heading — never a
     line number). If you cannot quote it, it is not a modification: use ADDED. -->

### Requirement: [name]
The system SHALL [changed behaviour].
Replaces: "[old criterion, verbatim]" ([owning spec path], [AC / FR number])

#### Scenario: [name]
- **WHEN** [condition]
- **THEN** [expected outcome]

## REMOVED Requirements

### Requirement: [name]
**Reason**: [why it goes]
**Replaces**: "[old criterion, verbatim]" ([owning spec path], [AC / FR number])
