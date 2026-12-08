"""Drop a hallucinated tail before segmentation (spike T012 finding 1)."""

from worker.models.ingest import Word
from worker.pipeline.segment import SegmentationConfig
from worker.pipeline.tail import drop_hallucinated_tail

SEG = SegmentationConfig(pause_s=0.6, max_words=15, max_seconds=8.0, min_words=3)


def w(text: str, start: float, score: float = 0.9, *, interpolated: bool = False) -> Word:
    return Word(w=text, start=start, end=round(start + 0.2, 3), score=score, interpolated=interpolated)


def texts(words: list[Word]) -> list[str]:
    return [x.w for x in words]


def real_speech() -> list[Word]:
    return [
        w("Stay", 1.0),
        w("curious.", 1.3),
        w("See", 1.6),
        w("you", 1.9),
        w("next", 2.2),
        w("week.", 2.5, 0.001),
    ]


def test_clean_ending_is_kept():
    words = real_speech()
    assert drop_hallucinated_tail(words, 10.0, SEG, min_mean_score=0.3) == words


def test_words_starting_at_or_after_the_audio_end_are_dropped():
    words = [*real_speech(), w("so", 10.0, 0.9), w("you", 10.5, 0.9)]
    assert texts(drop_hallucinated_tail(words, 10.0, SEG, min_mean_score=0.3)) == texts(real_speech())


def test_unknown_audio_duration_skips_the_duration_rule():
    words = [*real_speech(), w("Bye.", 2.8, 0.9)]
    assert drop_hallucinated_tail(words, None, SEG, min_mean_score=0.3) == words


def test_trailing_interpolated_words_after_the_last_aligned_word_are_dropped():
    words = [*real_speech(), w("you", 2.8, 0.0, interpolated=True), w("so", 3.0, 0.0, interpolated=True)]
    assert texts(drop_hallucinated_tail(words, 10.0, SEG, min_mean_score=0.3)) == texts(real_speech())


def test_interpolated_word_inside_the_speech_is_kept():
    words = [w("I", 1.0), w("am", 1.3), w("20", 1.6, 0.0, interpolated=True), w("now.", 1.9)]
    assert drop_hallucinated_tail(words, 10.0, SEG, min_mean_score=0.3) == words


def test_trailing_sentence_with_a_low_mean_score_is_dropped():
    # seen in the first real run: "How are you doing?" after the outro, mean score 0.11
    tail = [w("How", 8.0, 0.248), w("are", 8.3, 0.03), w("you", 8.6, 0.026), w("doing?", 8.9, 0.133)]
    words = [*real_speech(), *tail]
    assert texts(drop_hallucinated_tail(words, 10.0, SEG, min_mean_score=0.3)) == texts(real_speech())


def test_several_low_score_trailing_pieces_are_dropped():
    words = [
        *real_speech(),
        w("well,", 5.0, 0.1),
        w("How", 7.0, 0.2),
        w("are", 7.3, 0.1),
        w("you?", 7.6, 0.1),
    ]
    assert texts(drop_hallucinated_tail(words, 10.0, SEG, min_mean_score=0.3)) == texts(real_speech())


def test_trailing_piece_starts_after_a_long_pause_even_without_punctuation():
    words = [w("we", 1.0), w("went", 1.3), w("home", 1.6), w("so", 5.0, 0.05)]
    assert texts(drop_hallucinated_tail(words, 10.0, SEG, min_mean_score=0.3)) == ["we", "went", "home"]


def test_one_low_word_in_a_good_last_sentence_does_not_drop_it():
    # real last sentence: "week." scored 0.001 but the sentence mean is high
    words = real_speech()
    assert drop_hallucinated_tail(words, 10.0, SEG, min_mean_score=0.3) == words


def test_the_first_piece_is_never_dropped_by_the_score_rule():
    words = [w("hmm", 1.0, 0.1), w("okay.", 1.3, 0.1)]
    assert drop_hallucinated_tail(words, 10.0, SEG, min_mean_score=0.3) == words


def test_zero_threshold_turns_the_score_rule_off():
    words = [*real_speech(), w("How", 8.0, 0.1), w("are", 8.3, 0.1), w("you?", 8.6, 0.1)]
    assert drop_hallucinated_tail(words, 10.0, SEG, min_mean_score=0.0) == words


def test_result_is_a_prefix_so_word_indexes_do_not_change():
    words = [*real_speech(), w("How", 8.0, 0.1), w("you?", 8.3, 0.1)]
    kept = drop_hallucinated_tail(words, 10.0, SEG, min_mean_score=0.3)
    assert kept == words[: len(kept)]


def test_empty_input():
    assert drop_hallucinated_tail([], 10.0, SEG, min_mean_score=0.3) == []
