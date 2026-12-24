"""007 T012 (and T016): `build_quiz` with a fake model (research R1). All texts are invented."""

from __future__ import annotations

import logging
import random
import sys
import types
from dataclasses import dataclass

import pytest
from quiz_fakes import FakeQuizLlm, question_line, settings

from worker.pipeline.quiz import PROMPT_VERSION, build_quiz, build_quiz_report
from worker.pipeline.translate import MlxLmClient


@dataclass
class Sentence:
    idx: int
    text: str
    start: float
    end: float


def lesson(count: int = 60, step: float = 5.0) -> list[Sentence]:
    """`count` invented sentences, one every `step` seconds."""
    return [Sentence(i, f"Invented line {i} about the garden.", i * step, i * step + 4) for i in range(count)]


def build(llm, sentences=None, level="B1", duration_s=300.0, **changes):
    return build_quiz(
        sentences if sentences is not None else lesson(),
        level,
        duration_s,
        settings(**changes),
        llm,
        "fake-model",
        "job 1",
        rng=random.Random(1),
    )


def report(llm, sentences=None, duration_s=300.0, **changes):
    return build_quiz_report(
        sentences if sentences is not None else lesson(),
        "B1",
        duration_s,
        settings(**changes),
        llm,
        "fake-model",
        "job 1",
        rng=random.Random(1),
    )


def reasons(result) -> list[str]:
    return [c.dropped for c in result.candidates if c.dropped]


def test_a_full_quiz_has_the_target_count_and_mix():
    quiz = build(FakeQuizLlm())
    assert quiz.level.root == "B1"
    assert quiz.promptVersion == PROMPT_VERSION == "quiz-v1"
    assert quiz.model == "fake-model"
    kinds = [q.type for q in quiz.questions]
    assert (kinds.count("main"), kinds.count("detail"), kinds.count("inference")) == (1, 4, 1)


def test_no_level_is_built_for_b1():
    llm = FakeQuizLlm()
    quiz = build(llm, level=None)
    assert quiz.level.root == "B1"
    assert "B1" in llm.generate_prompts[0]


def test_generation_asks_for_twice_the_target_in_small_calls_with_a_token_limit():
    llm = FakeQuizLlm()
    build(llm)
    assert len(llm.generate_prompts) >= 3  # the main idea and several windows
    assert 'type "main"' in llm.generate_prompts[0]
    assert llm.count >= 12
    assert all(limit is not None and limit > 0 for limit in llm.token_limits)
    checks = set(llm.token_limits[len(llm.generate_prompts) :])
    assert max(checks) <= 16  # the check calls are short


def test_code_shuffles_the_options_and_sets_the_answer_index():
    quiz = build(FakeQuizLlm())
    positions = set()
    for question in quiz.questions:
        options = [o.root for o in question.options]
        number = question.text[1:-1]
        assert sorted(options) == sorted([f"right {number}", f"wrong {number}a", f"wrong {number}b"])
        assert options[question.answerIdx] == f"right {number}"
        positions.add(question.answerIdx)
    assert len(positions) > 1


def test_questions_follow_the_evidence_and_spread_over_the_lesson():
    quiz = build(FakeQuizLlm())
    firsts = [q.evidence[0].root for q in quiz.questions]
    assert firsts == sorted(firsts)
    assert min(firsts) < 15 and max(firsts) >= 45


def test_unreadable_lines_are_skipped():
    def lines(llm, prompt):
        text = llm.generate(prompt)
        return "Here are the questions:\n```\n" + text + '\n{"type": "detail", "question": "cut\n```\nDone.'

    result = report(FakeQuizLlm(lines=lines))
    assert len(result.quiz.questions) == 6
    assert result.unreadable_lines >= 1


@pytest.mark.parametrize(
    ("changes", "reason"),
    [
        ({"wrong": ["only one"]}, "structure"),
        ({"correct": ""}, "options"),
        ({"wrong": ["Right 1.", "other"]}, "options"),
        ({"wrong": ["same", " SAME "]}, "options"),
        ({"correct": "x" * 201}, "too_long"),
        ({"question": ""}, "structure"),
        ({"question": "q" * 301}, "too_long"),
        ({"type": "opinion"}, "structure"),
        ({"evidence": []}, "evidence"),
        ({"evidence": [999, "3", None, True]}, "evidence"),
        ({"question": "What does sentence 4 say?"}, "mentions_sentence_number"),
    ],
)
def test_code_checks_drop_bad_candidates(changes, reason):
    def lines(llm, prompt):
        if llm.count == 0:
            llm.count = 1
            return question_line(1, 0, "main", **changes)
        return llm.generate(prompt)

    result = report(FakeQuizLlm(lines=lines))
    assert reason in reasons(result)
    assert "right 1" not in [o.root for q in result.quiz.questions for o in q.options]


def test_unknown_evidence_numbers_are_dropped_and_at_most_three_are_kept():
    def lines(llm, prompt):
        if llm.count == 0:
            llm.count = 1
            return question_line(1, 0, "main", evidence=[999, 4, 2, 4, 3, 1])
        return llm.generate(prompt)

    quiz = build(FakeQuizLlm(lines=lines))
    main = next(q for q in quiz.questions if q.type == "main")
    assert [e.root for e in main.evidence] == [2, 3, 4]


def test_a_duplicate_question_is_dropped():
    def lines(llm, prompt):
        first = llm.generate(prompt)
        return first + "\n" + question_line(1, 0, "detail")

    result = report(FakeQuizLlm(lines=lines))
    texts = [q.text for q in result.quiz.questions]
    assert len(texts) == len(set(texts))
    assert "duplicate" in reasons(result)


def test_a_wrong_confirmation_drops_the_question():
    llm = FakeQuizLlm(unconfirmed=lambda n: n % 2 == 0)
    result = report(llm)
    assert "not_confirmed" in reasons(result)
    assert all(int(q.text[1:-1]) % 2 == 1 for q in result.quiz.questions)


def test_the_confirmation_reads_only_the_evidence_and_its_neighbours():
    def lines(llm, prompt):
        llm.count += 1
        return question_line(llm.count, 7, "main") if 'type "main"' in prompt else ""

    llm = FakeQuizLlm(lines=lines)
    build(llm)
    text = llm.confirm_prompts[0]
    assert all(f"Invented line {i} " in text for i in (6, 7, 8))
    assert "Invented line 5 " not in text and "Invented line 9 " not in text


def test_a_question_answered_in_every_guess_run_is_dropped():
    llm = FakeQuizLlm(guessable=lambda n: n % 2 == 0)
    result = report(llm)
    assert "guessable" in reasons(result)
    assert all(int(q.text[1:-1]) % 2 == 1 for q in result.quiz.questions)
    assert "Invented line" not in "".join(llm.guess_prompts)


def test_the_guess_runs_use_different_option_orders():
    llm = FakeQuizLlm(guessable=lambda n: True)
    result = report(llm, guessRuns=3)
    first = llm.guess_prompts[:3]
    assert len(set(first)) == 3
    assert len(result.quiz.questions) == 3  # all guessable: only the minimum is kept


def numbers(result):
    return sorted(int(q.text[1:-1]) for q in result.quiz.questions)


def test_guessable_questions_fill_the_quiz_only_up_to_the_minimum():
    llm = FakeQuizLlm(guessable=lambda n: n != 3)
    result = report(llm)
    assert len(result.quiz.questions) == 3
    assert 3 in numbers(result)  # the one that needs listening is always used


def test_the_filled_quiz_keeps_one_main_idea_question():
    llm = FakeQuizLlm(guessable=lambda n: True)
    result = report(llm)
    assert [q.type for q in result.quiz.questions].count("main") == 1


def test_no_guessable_question_is_added_when_enough_need_listening():
    llm = FakeQuizLlm(guessable=lambda n: n % 2 == 0)
    result = report(llm)
    assert len(result.quiz.questions) >= 3
    assert all(n % 2 == 1 for n in numbers(result))


def test_no_quiz_when_even_guessable_questions_are_too_few():
    llm = FakeQuizLlm(guessable=lambda n: True, unconfirmed=lambda n: n > 2)
    result = report(llm)
    assert result.quiz.questions == []
    assert "guessable" in reasons(result) or "below_minimum" in reasons(result)


def test_a_kept_guessable_question_is_marked_and_not_counted_as_dropped():
    result = report(FakeQuizLlm(guessable=lambda n: True))
    kept = [c for c in result.candidates if c.dropped is None]
    assert len(kept) == 3
    assert all(c.guessable for c in kept)


def test_guess_runs_zero_turns_the_guess_check_off():
    llm = FakeQuizLlm(guessable=lambda n: True)
    quiz = build(llm, guessRuns=0)
    assert llm.guess_prompts == []
    assert len(quiz.questions) == 6


def test_the_candidates_have_a_hard_cap():
    def lines(llm, prompt):
        out = []
        for _ in range(100):
            llm.count += 1
            out.append(question_line(llm.count, 0, "detail"))
        return "\n".join(out)

    llm = FakeQuizLlm(lines=lines, unconfirmed=lambda n: True)
    build(llm)
    assert len(llm.confirm_prompts) <= 18  # three times the target


def test_one_more_round_when_the_quiz_is_short():
    llm = FakeQuizLlm(unconfirmed=lambda n: n <= 9)
    quiz = build(llm)
    second = [p for p in llm.generate_prompts if "Already asked" in p]
    assert second
    assert len(quiz.questions) >= 3


def test_no_second_round_when_the_quiz_is_full():
    llm = FakeQuizLlm()
    build(llm)
    assert not [p for p in llm.generate_prompts if "Already asked" in p]


def test_there_is_only_one_more_round():
    llm = FakeQuizLlm(unconfirmed=lambda n: True)
    build(llm)
    first_round = len([p for p in llm.generate_prompts if "Already asked" not in p])
    assert len(llm.generate_prompts) <= 2 * first_round


def test_fewer_than_the_minimum_gives_an_empty_quiz():
    result = report(FakeQuizLlm(unconfirmed=lambda n: n != 1))
    assert result.quiz.questions == []
    assert "below_minimum" in reasons(result)
    assert result.model_failed is False


def test_a_quiz_under_the_target_but_over_the_minimum_is_used():
    def lines(llm, prompt):
        return llm.generate(prompt) if llm.count < 4 else ""

    quiz = build(FakeQuizLlm(lines=lines))
    assert 3 <= len(quiz.questions) < 6


def test_a_short_lesson_asks_the_model_nothing():
    llm = FakeQuizLlm()
    quiz = build(llm, duration_s=30.0)
    assert quiz.questions == []
    assert llm.token_limits == []


def test_no_sentences_asks_the_model_nothing():
    llm = FakeQuizLlm()
    assert build(llm, sentences=[]).questions == []
    assert llm.token_limits == []


def test_evidence_uses_the_sentence_idx_not_the_position():
    sentences = [Sentence(i * 3, f"Invented line {i}.", i * 5.0, i * 5.0 + 4) for i in range(40)]
    quiz = build(FakeQuizLlm(), sentences=sentences)
    assert quiz.questions
    assert all(e.root % 3 == 0 for q in quiz.questions for e in q.evidence)


@pytest.mark.parametrize(
    "error",
    [
        lambda prompt: RuntimeError("secret line about the garden"),
        lambda prompt: RuntimeError("x") if "JSON Lines" in prompt else None,
        lambda prompt: RuntimeError("x") if "answer the question" in prompt else None,
    ],
)
def test_a_model_error_never_raises_and_is_reported(error, caplog):
    caplog.set_level(logging.DEBUG)
    result = report(FakeQuizLlm(error=error))
    assert result.quiz.questions == []
    assert result.model_failed is True
    assert "secret line" not in caplog.text


def test_one_failed_call_does_not_lose_the_quiz():
    calls = []

    def error(prompt):
        calls.append(prompt)
        return RuntimeError("boom") if len(calls) == 2 else None

    result = report(FakeQuizLlm(error=error))
    assert len(result.quiz.questions) >= 3
    assert result.model_failed is False


def test_the_log_holds_no_lesson_text_question_or_answer(caplog):
    caplog.set_level(logging.DEBUG)
    build(FakeQuizLlm())
    assert "job 1: quiz" in caplog.text
    for secret in ("Invented line", "right ", "wrong ", "Q1?"):
        assert secret not in caplog.text


def test_readable_check_answers_are_counted():
    class Mumbles(FakeQuizLlm):
        def answer(self, prompt):
            return "hmm" if "Q1?" in prompt else super().answer(prompt)

    result = report(Mumbles())
    assert result.check_answers > result.readable_answers
    assert "not_confirmed" in reasons(result)


# ---- the per-call token limit (T016) -------------------------------------------------------


def test_the_mlx_client_takes_a_token_limit_per_call(monkeypatch):
    seen = []
    fake = types.ModuleType("mlx_lm")
    fake.load = lambda model: ("model", object())
    fake.generate = lambda model, tokenizer, prompt, max_tokens, verbose: seen.append(max_tokens) or "ok"
    monkeypatch.setitem(sys.modules, "mlx_lm", fake)
    client = MlxLmClient("some-model", 2048)
    client.complete("hi")
    client.complete("hi", max_tokens=8)
    client.complete("hi", max_tokens=9000)
    assert seen == [2048, 8, 2048]  # the configured llmMaxTokens stays the upper limit
