"""007 T011: the pure parts of quiz creation: question count (FR-005), mix (FR-006), sentence
windows, sampling and settings. All texts are invented."""

from __future__ import annotations

from dataclasses import dataclass

import pytest
from quiz_fakes import SETTINGS, settings

from worker.pipeline.quiz import (
    parse_choice,
    parse_settings,
    question_mix,
    sample_to_words,
    split_windows,
    target_count,
    window_count,
)


@dataclass
class Sentence:
    idx: int
    text: str
    start: float = 0.0
    end: float = 1.0


@pytest.mark.parametrize(
    ("duration_s", "count"),
    [(45, 4), (179.9, 4), (180, 6), (419, 6), (420, 8), (899, 8), (900, 10), (1800, 10)],
)
def test_the_base_count_follows_the_lesson_length(duration_s, count):
    assert target_count(settings(), "B1", duration_s) == count


@pytest.mark.parametrize(
    ("level", "count"), [("A1", 5), ("A2", 5), ("B1", 6), ("B2", 6), ("C1", 7), ("C2", 7)]
)
def test_the_level_changes_the_count(level, count):
    assert target_count(settings(), level, 300) == count


def test_the_count_stays_between_the_minimum_and_the_maximum():
    assert target_count(settings(), "C1", 1200) == 10
    few = settings(countByDuration=[{"underS": None, "count": 3}])
    assert target_count(few, "A1", 300) == 3


def test_a_lesson_under_the_minimum_length_has_no_questions():
    assert target_count(settings(), "B1", 44.9) == 0


def test_no_level_counts_as_b1():
    assert target_count(settings(), None, 300) == 6


def test_the_count_table_is_read_shortest_first():
    shuffled = settings(countByDuration=list(reversed(SETTINGS["countByDuration"])))
    assert target_count(shuffled, "B1", 60) == 4


@pytest.mark.parametrize(
    ("total", "mix"),
    [
        (3, (1, 1, 1)),
        (4, (1, 2, 1)),
        (5, (1, 3, 1)),
        (6, (1, 4, 1)),
        (7, (1, 5, 1)),
        (8, (1, 5, 2)),
        (9, (1, 6, 2)),
        (10, (1, 7, 2)),
    ],
)
def test_the_mix_is_one_main_a_fifth_inference_and_the_rest_detail(total, mix):
    result = question_mix(total)
    assert (result.main, result.detail, result.inference) == mix


def sentences(count: int, words: int = 5) -> list[Sentence]:
    return [Sentence(i, " ".join(["word"] * words)) for i in range(count)]


def test_windows_are_consecutive_and_cover_every_sentence():
    windows = split_windows(sentences(11), 3)
    assert [s.idx for w in windows for s in w] == list(range(11))
    assert [len(w) for w in windows] == [4, 4, 3]


def test_there_are_never_more_windows_than_sentences():
    assert [len(w) for w in split_windows(sentences(2), 5)] == [1, 1]
    assert split_windows([], 3) == []


def test_a_short_lesson_has_few_windows_and_a_long_one_more():
    assert window_count(6, 2) == 1
    assert window_count(4, 8) == 2
    assert window_count(6, 60) == 4
    assert window_count(10, 400) == 6


def test_sampling_keeps_whole_sentences_up_to_the_word_limit():
    everything = sentences(10, words=10)
    assert sample_to_words(everything, 100) == everything
    sample = sample_to_words(everything, 50)
    assert [s.idx for s in sample] == [0, 2, 4, 6, 8]


def test_valid_settings_are_read():
    assert parse_settings(SETTINGS) == settings()


@pytest.mark.parametrize(
    "value",
    [
        None,
        {},
        "on",
        {**SETTINGS, "enabled": False},
        {**SETTINGS, "guessRuns": 9},
        {**SETTINGS, "countByDuration": []},
        {**SETTINGS, "minQuestions": 11},
    ],
)
def test_missing_invalid_or_disabled_settings_mean_off(value):
    assert parse_settings(value) is None


@pytest.mark.parametrize(
    ("raw", "index"),
    [
        ("B", 1),
        ("b", 1),
        ("C.", 2),
        ("(A)", 0),
        ("**B**", 1),
        ("B) the bus", 1),
        ("The answer is C.", 2),
        ("Answer: A", 0),
        ("B\n\nThe speaker says so.", 1),
        ("B<turn|>", 1),
        ("", None),
        ("I do not know", None),
        ("A good question", None),
        ("A or B", None),
        ("D", None),
    ],
)
def test_the_letter_of_a_check_answer(raw, index):
    assert parse_choice(raw) == index
