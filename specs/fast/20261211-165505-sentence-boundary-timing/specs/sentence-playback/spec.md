# Spec Delta: sentence-playback

## MODIFIED Requirements

### Requirement: Sentence playback padding stays inside the silence around the sentence
The system MUST play the current sentence from its start to its end and stop automatically, with
150–250 ms padding at both ends. The padding at an end MUST NOT reach past the middle of the silence
between the sentence and the neighbouring sentence on that side; when the two sentences touch or
overlap, the padding on that side is 0. The first sentence has no limit before it and the last
sentence none after it. A replayed time range uses the same limits.
Replaces: "The system MUST play the current sentence from its start to its end and stop automatically, with 150–250 ms padding at both ends." (`specs/001-youtube-dictation-system/spec.md`, FR-021)

#### Scenario: Neighbour starts right after the sentence
- **WHEN** the sentence ends at 2.10 s, the next sentence starts at 2.18 s, and the padding is 200 ms
- **THEN** playback stops at 2.14 s, not at 2.30 s, and the next sentence starts playing from 2.14 s, not from 1.98 s

#### Scenario: Long silence keeps the full padding
- **WHEN** the silence to both neighbours is 1 s and the padding is 200 ms
- **THEN** playback starts 200 ms before the sentence and stops 200 ms after it

#### Scenario: Sentences that touch
- **WHEN** the next sentence starts exactly where this one ends
- **THEN** playback stops at the end of the sentence, with no padding after it

#### Scenario: First and last sentence
- **WHEN** the sentence is the first of the video (no previous sentence) or the last (no next sentence)
- **THEN** that side keeps the configured padding (never before 0 s)
