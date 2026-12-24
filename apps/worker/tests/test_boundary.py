"""Trim the silence that alignment gives to the last word of a sentence (pipeline/boundary.py).

wav2vec2 alignment (CTC) gives the silent frames after a word to that word, so at a boundary
with no silence the last word of a sentence ends where the next word starts. The trim finds
where the sound really ends, from the audio itself.
"""

import math

from worker.models.ingest import Word
from worker.pipeline.boundary import EndTrimConfig, trim_sentence_ends
from worker.pipeline.segment import SegmentSpan

SR = 16000
CONFIG = EndTrimConfig(max_gap_s=0.05, silence_db=-20.0, tail_s=0.04, min_word_s=0.08)


def tone(seconds: float, amp: float = 0.5) -> list[float]:
    n = round(seconds * SR)
    return [amp * math.sin(2 * math.pi * 220 * i / SR) for i in range(n)]


def silence(seconds: float, amp: float = 0.0) -> list[float]:
    # A small constant noise floor, `amp`, still counts as silence
    return [amp] * round(seconds * SR)


def word(w: str, start: float, end: float, **kw) -> Word:
    return Word(w=w, start=start, end=end, score=0.9, **kw)


def span(words: list[Word], lo: int, hi: int) -> SegmentSpan:
    duration = words[hi].end - words[lo].start
    return SegmentSpan(
        word_from=lo,
        word_to=hi,
        start=words[lo].start,
        end=words[hi].end,
        text=" ".join(w.w for w in words[lo : hi + 1]),
        speech_rate=round((hi - lo + 1) / duration, 2),
    )


def two_sentences(first_end: float = 0.8) -> tuple[list[Word], list[SegmentSpan]]:
    """'Hi Neil.' | 'Hello.': "Neil." is stretched to the start of "Hello." (0.8)."""
    words = [word("Hi", 0.0, 0.2), word("Neil.", 0.2, first_end), word("Hello.", 0.8, 1.2)]
    return words, [span(words, 0, 1), span(words, 2, 2)]


# Speech until 0.5 s, silence until 0.8 s, then the next sentence until 1.2 s
AUDIO = tone(0.5) + silence(0.3) + tone(0.4)


def test_trims_the_silence_at_the_end_of_a_tight_sentence():
    words, spans = two_sentences()
    new_words, new_spans = trim_sentence_ends(words, spans, AUDIO, SR, CONFIG)
    assert math.isclose(new_spans[0].end, 0.54, abs_tol=0.011)
    assert new_words[1].end == new_spans[0].end
    # The start of the sentence and of its last word do not move
    assert new_spans[0].start == 0.0
    assert new_words[1].start == 0.2


def test_the_next_sentence_does_not_change():
    words, spans = two_sentences()
    new_words, new_spans = trim_sentence_ends(words, spans, AUDIO, SR, CONFIG)
    assert new_spans[1] == spans[1]
    assert new_words[2] == words[2]
    assert new_words[0] == words[0]


def test_speech_rate_follows_the_new_end():
    words, spans = two_sentences()
    _, new_spans = trim_sentence_ends(words, spans, AUDIO, SR, CONFIG)
    assert new_spans[0].speech_rate == round(2 / new_spans[0].end, 2)


def test_the_input_lists_are_not_changed():
    words, spans = two_sentences()
    before_words, before_spans = list(words), list(spans)
    trim_sentence_ends(words, spans, AUDIO, SR, CONFIG)
    assert words == before_words
    assert spans == before_spans


def test_a_quiet_noise_floor_still_counts_as_silence():
    audio = tone(0.5) + silence(0.3, amp=0.01) + tone(0.4)
    words, spans = two_sentences()
    _, new_spans = trim_sentence_ends(words, spans, audio, SR, CONFIG)
    assert math.isclose(new_spans[0].end, 0.54, abs_tol=0.011)


def test_a_boundary_with_real_silence_is_not_changed():
    # "Neil." ends at 0.5 and "Hello." starts at 0.8: alignment already found the silence
    words = [word("Hi", 0.0, 0.2), word("Neil.", 0.2, 0.7), word("Hello.", 0.8, 1.2)]
    spans = [span(words, 0, 1), span(words, 2, 2)]
    new_words, new_spans = trim_sentence_ends(words, spans, AUDIO, SR, CONFIG)
    assert new_words == words
    assert new_spans == spans


def test_no_trim_when_the_sound_goes_on_to_the_end_of_the_word():
    # Continuous speech: there is no quiet tail to cut
    audio = tone(1.2)
    words, spans = two_sentences()
    new_words, new_spans = trim_sentence_ends(words, spans, audio, SR, CONFIG)
    assert new_words == words
    assert new_spans == spans


def test_a_silent_word_is_not_changed():
    audio = silence(1.2)
    words, spans = two_sentences()
    new_words, new_spans = trim_sentence_ends(words, spans, audio, SR, CONFIG)
    assert new_words == words
    assert new_spans == spans


def test_an_interpolated_last_word_is_not_changed():
    words, spans = two_sentences()
    words[1] = word("Neil.", 0.2, 0.8, interpolated=True)
    new_words, new_spans = trim_sentence_ends(words, spans, AUDIO, SR, CONFIG)
    assert new_words == words
    assert new_spans == spans


def test_the_last_word_keeps_at_least_min_word_s():
    # The word's own sound is only 20 ms long
    audio = silence(0.2) + tone(0.02) + silence(0.58) + tone(0.4)
    words, spans = two_sentences()
    _, new_spans = trim_sentence_ends(words, spans, audio, SR, CONFIG)
    assert math.isclose(new_spans[0].end, 0.2 + CONFIG.min_word_s, abs_tol=0.001)


def test_the_last_sentence_of_the_lesson_is_not_changed():
    words, spans = two_sentences()
    audio = tone(0.5) + silence(0.3) + tone(0.2) + silence(0.2)
    new_words, new_spans = trim_sentence_ends(words, spans, audio, SR, CONFIG)
    assert new_spans[1] == spans[1]
    assert new_words[2] == words[2]


def test_turned_off_when_max_gap_is_zero():
    words, spans = two_sentences()
    off = EndTrimConfig(max_gap_s=0.0, silence_db=-20.0, tail_s=0.04, min_word_s=0.08)
    new_words, new_spans = trim_sentence_ends(words, spans, AUDIO, SR, off)
    assert new_words == words
    assert new_spans == spans


def test_audio_shorter_than_the_word_is_not_a_crash():
    words, spans = two_sentences()
    new_words, new_spans = trim_sentence_ends(words, spans, tone(0.3), SR, CONFIG)
    assert new_words == words
    assert new_spans == spans
