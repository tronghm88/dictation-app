"""004 T070: `level_metrics` — numbers measured by code for the level estimate (R12)."""

from __future__ import annotations

from worker.models.ingest import Segment, Word
from worker.pipeline.level_metrics import (
    compute_metrics,
    mean_words_per_sentence,
    unclear_share,
    word_count,
    words_per_minute,
)


def word(text: str, start: float, end: float, score: float = 0.9) -> Word:
    return Word(w=text, start=start, end=end, score=score)


def segment(idx: int, word_from: int, word_to: int, low: list[int] | None = None) -> Segment:
    return Segment(
        idx=idx,
        start=0.0,
        end=1.0,
        text="x",
        wordFrom=word_from,
        wordTo=word_to,
        speechRate=1.0,
        lowConfidenceWordIdx=low,
    )


# 10 words from 0.5 s to 4.5 s: 4 s of speech
WORDS = [word(f"w{i}", 0.5 + i * 0.4, 0.5 + i * 0.4 + 0.3) for i in range(9)] + [word("end.", 4.0, 4.5)]
# sentences of 3, 3 and 4 words; the second has one unclear word, the third an empty list
SEGMENTS = [segment(0, 0, 2), segment(1, 3, 5, [1]), segment(2, 6, 9, [])]


def test_word_count():
    assert word_count(WORDS) == 10
    assert word_count([]) == 0


def test_words_per_minute_from_first_start_to_last_end():
    assert words_per_minute(WORDS) == 150.0  # 10 words / 4 s * 60
    assert words_per_minute([word("a", 0.0, 0.7), word("b", 0.8, 2.0), word("c", 2.1, 2.2)]) == 81.8


def test_words_per_minute_zero_without_time():
    assert words_per_minute([]) == 0.0
    assert words_per_minute([word("a", 1.0, 1.0)]) == 0.0


def test_mean_words_per_sentence():
    assert mean_words_per_sentence(SEGMENTS) == 3.3  # 10 / 3, one decimal
    assert mean_words_per_sentence([segment(0, 0, 0), segment(1, 1, 2)]) == 1.5
    assert mean_words_per_sentence([]) == 0.0


def test_unclear_share_counts_sentences_with_low_confidence_words():
    assert unclear_share(SEGMENTS) == 0.333  # 1 of 3, three decimals
    assert unclear_share([segment(0, 0, 1, [0, 1]), segment(1, 2, 3, [1])]) == 1.0
    assert unclear_share([segment(0, 0, 1)]) == 0.0
    assert unclear_share([]) == 0.0


def test_compute_metrics_gives_the_contract_fields():
    metrics = compute_metrics(WORDS, SEGMENTS)
    assert metrics.model_dump() == {"wpm": 150.0, "meanWords": 3.3, "unclearShare": 0.333, "words": 10}
