"""Drop a hallucinated tail before segmentation (spike T012, finding 1).

Whisper sometimes adds text after the speech ends (seen: "well,", "How are you doing?" over
the outro). Forced alignment still places those words, but badly. Three simple rules, applied
in this order, each only at the END of the word list (so the result is always a prefix and
word indexes do not change):

1. Words that start at or after the audio duration are dropped: there is no audio for them.
   Skipped when the duration is unknown.
2. Trailing interpolated words (alignment found no timing for them) after the last aligned
   word are dropped: nothing in the audio supports them. Interpolated words inside the speech
   (often numbers) are kept.
3. The last piece (same first-stage split as segmentation: after sentence punctuation or a
   pause longer than `pause_s`) is dropped while the mean score of its aligned words is below
   `min_mean_score`. One bad word does not drop a real sentence; the whole piece must score
   low. The first piece is never dropped by this rule. `min_mean_score = 0` turns it off.
"""

from __future__ import annotations

from collections.abc import Sequence

from worker.models.ingest import Word
from worker.pipeline.segment import SegmentationConfig, split_at_punctuation_and_pauses


def drop_hallucinated_tail(
    words: Sequence[Word],
    audio_duration_s: float | None,
    config: SegmentationConfig,
    *,
    min_mean_score: float,
) -> list[Word]:
    kept = list(words)

    # rule 1: no audio after the end
    if audio_duration_s is not None:
        while kept and kept[-1].start >= audio_duration_s:
            kept.pop()

    # rule 2: trailing words alignment could not place (only if some word was aligned)
    if any(not w.interpolated for w in kept):
        while kept[-1].interpolated:
            kept.pop()

    # rule 3: trailing pieces with a low mean score
    if min_mean_score > 0 and kept:
        pieces = split_at_punctuation_and_pauses(kept, config)
        while len(pieces) > 1 and _mean_score(kept[pieces[-1][0] : pieces[-1][1] + 1]) < min_mean_score:
            lo, _ = pieces.pop()
            del kept[lo:]
    return kept


def _mean_score(piece: Sequence[Word]) -> float:
    # interpolated words have score 0 by construction; it says nothing, so they are left out.
    # A piece with no aligned word at all counts as 0.
    scores = [w.score for w in piece if not w.interpolated]
    return sum(scores) / len(scores) if scores else 0.0
