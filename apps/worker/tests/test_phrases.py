"""#20261211-165505: phrase boundaries from spaCy's parse, so a long sentence is not cut inside a phrase."""

import pytest

from worker.pipeline.phrases import PhraseInfo, Tok, phrase_info

CIRCLE = (
    "We know it has to do with a circle-shaped pattern of the part of these mushrooms "
    "growing under the ground."
).split()
#  We0 know1 it2 has3 to4 do5 with6 a7 circle-shaped8 pattern9 of10 the11 part12 of13 these14
#  mushrooms15 growing16 under17 the18 ground.19


def _spacy():
    pytest.importorskip("spacy")
    from worker.pipeline.phrases import SpacyPhrases

    try:
        from worker.pipeline.proper_nouns import load_spacy

        load_spacy("en_core_web_sm")
    except OSError:
        pytest.skip("spaCy model en_core_web_sm is not installed")
    return SpacyPhrases("en_core_web_sm")


def test_noun_phrase_and_verb_with_its_preposition_are_not_cut():
    info = _spacy().analyze(CIRCLE)
    # "a | circle-shaped | pattern", "growing | under | the | ground."
    assert {7, 8, 16, 17, 18} <= info.inside


def test_a_clause_start_is_a_good_cut():
    info = _spacy().analyze(CIRCLE)
    assert 15 in info.clause_starts  # "...these mushrooms | growing under the ground."
    words = (
        "Now, for the next episode, I reached into my question jar and picked out three questions "
        "submitted to me that I'm thinking about answering."
    ).split()
    info = _spacy().analyze(words)
    jar, me = words.index("jar"), words.index("me")
    assert jar in info.clause_starts  # "jar | and picked out" (the "and" goes with its clause)
    assert me in info.clause_starts  # "me | that I'm thinking about answering."
    assert words.index("out") - 1 in info.inside  # "picked | out"


def test_tokens_are_mapped_to_words_when_one_word_has_several_tokens():
    # "I'm happy" — spaCy gives I / 'm / happy; "'m" belongs to word 0
    words = ["I'm", "very", "happy."]
    tokens = [
        Tok(idx=0, dep="nsubj", pos="PRON", head=1, left_edge=0),
        Tok(idx=1, dep="ROOT", pos="AUX", head=1, left_edge=0),
        Tok(idx=4, dep="advmod", pos="ADV", head=3, left_edge=2),
        Tok(idx=9, dep="acomp", pos="ADJ", head=1, left_edge=2),
        Tok(idx=14, dep="punct", pos="PUNCT", head=1, left_edge=4),
    ]
    info = phrase_info(words, tokens)
    assert info == PhraseInfo(inside=frozenset(), clause_starts=frozenset())
    tokens[2] = Tok(idx=4, dep="amod", pos="ADV", head=3, left_edge=2)
    assert phrase_info(words, tokens).inside == frozenset({1})
