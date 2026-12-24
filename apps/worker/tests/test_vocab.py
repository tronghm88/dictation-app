"""T090: vocabulary pre-filter and validation of local-LLM vocabulary output (F-20..F-22, Principle II).

Vocabulary `wordFrom`/`wordTo` are positions of the whitespace-separated words of the sentence
(contracts/ingest-api.md). Code computes them from the item text; the model never gives them.
"""

import json

import pytest

from worker.pipeline.vocab import (
    PROMPT_VERSION,
    TokenInfo,
    build_prompt,
    candidate_words,
    check_range,
    extract_vocab,
    locate,
    max_zipf_for_level,
    parse_vocab,
    phrase_ok,
)


def tok(text, lemma=None, pos="NOUN", stop=False, entity=False):
    return TokenInfo(
        text=text,
        lemma=lemma or text.lower(),
        pos=pos,
        is_stop=stop,
        is_alpha=text.isalpha(),
        is_entity=entity,
    )


ZIPF = {"commute": 3.2, "station": 4.6, "way": 6.1, "exhausting": 3.4, "the": 7.7, "oxford": 4.5, "be": 7.0}


def zipf(word):
    return ZIPF.get(word, 2.0)


# ---- pre-filter: lemma, stopwords, frequency vs level ---------------------------------------


def test_candidates_keep_rare_content_words_by_lemma():
    tokens = [
        tok("The", pos="DET", stop=True),
        tok("commutes", lemma="commute", pos="NOUN"),
        tok("were", lemma="be", pos="AUX", stop=True),
        tok("exhausting", lemma="exhausting", pos="ADJ"),
        tok(".", pos="PUNCT"),
    ]
    assert candidate_words(tokens, max_zipf=4.5, zipf=zipf) == ["commute", "exhausting"]


def test_candidates_drop_stopwords_proper_nouns_numbers_and_short_words():
    tokens = [
        tok("Oxford", pos="PROPN", entity=True),
        tok("20", pos="NUM"),
        tok("ox", pos="NOUN"),
        tok("about", pos="ADP", stop=True),
        tok("commute", pos="VERB"),
    ]
    assert candidate_words(tokens, max_zipf=4.5, zipf=zipf) == ["commute"]


def test_candidates_drop_words_too_common_for_the_level():
    tokens = [tok("station"), tok("way"), tok("commute")]
    # B1: zipf ≥ 4.5 is known; C1: zipf ≥ 3.5 is known
    assert candidate_words(tokens, max_zipf=max_zipf_for_level("B1"), zipf=zipf) == ["commute"]
    assert candidate_words(tokens, max_zipf=max_zipf_for_level("A2"), zipf=zipf) == ["station", "commute"]
    assert candidate_words(tokens, max_zipf=max_zipf_for_level("C1"), zipf=zipf) == ["commute"]


def test_candidates_are_unique_in_order():
    tokens = [tok("commute"), tok("commutes", lemma="commute"), tok("exhausting")]
    assert candidate_words(tokens, max_zipf=4.5, zipf=zipf) == ["commute", "exhausting"]


def test_level_thresholds_go_down_with_the_level():
    levels = ["A1", "A2", "B1", "B2", "C1", "C2"]
    values = [max_zipf_for_level(level) for level in levels]
    assert values == sorted(values, reverse=True)
    with pytest.raises(ValueError):
        max_zipf_for_level("D1")


# ---- word range: inside the sentence and matching the text ----------------------------------

WORDS = "She picked it up on her way to the station.".split()


def test_locate_gives_word_positions_of_the_item():
    assert locate(WORDS, "station") == (9, 9)
    assert locate(WORDS, "on her way") == (4, 6)
    assert locate(WORDS, "Picked up") == (1, 3)  # split phrasal verb
    assert locate(WORDS, "the Station!") == (8, 9)


def test_locate_returns_none_when_the_words_are_not_in_order_in_the_sentence():
    assert locate(WORDS, "by train") is None
    assert locate(WORDS, "way her on") is None
    assert locate(WORDS, "...") is None
    assert locate(WORDS, "picked station") is None  # too far apart for one item


def test_check_range_mirrors_the_api_rule():
    assert check_range(WORDS, 1, 3, "picked up")
    assert check_range(WORDS, 9, 9, "station")
    assert not check_range(WORDS, 1, 2, "picked up")  # range is "picked it"
    assert not check_range(WORDS, 0, 3, "picked up")  # range starts with "She"
    assert not check_range(WORDS, 9, 10, "station")  # outside the sentence
    assert not check_range(WORDS, 3, 1, "up")  # from after to
    assert not check_range(WORDS, -1, 0, "she")
    assert not check_range(WORDS, 9, 9, "")


# ---- model output validation ----------------------------------------------------------------

SENTENCES = {
    0: (WORDS, {"station"}),
    1: ("Daily commutes are exhausting.".split(), {"commute", "exhausting"}),
}


def item(idx, text, **extra):
    base = {
        "idx": idx,
        "text": text,
        "lemma": text.lower(),
        "type": "word",
        "pos": "NOUN",
        "meaningEn": f"meaning of {text}",
        "meaningVi": f"nghĩa của {text}",
        "cefr": "B1",
    }
    base.update(extra)
    return base


def test_valid_items_get_computed_word_ranges():
    raw = json.dumps(
        [
            item(0, "picked up", lemma="pick up", type="phrasal_verb", pos="VERB"),
            item(1, "commutes", lemma="commute"),
            item(0, "station", cefr=None),
        ]
    )
    out = parse_vocab(raw, SENTENCES)
    assert [(v.segmentIdx, v.text, v.lemma, v.type, v.wordFrom, v.wordTo, v.cefr) for v in out] == [
        (0, "picked up", "pick up", "phrasal_verb", 1, 3, "B1"),
        (1, "commutes", "commute", "word", 1, 1, "B1"),
        (0, "station", "station", "word", 9, 9, None),
    ]
    assert out[0].meaningEn == "meaning of picked up"
    assert out[0].meaningVi == "nghĩa của picked up"


def test_items_that_do_not_match_the_sentence_are_dropped():
    raw = json.dumps(
        [
            item(0, "train station"),  # "train" is not in the sentence
            item(1, "commuting", lemma="commute"),  # word form not in the sentence
            item(1, "exhausting", lemma="exhaust"),
        ]
    )
    assert [v.text for v in parse_vocab(raw, SENTENCES)] == ["exhausting"]


def test_single_words_must_pass_the_pre_filter_but_phrases_need_not():
    raw = json.dumps(
        [
            item(0, "way"),  # too common: not a candidate
            item(0, "on her way", type="idiom", lemma="on one's way"),
            item(1, "commutes", lemma="commute"),
        ]
    )
    assert [v.text for v in parse_vocab(raw, SENTENCES)] == ["on her way", "commutes"]


def test_schema_violations_drop_the_item():
    raw = json.dumps(
        [
            item(0, "station", type="noun"),
            item(0, "station", cefr="B3"),
            item(0, "station", meaningEn=""),
            item(0, "station", meaningVi="   "),
            item(0, "station", meaningVi="x" * 501),
            item(0, "station", pos="N" * 21),
            item(0, "station", meaningVi="车站"),  # language switch
            item(7, "station"),  # idx not in the batch
            item("0", "station"),
            {"idx": 1, "text": "commutes"},  # fields missing
            "commutes",
            item(1, "exhausting", lemma="exhausting"),
        ]
    )
    assert [v.text for v in parse_vocab(raw, SENTENCES)] == ["exhausting"]


def test_a_type_of_one_word_must_be_word_and_a_word_must_be_one_word():
    raw = json.dumps(
        [
            item(0, "station", type="collocation"),
            item(0, "the station", type="word"),
            item(0, "the station", type="collocation"),
        ]
    )
    assert [(v.text, v.type) for v in parse_vocab(raw, SENTENCES)] == [("the station", "collocation")]


def test_duplicates_in_a_sentence_are_dropped_and_the_count_is_limited():
    raw = json.dumps([item(1, "commutes", lemma="commute"), item(1, "Commutes", lemma="commute")])
    assert [v.text for v in parse_vocab(raw, SENTENCES)] == ["commutes"]
    many = json.dumps(
        [
            item(0, "station"),
            item(0, "the station", type="collocation"),
            item(0, "picked up", type="phrasal_verb"),
        ]
    )
    assert len(parse_vocab(many, SENTENCES, max_per_sentence=2)) == 2


def test_invalid_json_gives_no_items():
    assert parse_vocab("not json", SENTENCES) == []
    assert parse_vocab("", SENTENCES) == []
    assert parse_vocab(json.dumps({"idx": 0}), SENTENCES) == []


def test_json_inside_a_code_fence_is_accepted():
    raw = "```json\n" + json.dumps([item(0, "station")]) + "\n```"
    assert [v.text for v in parse_vocab(raw, SENTENCES)] == ["station"]


# ---- extraction over a whole lesson ---------------------------------------------------------


class FakeAnalyzer:
    def analyze(self, texts):
        return [
            [tok(w.strip(".,!?"), lemma=w.strip(".,!?").lower().rstrip("s")) for w in t.split()]
            for t in texts
        ]


class FakeLlm:
    def __init__(self, answers=None, error_on=None):
        self.prompts = []
        self.answers = answers or {}
        self.error_on = error_on or set()

    def complete(self, prompt, max_tokens=None):
        call = len(self.prompts)
        self.prompts.append(prompt)
        if call in self.error_on:
            raise RuntimeError("model crashed")
        return self.answers.get(call, "[]")


def test_extract_vocab_batches_sentences_and_maps_items_to_segments():
    texts = ["Daily commutes are exhausting.", "She picked it up.", "Commutes again."]
    llm = FakeLlm(
        answers={
            0: json.dumps([item(0, "commutes", lemma="commute"), item(1, "picked up", type="phrasal_verb")]),
            1: json.dumps([item(2, "Commutes", lemma="commute")]),
        }
    )
    out = extract_vocab(texts, FakeAnalyzer(), llm, zipf=lambda w: 2.0, level="B1", batch_size=2)
    assert len(llm.prompts) == 2
    # the same lemma in a later sentence is not shown again
    assert [(v.segmentIdx, v.text, v.wordFrom, v.wordTo) for v in out] == [
        (0, "commutes", 1, 1),
        (1, "picked up", 1, 3),
    ]
    assert "commute" in llm.prompts[0]  # candidates are given to the model


def test_a_failed_batch_gives_no_items_for_it_and_does_not_fail_the_job():
    texts = ["Daily commutes are exhausting.", "She picked it up."]
    llm = FakeLlm(answers={1: json.dumps([item(1, "picked up", type="phrasal_verb")])}, error_on={0})
    out = extract_vocab(texts, FakeAnalyzer(), llm, zipf=lambda w: 2.0, level="B1", batch_size=1)
    assert [(v.segmentIdx, v.text) for v in out] == [(1, "picked up")]


def test_extract_vocab_with_no_sentences_calls_nothing():
    llm = FakeLlm()
    assert extract_vocab([], FakeAnalyzer(), llm, zipf=lambda w: 2.0, level="B1") == []
    assert llm.prompts == []


# ---- once per video, CEFR by code, prompt ----------------------------------------------------


def test_a_lemma_is_given_once_per_video_and_leaves_the_candidates_of_later_batches():
    texts = ["Daily commutes are exhausting.", "She hates exhausting commutes.", "Commutes again."]
    llm = FakeLlm(
        answers={
            0: json.dumps([item(0, "commutes", lemma="commute")]),
            1: json.dumps([item(2, "Commutes", lemma="commute")]),
        }
    )
    out = extract_vocab(texts, FakeAnalyzer(), llm, zipf=lambda w: 2.0, level="B1", batch_size=2)
    assert [(v.segmentIdx, v.lemma) for v in out] == [(0, "commute")]
    # batch 2 holds only sentence 2; "commute" was chosen already, so it is not a candidate any more
    assert '"candidates": ["again"]' in llm.prompts[1]


def test_the_same_lemma_twice_in_one_batch_keeps_the_first_sentence():
    texts = ["Daily commutes are exhausting.", "Commutes again."]
    llm = FakeLlm(
        answers={0: json.dumps([item(1, "Commutes", lemma="commute"), item(0, "commutes", lemma="commute")])}
    )
    out = extract_vocab(texts, FakeAnalyzer(), llm, zipf=lambda w: 2.0, level="B1", batch_size=2)
    assert [(v.segmentIdx, v.text) for v in out] == [(0, "commutes")]


def test_a_word_has_no_cefr_because_zipf_is_not_difficulty_and_the_model_is_unreliable():
    texts = ["Daily commutes are exhausting."]
    llm = FakeLlm(answers={0: json.dumps([item(0, "commutes", lemma="commute", cefr="A1")])})
    out = extract_vocab(texts, FakeAnalyzer(), llm, zipf=lambda w: 3.2, level="B1")
    assert out[0].cefr is None


def test_a_phrase_keeps_the_cefr_of_the_model():
    texts = ["She picked it up."]
    llm = FakeLlm(answers={0: json.dumps([item(0, "picked up", type="phrasal_verb", cefr="B2")])})
    out = extract_vocab(texts, FakeAnalyzer(), llm, zipf=lambda w: 2.0, level="B1")
    assert out[0].cefr == "B2"


def test_the_prompt_asks_for_phrases_before_single_words_and_has_a_new_version():
    prompt = build_prompt([(0, "She picked it up.", ["pick"])])
    assert PROMPT_VERSION == "vocab-v2"
    assert "Prefer" in prompt and "phrasal verbs" in prompt
    assert "Vietnamese" in prompt


# ---- guard for phrases (code, not the model) --------------------------------------------------


def toks(spec):
    """'could:stop eat it:stop Doug:ent' -> TokenInfo list."""
    out = []
    for part in spec.split():
        word, _, flag = part.partition(":")
        out.append(tok(word, stop=flag == "stop", entity=flag == "ent"))
    return out


SENT = toks(
    "She:stop could:stop eat:x it:stop and:stop narrow:x down:stop the:stop list:x "
    "in:stop the:stop wild:x Doug:ent"
)


@pytest.mark.parametrize(
    ("text", "kind", "ok"),
    [
        ("narrow down", "phrasal_verb", True),  # a particle may end a phrasal verb
        ("could eat it", "phrasal_verb", False),  # starts with a function word
        ("eat it", "collocation", False),  # ends with a function word
        ("in the wild", "idiom", True),  # an idiom may start with a function word
        ("in the wild", "collocation", False),
        ("narrow down the list", "collocation", True),
        ("She could eat it and narrow", "collocation", False),  # more than 4 words
        ("Hi, Doug.", "collocation", False),  # punctuation
        ("wild Doug", "collocation", False),  # proper noun
        ("it's", "collocation", False),
    ],
)
def test_phrase_guard(text, kind, ok):
    assert phrase_ok(text, kind, SENT) is ok


def test_the_guard_drops_phrases_in_extract_vocab_but_not_single_words():
    class StopAnalyzer:
        def analyze(self, texts):
            return [toks("She:stop could:stop eat:x it:stop")]

    llm = FakeLlm(
        answers={
            0: json.dumps(
                [item(0, "could eat it", type="collocation"), item(0, "eat", lemma="eat", pos="VERB")]
            )
        }
    )
    out = extract_vocab(["She could eat it"], StopAnalyzer(), llm, zipf=lambda w: 2.0, level="B1")
    assert [v.text for v in out] == ["eat"]
