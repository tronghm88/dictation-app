"""Fake local model for the quiz tests (spec 007). Every text here is invented.

It tells the three quiz prompts apart by their fixed wording:
- generation: asks for "JSON Lines" (main-idea or one window of sentences);
- confirm: shows a "Text:" the model must answer from;
- guess: says "You have not heard the recording".

A generated question is "Q<n>?" with the correct option "right <n>", so a check prompt can be
answered by looking for that option.
"""

from __future__ import annotations

import json
import re
from collections.abc import Callable

from worker.models.ingest import QuizSettings

SETTINGS = {
    "enabled": True,
    "minQuestions": 3,
    "maxQuestions": 10,
    "minDurationS": 45,
    "countByDuration": [
        {"underS": 180, "count": 4},
        {"underS": 420, "count": 6},
        {"underS": 900, "count": 8},
        {"underS": None, "count": 10},
    ],
    "levelDelta": {"A1": -1, "A2": -1, "B1": 0, "B2": 0, "C1": 1, "C2": 1},
    "maxWords": 6000,
    "guessRuns": 2,
}


def settings(**changes) -> QuizSettings:
    return QuizSettings.model_validate({**SETTINGS, **changes})


_OPTION = re.compile(r"^([ABC])\. (.*)$", re.M)
_NUMBERED = re.compile(r"^\[(\d+)\] ", re.M)
_QUESTION = re.compile(r"^Question: (.*)$", re.M)


def is_quiz_prompt(prompt: str) -> bool:
    return (
        "JSON Lines" in prompt
        or "You have not heard the recording" in prompt
        or "answer the question from the text" in prompt
    )


class FakeQuizLlm:
    """`guessable` / `unconfirmed`: question numbers the model can answer without the text, or
    answers wrongly with it. `lines(numbers, prompt)` replaces the generated output."""

    model = "fake-model"

    def __init__(
        self,
        *,
        guessable: Callable[[int], bool] = lambda n: False,
        unconfirmed: Callable[[int], bool] = lambda n: False,
        lines: Callable[[FakeQuizLlm, str], str] | None = None,
        error: Callable[[str], Exception | None] = lambda prompt: None,
    ) -> None:
        self.guessable = guessable
        self.unconfirmed = unconfirmed
        self.lines = lines
        self.error = error
        self.count = 0  # questions generated so far
        self.generate_prompts: list[str] = []
        self.confirm_prompts: list[str] = []
        self.guess_prompts: list[str] = []
        self.token_limits: list[int | None] = []

    def complete(self, prompt: str, max_tokens: int | None = None) -> str:
        self.token_limits.append(max_tokens)
        if "You have not heard the recording" in prompt:
            self.guess_prompts.append(prompt)
        elif "answer the question from the text" in prompt:
            self.confirm_prompts.append(prompt)
        else:
            assert "JSON Lines" in prompt, "not a quiz prompt"
            self.generate_prompts.append(prompt)
        failure = self.error(prompt)
        if failure:
            raise failure
        if "JSON Lines" in prompt:
            return self.lines(self, prompt) if self.lines else self.generate(prompt)
        return self.answer(prompt)

    def generate(self, prompt: str) -> str:
        """As many questions as the prompt asks for, each proved by one of the sentences shown."""
        asked = int(re.search(r"Write (\d+) question", prompt).group(1))
        shown = [int(i) for i in _NUMBERED.findall(prompt)]
        inference = re.search(r"(\d+) of type \"inference\"", prompt)
        inference_count = int(inference.group(1)) if inference else 0
        lines = []
        for k in range(asked):
            self.count += 1
            if 'type "main"' in prompt:
                kind = "main"
            else:
                kind = "inference" if k < inference_count else "detail"
            lines.append(question_line(self.count, shown[(k * len(shown)) // asked], kind))
        return "\n".join(lines)

    def answer(self, prompt: str) -> str:
        number = int(re.search(r"Q(\d+)\?", _QUESTION.findall(prompt)[-1]).group(1))
        options = {text: letter for letter, text in _OPTION.findall(prompt)}
        right = options[f"right {number}"]
        wrong = next(letter for text, letter in options.items() if text != f"right {number}")
        if "You have not heard the recording" in prompt:
            return right if self.guessable(number) else wrong
        return wrong if self.unconfirmed(number) else right


def question_line(number: int, at: int, kind: str = "detail", **changes) -> str:
    item = {
        "type": kind,
        "correct": f"right {number}",
        "wrong": [f"wrong {number}a", f"wrong {number}b"],
        "question": f"Q{number}?",
        "evidence": [at],
    }
    item.update(changes)
    return json.dumps(item)
