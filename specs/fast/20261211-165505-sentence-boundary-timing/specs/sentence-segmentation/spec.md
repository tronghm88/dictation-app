# Spec Delta: sentence-segmentation

## MODIFIED Requirements

### Requirement: Sentence length limits
Sentence splitting MUST follow configurable rules: split at punctuation and at pauses longer
than 0.6 s, at most about 30 words or 15 s per sentence.
Replaces: "Sentence splitting MUST follow configurable rules: split at punctuation and at pauses longer than 0.6 s, at most about 15 words or 8 s per sentence." (`specs/001-youtube-dictation-system/spec.md`, FR-014)

#### Scenario: A 20-word spoken sentence stays whole
- **WHEN** the worker processes "We know it has to do with a circle-shaped pattern of the part of these mushrooms growing under the ground." (20 words, 5 s, no comma)
- **THEN** it is one sentence

## ADDED Requirements

### Requirement: A long sentence is not cut inside a phrase
When a sentence over the limits must be cut, the system MUST avoid a cut inside a phrase found by
the grammar parser (a noun phrase, a verb or noun with the preposition right after it, an
auxiliary with its verb) while another cut is possible, and MUST prefer a cut right before a
clause, after comma and connector cuts.

#### Scenario: Cut before the clause, not inside the phrases
- **WHEN** the limit is 16 words and the sentence is "We know it has to do with a circle-shaped pattern of the part of these mushrooms growing under the ground."
- **THEN** it is cut into "We know it has to do with a circle-shaped pattern of the part of these mushrooms" and "growing under the ground."

#### Scenario: Punctuation still comes first
- **WHEN** a too-long sentence has a comma and a clause start elsewhere
- **THEN** it is cut after the comma

### Requirement: A long sentence is cut where the speaker pauses, without breaking the idea
When a sentence longer than the configured limits is cut, the system MUST keep the order of cut
kinds (after a comma / semicolon / colon / dash, then before a connector word, then the other
fallbacks), so a piece stays one complete idea. Among cuts of the same kind, a cut where the
silence between the two words is at least `segmentation.cutPauseS` (default 0.15 s, configurable)
MUST be chosen over a cut without such a pause, even when it is less balanced. A pause MUST NOT
make a cut of a later kind win over a cut of an earlier kind.

#### Scenario: Two commas, only one with a pause
- **WHEN** a too-long sentence has a comma near the middle with no pause and a comma further from the middle followed by a 0.3 s pause
- **THEN** the sentence is cut after the comma with the pause

#### Scenario: A pause never beats punctuation
- **WHEN** a too-long sentence has a comma with no pause and, elsewhere, a 0.4 s pause before a word that is neither after punctuation nor a connector
- **THEN** the sentence is cut after the comma

### Requirement: The worker checks sentence boundaries
After splitting, the worker MUST check every boundary between two consecutive sentences and log, per
job, how many boundaries have a silence below `segmentation.tightGapS` (default 0.08 s,
configurable) and how many overlap (the next sentence starts before this one ends), with the first
few examples (sentence index, silence, the words on both sides). The check MUST NOT change the
sentences or fail the job.

#### Scenario: Tight boundaries are logged
- **WHEN** a job's sentences have 3 boundaries with less than 0.08 s of silence
- **THEN** the worker log for that job reports 3 tight boundaries with their sentence indexes and the words around them, and the result sent to the api is unchanged

#### Scenario: No tight boundaries
- **WHEN** every boundary has at least 0.08 s of silence
- **THEN** the worker logs no boundary warning
