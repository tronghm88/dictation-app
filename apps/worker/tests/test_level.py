"""004 T071: `level.py` — prompt `level-v1`, answer check and middle level of runs (R12).

A fake `LlmClient` stands in for the model.
"""

from __future__ import annotations

import json

import pytest

from worker.models.ingest import LevelMetrics
from worker.pipeline.level import (
    PROMPT_VERSION,
    build_prompt,
    estimate_level,
    occurs_in,
    parse_estimate,
    sample_sentences,
)

SENTENCES = [
    "The committee's reluctance to endorse the proposal was hardly surprising.",
    "Critics argued that the policy would inadvertently exacerbate existing inequalities.",
    "Several researchers have since called the methodology into question.",
]
TRANSCRIPT = " ".join(SENTENCES)
METRICS = LevelMetrics(wpm=152.4, meanWords=9.7, unclearShare=0.125, words=29)


def answer(**fields) -> str:
    data = {
        "level": "C1",
        "confidence": "high",
        "reasons": ["Nhiều từ học thuật.", "Câu dài, nhiều mệnh đề."],
        "hardWords": ["reluctance", "inadvertently exacerbate"],
    }
    data.update(fields)
    return json.dumps(data, ensure_ascii=False)


class FakeLlm:
    def __init__(self, answers: list[str | Exception], model: str | None = None) -> None:
        self.answers = list(answers)
        self.prompts: list[str] = []
        if model is not None:
            self.model = model

    def complete(self, prompt: str, max_tokens: int | None = None) -> str:
        self.prompts.append(prompt)
        item = self.answers.pop(0)
        if isinstance(item, Exception):
            raise item
        return item


# ---- prompt ------------------------------------------------------------------------------


def test_prompt_has_the_metrics_and_all_sentences():
    prompt = build_prompt(SENTENCES, METRICS, total_sentences=len(SENTENCES))
    for sentence in SENTENCES:
        assert sentence in prompt
    assert "152.4" in prompt and "9.7" in prompt and "0.125" in prompt and "29" in prompt
    assert "Vietnamese" in prompt and "English" in prompt
    assert "even sample" not in prompt


def test_estimate_sends_every_sentence_when_under_max_words():
    llm = FakeLlm([answer()])
    estimate_level(llm, SENTENCES, METRICS, runs=1, max_words=500)
    assert len(llm.prompts) == 1
    for sentence in SENTENCES:
        assert sentence in llm.prompts[0]


def test_sample_keeps_all_sentences_when_short_enough():
    assert sample_sentences(SENTENCES, 500) == SENTENCES


def test_sample_is_an_even_spread_of_whole_sentences_under_max_words():
    sentences = [f"sentence number {i} has exactly seven words" for i in range(100)]  # 700 words
    sample = sample_sentences(sentences, 140)
    assert len(sample) == 20  # 20 × 7 = 140 words
    assert sample == [sentences[i] for i in range(0, 100, 5)]
    assert all(s in sentences for s in sample)  # whole sentences only, in order
    assert sum(len(s.split()) for s in sample) <= 140


def test_sample_with_uneven_sentences_stays_under_max_words():
    sentences = [("long " * 30).strip() if i % 2 else "short one" for i in range(60)]  # 960 words
    sample = sample_sentences(sentences, 300)
    assert sum(len(s.split()) for s in sample) <= 300
    assert len(sample) >= 2


def test_long_transcript_prompt_gets_the_sample_and_says_so():
    sentences = [f"sentence number {i} has exactly seven words" for i in range(100)]
    llm = FakeLlm([answer(hardWords=[])])
    estimate_level(llm, sentences, METRICS, runs=1, max_words=140)
    prompt = llm.prompts[0]
    assert "sentence number 5 has" in prompt and "sentence number 3 has" not in prompt
    assert "even sample of 20 of the 100 sentences" in prompt


# ---- answer check ------------------------------------------------------------------------


def test_a_valid_answer_is_accepted():
    parsed = parse_estimate(answer(), TRANSCRIPT)
    assert parsed is not None
    assert parsed.level == "C1" and parsed.confidence == "high"
    assert parsed.reasons == ["Nhiều từ học thuật.", "Câu dài, nhiều mệnh đề."]
    assert parsed.hardWords == ["reluctance", "inadvertently exacerbate"]


def test_an_answer_in_a_code_fence_with_text_around_is_accepted():
    raw = "Here is the result:\n```json\n" + answer() + "\n```\n"
    assert parse_estimate(raw, TRANSCRIPT) is not None


def test_hard_words_match_case_insensitive_whole_words():
    assert occurs_in("RELUCTANCE", TRANSCRIPT)
    assert occurs_in("called the  methodology", TRANSCRIPT)
    assert not occurs_in("reluct", TRANSCRIPT)  # part of a word
    assert not occurs_in("call into question", TRANSCRIPT)  # not an exact copy (seen in spike T002)


@pytest.mark.parametrize(
    "raw",
    [
        answer(level="D1"),
        answer(level="b1"),
        answer(level=None),
        answer(confidence="very high"),
        answer(hardWords=[""]),
        answer(hardWords=["reluctance"] * 11),
        answer(hardWords="reluctance"),
        answer(reasons=["a", "b", "c", "d"]),
        answer(reasons=[]),
        answer(reasons=["x" * 201]),
        answer(reasons=["  "]),
        answer(reasons=[1]),
        '{"level": "B1", "confidence": "low", "reasons": ["a"], "hardWords": [',
        "not JSON at all",
        "",
    ],
)
def test_an_invalid_answer_gives_none(raw):
    assert parse_estimate(raw, TRANSCRIPT) is None


def test_a_hard_word_not_in_the_transcript_is_removed_and_the_estimate_kept():
    parsed = parse_estimate(answer(hardWords=["reluctance", "mushroom", "call into question"]), TRANSCRIPT)
    assert parsed is not None
    assert parsed.hardWords == ["reluctance"]
    only_bad = parse_estimate(answer(hardWords=["mushroom"]), TRANSCRIPT)
    assert only_bad is not None and only_bad.hardWords == []


def test_a_reason_of_200_chars_is_allowed():
    assert parse_estimate(answer(reasons=["x" * 200]), TRANSCRIPT) is not None


# ---- estimate_level -----------------------------------------------------------------------


def test_estimate_has_the_contract_fields():
    llm = FakeLlm([answer()], model="mlx-community/gemma-4-12B-it-4bit")
    estimate = estimate_level(llm, SENTENCES, METRICS, runs=1, max_words=6000)
    assert estimate is not None
    body = estimate.model_dump(mode="json")
    assert body == {
        "level": "C1",
        "confidence": "high",
        "reasons": ["Nhiều từ học thuật.", "Câu dài, nhiều mệnh đề."],
        "hardWords": ["reluctance", "inadvertently exacerbate"],
        "metrics": {"wpm": 152.4, "meanWords": 9.7, "unclearShare": 0.125, "words": 29},
        "promptVersion": "level-v1",
        "model": "mlx-community/gemma-4-12B-it-4bit",
    }
    assert PROMPT_VERSION == "level-v1"


def test_the_model_name_argument_wins():
    llm = FakeLlm([answer()], model="client-model")
    estimate = estimate_level(llm, SENTENCES, METRICS, model="config-model")
    assert estimate is not None and estimate.model == "config-model"


def test_three_runs_keep_the_middle_level():
    llm = FakeLlm(
        [answer(level="C2", confidence="low"), answer(level="B2", confidence="medium"), answer(level="C1")]
    )
    estimate = estimate_level(llm, SENTENCES, METRICS, runs=3, max_words=6000)
    assert len(llm.prompts) == 3
    assert len(set(llm.prompts)) == 1  # the same prompt each time
    assert estimate is not None and estimate.level.root == "C1" and estimate.confidence == "high"


def test_invalid_runs_are_left_out_of_the_middle():
    llm = FakeLlm(
        ["broken", answer(level="B1"), RuntimeError("metal"), answer(level="B2"), answer(level="C1")]
    )
    estimate = estimate_level(llm, SENTENCES, METRICS, runs=5, max_words=6000)
    assert estimate is not None and estimate.level.root == "B2"


def test_no_valid_answer_gives_none():
    assert estimate_level(FakeLlm([answer(level="Z9")]), SENTENCES, METRICS) is None
    assert estimate_level(FakeLlm(["{}", "[]"]), SENTENCES, METRICS, runs=2) is None


def test_a_model_error_gives_none():
    assert estimate_level(FakeLlm([RuntimeError("out of memory")]), SENTENCES, METRICS) is None


def test_no_sentences_gives_none_without_a_call():
    llm = FakeLlm([])
    assert estimate_level(llm, [], METRICS) is None
    assert llm.prompts == []


def test_the_transcript_is_not_logged(caplog):
    caplog.set_level("DEBUG")
    estimate_level(FakeLlm([answer(), "broken"]), SENTENCES, METRICS, runs=2)
    assert "reluctance" not in caplog.text and "committee" not in caplog.text
