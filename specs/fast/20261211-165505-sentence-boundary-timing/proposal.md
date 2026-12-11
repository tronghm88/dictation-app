# Proposal: Sentence boundaries that do not leak words into the next sentence

## Fast change

- **Work item**: #20261211-165505 — "a word heard in one sentence belongs to the next one (timing)" · requested by the product owner, inline in `/speckit-fast` (no tracker item)
- **Branch**: `fast/20261211-165505-sentence-boundary-timing`
- **Owning spec**: `specs/001-youtube-dictation-system/spec.md` (FR-014 sentence splitting, FR-021 sentence playback) — found by grep from the player pad (`player-controller.ts`) and the splitter (`segment.py`) to the FR numbers they cite

> The person who ran `/speckit-fast` chose this flow. These files are the contract the merge
> request is reviewed against, with the tests and the code; the merge request is the one approval.

## Why

In the requester's words: sometimes a sentence is timed badly, so a word heard in this sentence is
really part of the next one ("I like this big dog, it" is heard, the answer has no "it"), or a word
of the previous sentence is heard again at the start of the next one. They asked for a check of the
sentence boundaries and for sentences cut at full stops, commas, or at a sensible length.

Measured on the local data (142 sentence boundaries, 2026-12-11): 26 boundaries (18%) have less
than 200 ms of silence, which is the fixed padding the player adds at both ends, so each of them
plays a piece of the neighbouring sentence. 8 of the 17 boundaries made by cutting a long sentence
without punctuation are such tight cuts.

## What Changes

- **A (web player)**: the padding before and after a sentence shrinks so it never reaches past the
  middle of the silence between this sentence and its neighbour. Sentences with a long silence keep
  the configured padding. Works for already processed videos.
- **B (worker)**: after splitting, the worker checks every sentence boundary and logs the tight ones
  (silence below `segmentation.tightGapS`, default 0.08 s) and any overlap. Log only, learners see
  no change.
- **C (worker)**: when a long sentence must be cut, the kind of cut keeps its order (punctuation,
  then connector, then the rest), so a sentence stays one complete idea. Only among cuts of the
  same kind, a cut with a pause of at least `segmentation.cutPauseS` (default 0.15 s) wins over a
  more balanced cut without one. Applies to videos processed after the change.

- **D (worker + api defaults, added 2026-12-11 after the owner's review)**: the length limits go
  from about 15 words / 8 s to about 30 words / 15 s (owner: "đặt khoảng 30 từ", some longer
  sentences are accepted; 25 had no evidence behind it). In the first real video the sentence
  "We know it has to do with a circle-shaped pattern of the part of these mushrooms growing under
  the ground." (20 words) was cut into "…a circle-shaped | pattern … growing | under the ground."
- **E (worker)**: when a sentence over the limits must still be cut, spaCy's parser (already in
  the worker) marks the cuts inside a phrase (noun phrase, verb or noun with its preposition,
  auxiliary with its verb) as avoided and the cuts right before a clause as preferred, after
  comma and connector cuts. Code decides; no AI model and no prompt change.
- Already processed videos are not re-split (owner decision).

## Capabilities

- `sentence-playback`: FR-021 padding is limited by the neighbouring sentences (MODIFIED).
- `sentence-segmentation`: pause preference within a cut kind and parser-guided cuts (ADDED,
  FR-014a), the boundary check log (ADDED, FR-014b), the longer limits (MODIFIED, FR-014).

## Impact

- `apps/web/src/player/player-controller.ts` (`TimeSpan`, `play`), `apps/web/src/features/lesson/Practice.tsx`
  and `LessonPage.tsx` (pass the neighbours' times).
- `apps/worker/src/worker/pipeline/segment.py` (`_choose_cut`, new `tight_boundaries`), new
  `phrases.py` (spaCy parse → cut positions), `config.py` (two settings, new limits),
  `runner.py` (log, parser), `cli.py` (wires `SpacyPhrases`), `README.md`.
- `apps/api/src/common/config/config.ts`: the api sends the segmentation limits in every
  transcribe job, so its defaults change to 30 / 15 too.
- No API, contract or database change. Existing sentences are not re-split; C needs a re-ingest to
  apply to an old video.
