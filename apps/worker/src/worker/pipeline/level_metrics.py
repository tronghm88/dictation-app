"""Numbers measured by code for the CEFR level estimate (spec 004 R12, Principle II).

The model cannot hear the audio, so code measures what it cannot see and gives it with the
transcript. Pure functions on the lesson's `words` and `segments`:

- `words`: number of words of the lesson.
- `wpm`: words per minute = `words` / (end of the last word − start of the first word) × 60;
  0 when that time is 0. Pauses between sentences count as speaking time.
- `meanWords`: mean words per sentence = Σ (`wordTo` − `wordFrom` + 1) / number of sentences;
  0 when there is no sentence.
- `unclearShare`: share of sentences with at least one low-confidence word
  (`lowConfidenceWordIdx` not empty); 0 when there is no sentence.

Rounding: `wpm` and `meanWords` to 1 decimal, `unclearShare` to 3 decimals. The api computes
the same numbers for `estimate_level` jobs (`POST /admin/library/{id}/estimate-level`).
"""

from __future__ import annotations

from collections.abc import Sequence

from worker.models.ingest import LevelMetrics, Segment, Word


def word_count(words: Sequence[Word]) -> int:
    return len(words)


def words_per_minute(words: Sequence[Word]) -> float:
    if not words:
        return 0.0
    span = words[-1].end - words[0].start
    if span <= 0:
        return 0.0
    return round(len(words) / span * 60.0, 1)


def mean_words_per_sentence(segments: Sequence[Segment]) -> float:
    if not segments:
        return 0.0
    total = sum(max(0, s.wordTo - s.wordFrom + 1) for s in segments)
    return round(total / len(segments), 1)


def unclear_share(segments: Sequence[Segment]) -> float:
    if not segments:
        return 0.0
    unclear = sum(1 for s in segments if s.lowConfidenceWordIdx)
    return round(unclear / len(segments), 3)


def compute_metrics(words: Sequence[Word], segments: Sequence[Segment]) -> LevelMetrics:
    return LevelMetrics(
        wpm=words_per_minute(words),
        meanWords=mean_words_per_sentence(segments),
        unclearShare=unclear_share(segments),
        words=word_count(words),
    )
