"""T037: rule-based sentence segmentation (FR-014, PRD §7 step 5, data-model §7)."""

from worker.models.ingest import Word
from worker.pipeline.segment import SegmentationConfig, split_sentences

DEFAULT = SegmentationConfig(pause_s=0.6, max_words=15, max_seconds=8.0, min_words=3)


def make_words(text: str, *, step: float = 0.3, gaps: dict[int, float] | None = None) -> list[Word]:
    """One word every `step` seconds; `gaps[i]` adds extra silence before word i."""
    gaps = gaps or {}
    words: list[Word] = []
    t = 0.0
    for i, token in enumerate(text.split()):
        t += gaps.get(i, 0.0)
        words.append(Word(w=token, start=round(t, 3), end=round(t + step * 0.9, 3), score=0.9))
        t += step
    return words


def texts(spans) -> list[str]:
    return [s.text for s in spans]


def test_empty_input_gives_no_segments():
    assert split_sentences([], DEFAULT) == []


def test_splits_at_sentence_punctuation():
    words = make_words("Hello there. How are you? I am fine!")
    assert texts(split_sentences(words, DEFAULT)) == ["Hello there.", "How are you?", "I am fine!"]


def test_does_not_split_after_common_abbreviation():
    words = make_words("Mr. Smith lives here. He is nice.")
    assert texts(split_sentences(words, DEFAULT)) == ["Mr. Smith lives here.", "He is nice."]


def test_closing_quote_after_full_stop_still_ends_sentence():
    words = make_words('He said "stop." Then he left.')
    assert texts(split_sentences(words, DEFAULT)) == ['He said "stop."', "Then he left."]


def test_splits_at_pause_longer_than_threshold():
    words = make_words("we went home we ate dinner", gaps={3: 0.8})
    assert texts(split_sentences(words, DEFAULT)) == ["we went home", "we ate dinner"]


def test_pause_equal_to_threshold_does_not_split():
    # 1.1 - 0.5 is 0.6000000000000001 in floating point: the rule must still see "0.6, not > 0.6"
    words = [
        Word(w="one", start=0.0, end=0.5, score=0.9),
        Word(w="two", start=1.1, end=1.5, score=0.9),  # gap exactly 0.6
        Word(w="three", start=1.6, end=2.0, score=0.9),
    ]
    assert texts(split_sentences(words, DEFAULT)) == ["one two three"]


def test_long_sentence_is_cut_to_max_words():
    words = make_words(" ".join(f"w{i}" for i in range(40)))
    spans = split_sentences(words, DEFAULT)
    assert len(spans) >= 3
    assert all(s.word_to - s.word_from + 1 <= 15 for s in spans)


def test_long_sentence_is_cut_to_max_seconds():
    # 10 words, 1.2 s each → 12 s in total
    words = make_words(" ".join(f"w{i}" for i in range(10)), step=1.2)
    spans = split_sentences(words, DEFAULT)
    assert len(spans) >= 2
    assert all(s.end - s.start <= 8.0 for s in spans)


def test_long_sentence_is_cut_at_comma_first():
    text = "When I was young my family lived in a small town, and we walked to school every day together."
    words = make_words(text)
    assert len(words) > 15
    spans = split_sentences(words, DEFAULT)
    assert texts(spans) == [
        "When I was young my family lived in a small town,",
        "and we walked to school every day together.",
    ]


def test_long_sentence_without_comma_is_cut_before_a_connector():
    text = "I wanted to buy the red shoes in the shop near my house because they looked very nice to me."
    words = make_words(text)
    assert len(words) > 15
    spans = split_sentences(words, DEFAULT)
    assert texts(spans) == [
        "I wanted to buy the red shoes in the shop near my house",
        "because they looked very nice to me.",
    ]


def test_comma_cut_that_leaves_a_tiny_piece_is_not_preferred():
    text = "Yes, I think we should go to the big market tomorrow morning and buy some fresh vegetables."
    words = make_words(text)
    spans = split_sentences(words, DEFAULT)
    assert spans[0].text != "Yes,"
    assert all(s.word_to - s.word_from + 1 >= 3 for s in spans)


def test_segments_cover_all_words_in_order_with_inclusive_ranges():
    words = make_words("Hello there. How are you today? " + " ".join(f"x{i}" for i in range(30)))
    spans = split_sentences(words, DEFAULT)
    assert spans[0].word_from == 0
    assert spans[-1].word_to == len(words) - 1
    for prev, nxt in zip(spans, spans[1:], strict=False):
        assert nxt.word_from == prev.word_to + 1
    for s in spans:
        assert s.text == " ".join(w.w for w in words[s.word_from : s.word_to + 1])
        assert s.start == words[s.word_from].start
        assert s.end == words[s.word_to].end


def test_speech_rate_is_words_per_second():
    words = [
        Word(w="one", start=1.0, end=1.4, score=0.9),
        Word(w="two", start=1.5, end=1.9, score=0.9),
        Word(w="three.", start=2.0, end=3.0, score=0.9),
    ]
    (span,) = split_sentences(words, DEFAULT)
    assert span.speech_rate == 1.5  # 3 words in 2.0 s


def test_rules_come_from_config():
    words = make_words("a b c d e f g h", gaps={4: 1.0})
    assert len(split_sentences(words, DEFAULT)) == 2  # pause 1.0 > 0.6
    relaxed = SegmentationConfig(pause_s=2.0, max_words=15, max_seconds=8.0, min_words=3)
    assert len(split_sentences(words, relaxed)) == 1
    tight = SegmentationConfig(pause_s=2.0, max_words=3, max_seconds=8.0, min_words=1)
    spans = split_sentences(words, tight)
    assert all(s.word_to - s.word_from + 1 <= 3 for s in spans)


def test_connectors_come_from_config():
    text = (
        "one two three four five six seven eight nine ten eleven twelve so thirteen fourteen fifteen sixteen"
    )
    words = make_words(text)
    no_connectors = SegmentationConfig(
        pause_s=0.6, max_words=15, max_seconds=8.0, min_words=3, connectors=frozenset()
    )
    with_so = SegmentationConfig(
        pause_s=0.6, max_words=15, max_seconds=8.0, min_words=3, connectors=frozenset({"so"})
    )
    assert split_sentences(words, with_so)[1].text.startswith("so ")
    assert not split_sentences(words, no_connectors)[1].text.startswith("so ")


# ---- no cut after an article / determiner / preposition (spike T012 finding 3) -------------


def test_long_sentence_is_not_cut_right_after_an_article_or_preposition():
    # the most balanced cut is after "the" ("... one of the | biggest ..."), seen in the first real run
    text = "Yes the giant puffball is one of the biggest mushrooms people can ever find in forests."
    words = make_words(text)
    assert len(words) == 16
    spans = split_sentences(words, DEFAULT)
    assert texts(spans) == [
        "Yes the giant puffball is one of the biggest",
        "mushrooms people can ever find in forests.",
    ]


def test_cut_after_a_no_cut_word_with_a_comma_is_still_allowed():
    text = "we looked at all of the small and the big ones, the red, the white, and some of the others too"
    words = make_words(text)
    spans = split_sentences(words, DEFAULT)
    assert all(s.word_to - s.word_from + 1 <= 15 for s in spans)
    assert spans[0].text.endswith(",")


def test_long_sentence_is_not_cut_before_a_token_that_cannot_start_a_piece():
    # cutting before "'s" or a bare "—" would leave a broken piece
    text = (
        "one two three four five six seven eight 's nine ten eleven twelve thirteen fourteen fifteen sixteen"
    )
    words = make_words(text)
    spans = split_sentences(words, DEFAULT)
    assert all(not s.text.startswith("'") for s in spans)


def test_no_cut_after_words_come_from_config():
    text = "Yes the giant puffball is one of the biggest mushrooms people can ever find in forests."
    words = make_words(text)
    nothing = SegmentationConfig(
        pause_s=0.6, max_words=15, max_seconds=8.0, min_words=3, no_cut_after=frozenset()
    )
    assert split_sentences(words, nothing)[0].text.endswith(" the")
    only_of = SegmentationConfig(
        pause_s=0.6, max_words=15, max_seconds=8.0, min_words=3, no_cut_after=frozenset({"the", "of"})
    )
    assert split_sentences(words, only_of)[0].text.endswith(" biggest")


def test_no_cut_rule_falls_back_when_every_cut_is_blocked():
    words = make_words("the the the the the the the the the the the the the the the the the the")
    spans = split_sentences(words, DEFAULT)
    assert all(s.word_to - s.word_from + 1 <= 15 for s in spans)


# ---- #20261211-165505: cut where the speaker pauses, without breaking the idea --------------

PAUSED = SegmentationConfig(pause_s=0.6, max_words=15, max_seconds=8.0, min_words=3, cut_pause_s=0.15)


def test_among_comma_cuts_the_one_with_a_pause_wins_over_a_more_balanced_one():
    text = "Last summer we went to the beach, we swam all day long, and then we ate ice cream."
    words = make_words(text, gaps={12: 0.3})  # 0.3 s of silence after "long,"
    spans = split_sentences(words, PAUSED)
    assert texts(spans) == [
        "Last summer we went to the beach, we swam all day long,",
        "and then we ate ice cream.",
    ]


def test_a_pause_never_beats_a_comma():
    text = (
        "My brother and I visited the old castle near the river, "
        "we took many photos there of the tall towers."
    )
    words = make_words(text, gaps={15: 0.4})  # a pause before "there", no punctuation, no connector
    spans = split_sentences(words, PAUSED)
    assert texts(spans) == [
        "My brother and I visited the old castle near the river,",
        "we took many photos there of the tall towers.",
    ]


def test_among_connector_cuts_the_one_with_a_pause_wins():
    text = (
        "We stayed at home because it rained all day and we watched old movies "
        "until it was very late at night."
    )
    # "and" is the most balanced connector cut; the 0.3 s of silence is before "until"
    words = make_words(text, gaps={14: 0.3})
    spans = split_sentences(words, PAUSED)
    assert texts(spans) == [
        "We stayed at home because it rained all day and we watched old movies",
        "until it was very late at night.",
    ]


# ---- #20261211-165505: the worker checks sentence boundaries ----------------------------------


def test_tight_boundaries_reports_short_silences_and_overlaps():
    from worker.pipeline.segment import tight_boundaries

    words = make_words("One two three. Four five six. Seven eight nine. Ten eleven twelve.", step=0.3)
    spans = split_sentences(words, DEFAULT)
    # make_words leaves 0.03 s between words: every boundary is tight
    found = tight_boundaries(spans, tight_gap_s=0.08)
    assert [b.idx for b in found] == [0, 1, 2]
    assert found[0].gap == 0.03
    assert (found[0].before, found[0].after) == ("three.", "Four")
    assert tight_boundaries(spans, tight_gap_s=0.02) == []


def test_tight_boundaries_marks_an_overlap_with_a_negative_gap():
    from worker.pipeline.segment import SegmentSpan, tight_boundaries

    spans = [
        SegmentSpan(word_from=0, word_to=1, start=0.0, end=1.0, text="Hello there.", speech_rate=2.0),
        SegmentSpan(word_from=2, word_to=3, start=0.9, end=2.0, text="How are", speech_rate=2.0),
    ]
    (b,) = tight_boundaries(spans, tight_gap_s=0.08)
    assert b.gap == -0.1 and b.overlap


# ---- #20261211-165505: a long sentence is not cut inside a phrase ---------------------------


def test_long_sentence_is_cut_before_a_clause_and_not_inside_a_phrase():
    from worker.pipeline.phrases import PhraseInfo

    text = (
        "We know it has to do with a circle-shaped pattern of the part of these mushrooms "
        "growing under the ground."
    )
    words = make_words(text)
    # the parse of this sentence (see test_phrases.py): phrases and the clause before "growing"
    phrases = PhraseInfo(
        inside=frozenset({3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 18}),
        clause_starts=frozenset({1, 15}),
    )
    config = SegmentationConfig(pause_s=0.6, max_words=16, max_seconds=15.0, min_words=3)
    spans = split_sentences(words, config, phrases)
    assert texts(spans) == [
        "We know it has to do with a circle-shaped pattern of the part of these mushrooms",
        "growing under the ground.",
    ]


def test_comma_and_connector_still_come_before_a_clause_start():
    from worker.pipeline.phrases import PhraseInfo

    text = "When I was young my family lived in a small town, and we walked to school every day together."
    words = make_words(text)
    phrases = PhraseInfo(inside=frozenset(), clause_starts=frozenset({3}))
    assert texts(split_sentences(words, DEFAULT, phrases)) == [
        "When I was young my family lived in a small town,",
        "and we walked to school every day together.",
    ]
