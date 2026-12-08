"""T038: word-timing interpolation for unaligned words and low-confidence index selection (F-17)."""

from worker.models.ingest import Word
from worker.pipeline.align import AlignedSegment, RawWord, finalize_words, low_confidence_indexes


def raw(w: str, start: float | None = None, end: float | None = None, score: float | None = None) -> RawWord:
    return RawWord(w=w, start=start, end=end, score=score)


def test_aligned_words_are_kept_as_they_are():
    seg = AlignedSegment(start=0.0, end=1.0, words=[raw("Hi", 0.1, 0.4, 0.95), raw("there", 0.5, 0.9, 0.8)])
    words = finalize_words([seg])
    assert [(w.w, w.start, w.end, w.score, w.interpolated) for w in words] == [
        ("Hi", 0.1, 0.4, 0.95, False),
        ("there", 0.5, 0.9, 0.8, False),
    ]


def test_unaligned_number_gets_the_gap_between_its_neighbours():
    seg = AlignedSegment(
        start=0.0,
        end=2.0,
        words=[raw("I'm", 0.0, 0.5, 0.9), raw("20", None, None, None), raw("now", 1.0, 1.5, 0.9)],
    )
    words = finalize_words([seg])
    assert words[1].w == "20"
    assert (words[1].start, words[1].end) == (0.5, 1.0)
    assert words[1].interpolated is True
    assert words[1].score == 0.0


def test_consecutive_unaligned_words_share_the_gap_evenly():
    seg = AlignedSegment(
        start=0.0,
        end=3.0,
        words=[
            raw("in", 0.0, 0.4, 0.9),
            raw("1999", None, None, None),
            raw("2000", None, None, None),
            raw("we", 1.4, 1.6, 0.9),
        ],
    )
    words = finalize_words([seg])
    assert (words[1].start, words[1].end) == (0.4, 0.9)
    assert (words[2].start, words[2].end) == (0.9, 1.4)


def test_leading_and_trailing_unaligned_words_use_segment_bounds():
    seg = AlignedSegment(
        start=2.0,
        end=4.0,
        words=[raw("100", None, None, None), raw("people", 2.5, 3.0, 0.9), raw("%", None, None, None)],
    )
    words = finalize_words([seg])
    assert (words[0].start, words[0].end) == (2.0, 2.5)
    assert (words[2].start, words[2].end) == (3.0, 4.0)


def test_segment_without_any_aligned_word_is_spread_over_the_segment():
    seg = AlignedSegment(
        start=10.0, end=11.0, words=[raw("42", None, None, None), raw("7", None, None, None)]
    )
    words = finalize_words([seg])
    assert (words[0].start, words[0].end, words[1].start, words[1].end) == (10.0, 10.5, 10.5, 11.0)
    assert all(w.interpolated for w in words)


def test_timings_never_go_backwards_across_segments():
    first = AlignedSegment(start=0.0, end=2.0, words=[raw("a", 0.0, 1.8, 0.9)])
    # the second segment starts before the first one ended (ASR overlap)
    second = AlignedSegment(start=1.5, end=3.0, words=[raw("5", None, None, None), raw("b", 2.5, 3.0, 0.9)])
    words = finalize_words([first, second])
    assert words[1].start >= words[0].end
    assert all(w.end >= w.start for w in words)


def test_empty_words_are_dropped_and_text_is_trimmed():
    seg = AlignedSegment(start=0.0, end=1.0, words=[raw("  ", 0.0, 0.1, 0.9), raw(" ok ", 0.2, 0.5, 0.9)])
    words = finalize_words([seg])
    assert [w.w for w in words] == ["ok"]


def test_scores_are_clamped_to_zero_one():
    seg = AlignedSegment(start=0.0, end=1.0, words=[raw("a", 0.0, 0.2, 1.3), raw("b", 0.3, 0.5, -0.1)])
    assert [w.score for w in finalize_words([seg])] == [1.0, 0.0]


def _w(score: float, interpolated: bool = False) -> Word:
    return Word(w="x", start=0.0, end=0.1, score=score, interpolated=interpolated)


def test_low_confidence_indexes_are_positions_inside_the_sentence():
    words = [_w(0.9), _w(0.9), _w(0.2), _w(0.9), _w(0.4), _w(0.1)]
    # sentence = words 2..4 → positions 0 and 2 are below 0.5; word 5 is outside
    assert low_confidence_indexes(words, 2, 4, threshold=0.5) == [0, 2]


def test_low_confidence_threshold_comes_from_config_and_is_strict():
    words = [_w(0.5), _w(0.3), _w(0.7)]
    assert low_confidence_indexes(words, 0, 2, threshold=0.5) == [1]
    assert low_confidence_indexes(words, 0, 2, threshold=0.8) == [0, 1, 2]
    assert low_confidence_indexes(words, 0, 2, threshold=0.0) == []


def test_interpolated_words_are_not_marked_low_confidence():
    words = [_w(0.0, interpolated=True), _w(0.2)]
    assert low_confidence_indexes(words, 0, 1, threshold=0.5) == [1]


def test_low_confidence_list_is_capped_at_the_contract_limit():
    words = [_w(0.1) for _ in range(150)]
    assert len(low_confidence_indexes(words, 0, 149, threshold=0.5)) == 100
