"""Quality and speed check of the listening quiz (spec 007 T031, quickstart §3).

    uv run python -m worker.pipeline.quiz_eval --input <export.json> --out <folder>

`--input` is the file written by `npm run quiz:export -w apps/api`:
`{"lessons": [{"id", "level": "B1"|null, "durationS", "sentences": [{"idx", "start", "end",
"text"}]}]}`. Each lesson goes through `build_quiz` with the local model (`llmModel` of the
worker config).

The review file in `--out` holds lesson content, so `--out` must be outside the repository. The
terminal and the log get counts and timings only (constitution Principle I).

Exit code: 0 done, 1 the model did not answer for some lesson, 2 bad arguments or input.
"""

from __future__ import annotations

import argparse
import sys
import time
from collections import Counter
from collections.abc import Sequence
from datetime import datetime
from pathlib import Path
from typing import TextIO

from pydantic import BaseModel, Field, ValidationError

from worker.config import load_worker_config
from worker.models.ingest import QuizQuestionIn, QuizSentence, QuizSettings
from worker.pipeline.level import LEVELS
from worker.pipeline.quiz import QuizBuild, build_quiz_report
from worker.pipeline.translate import LlmClient, MlxLmClient

# The api's defaults (research R12, QUIZ_*): the review must use what the backfill will use.
DEFAULT_SETTINGS = QuizSettings.model_validate(
    {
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
)


class ExportedLesson(BaseModel):
    id: str = Field(min_length=1, max_length=100)
    level: str | None
    durationS: float = Field(ge=0)
    sentences: list[QuizSentence]


class Export(BaseModel):
    lessons: list[ExportedLesson]


def repository_root() -> Path | None:
    return next((p for p in Path(__file__).resolve().parents if (p / ".git").exists()), None)


def is_inside(path: Path, root: Path) -> bool:
    """`path` (which need not exist) is `root` or under it. Follows links, and compares the
    folders themselves, so another letter case of the same path does not get through."""
    resolved = path.resolve()
    return any(p.exists() and p.samefile(root) for p in (resolved, *resolved.parents))


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="python -m worker.pipeline.quiz_eval",
        description="Build the quizzes of exported lessons for a human review.",
    )
    parser.add_argument("--input", required=True, type=Path, help="JSON file written by quiz:export")
    parser.add_argument("--out", required=True, type=Path, help="review folder outside the repository")
    parser.add_argument("--model", help="model name (default: llmModel of the worker config)")
    parser.add_argument("--guess-runs", type=int, choices=range(6), help="0 turns the guess check off")
    parser.add_argument("--config-dir", type=Path, help="worker config folder")
    return parser


def _error(message: str) -> int:
    print(message, file=sys.stderr)
    return 2


def _load(path: Path) -> Export | str:
    """The export, or why it cannot be used (never with a value from the file)."""
    try:
        return Export.model_validate_json(path.read_text(encoding="utf-8"))
    except OSError as exc:
        return f"Cannot read the input file: {exc.strerror or type(exc).__name__}"
    except ValidationError as exc:
        first = exc.errors(include_input=False, include_url=False, include_context=False)[0]
        where = ".".join(str(part) for part in first["loc"]) or "the file"
        return f"The input file is not a quiz export: {first['type']} at {where}"
    except UnicodeDecodeError:
        return "The input file is not UTF-8 text"


def main(argv: Sequence[str] | None = None, *, llm: LlmClient | None = None) -> int:
    args = _parser().parse_args(argv)
    root = repository_root()
    out = args.out.expanduser()
    if root is not None and is_inside(out, root):
        return _error("--out must be outside the repository: the review file holds lesson content.")
    export = _load(args.input.expanduser())
    if isinstance(export, str):
        return _error(export)

    model = args.model
    if llm is None:
        config = load_worker_config(args.config_dir)
        model = model or config.llmModel
        if not model:
            return _error("No model: set llmModel in the worker config or give --model.")
        llm = MlxLmClient(model, config.llmMaxTokens)
    settings = DEFAULT_SETTINGS
    if args.guess_runs is not None:
        settings = settings.model_copy(update={"guessRuns": args.guess_runs})

    out.mkdir(parents=True, exist_ok=True)
    review = out / f"review-{datetime.now():%Y%m%d-%H%M%S}.md"
    review.touch(mode=0o600)
    totals = _Totals()
    with review.open("w", encoding="utf-8") as handle:
        handle.write("# Listening quiz review (holds lesson content: keep it on this machine)\n")
        for number, lesson in enumerate(export.lessons, start=1):
            started = time.monotonic()
            level = lesson.level if lesson.level in LEVELS else None
            build = build_quiz_report(
                lesson.sentences,
                level,
                lesson.durationS,
                settings,
                llm,
                model,
                f"lesson {lesson.id}",
            )
            seconds = time.monotonic() - started
            _write_lesson(handle, lesson, build, seconds)
            handle.flush()
            totals.add(build, seconds)
            print(f"[{number}/{len(export.lessons)}] {lesson.id}: {_counts(lesson, build, seconds)}")
    for line in totals.lines():
        print(line)
    print(f"Review file: {review}")
    return 1 if totals.broken else 0


# ---- output ---------------------------------------------------------------------------------


def _reasons(build: QuizBuild) -> Counter[str]:
    return Counter(c.dropped for c in build.candidates if c.dropped)


def _listed(reasons: Counter[str]) -> str:
    return ", ".join(f"{reason} {count}" for reason, count in sorted(reasons.items())) or "none"


def _kept_guessable(build: QuizBuild) -> int:
    return sum(c.guessable and c.dropped is None for c in build.candidates)


def _counts(lesson: ExportedLesson, build: QuizBuild, seconds: float) -> str:
    """Counts and timings only."""
    text = (
        f"level {build.quiz.level.root}, {lesson.durationS:.0f} s audio, target {build.target}, "
        f"{len(build.candidates)} candidates, {len(build.quiz.questions)} questions "
        f"({_kept_guessable(build)} guessable), "
        f"dropped: {_listed(_reasons(build))}, "
        f"check answers readable {build.readable_answers}/{build.check_answers}, {seconds:.0f} s"
    )
    return text + (", the model did not answer" if build.model_failed else "")


class _Totals:
    def __init__(self) -> None:
        self.lessons = self.long_enough = self.without_quiz = self.broken = 0
        self.questions = self.with_main = self.check_answers = self.readable = 0
        self.guessable = 0
        self.seconds: list[float] = []
        self.reasons: Counter[str] = Counter()

    def add(self, build: QuizBuild, seconds: float) -> None:
        questions = build.quiz.questions
        self.lessons += 1
        self.broken += build.model_failed
        self.questions += len(questions)
        self.guessable += _kept_guessable(build)
        self.with_main += any(q.type == "main" for q in questions)
        self.check_answers += build.check_answers
        self.readable += build.readable_answers
        self.reasons += _reasons(build)
        if build.target:
            self.long_enough += 1
            self.without_quiz += not questions
            self.seconds.append(seconds)

    def lines(self) -> list[str]:
        share = 100 * self.without_quiz / self.long_enough if self.long_enough else 0
        readable = 100 * self.readable / self.check_answers if self.check_answers else 0
        mean = sum(self.seconds) / len(self.seconds) if self.seconds else 0
        return [
            f"Total: {self.lessons} lessons, {self.questions} questions ({self.guessable} guessable), "
            f"{self.with_main} quizzes with a main-idea question.",
            f"{self.without_quiz} of {self.long_enough} lessons long enough have no quiz ({share:.0f}%).",
            f"Dropped: {_listed(self.reasons)}.",
            f"{self.readable} of {self.check_answers} check answers readable ({readable:.0f}%).",
            f"Time per lesson: mean {mean / 60:.1f} min, max {max(self.seconds, default=0) / 60:.1f} min.",
        ]


def question_is_guessable(build: QuizBuild, question: QuizQuestionIn) -> bool:
    text = getattr(question.text, "root", question.text)
    return any(c.guessable and c.dropped is None and c.question == text for c in build.candidates)


def _write_lesson(handle: TextIO, lesson: ExportedLesson, build: QuizBuild, seconds: float) -> None:
    sentences = {s.idx: s for s in lesson.sentences}
    handle.write(f"\n## Lesson {lesson.id}\n\n{_counts(lesson, build, seconds)}\n\n")
    handle.write("Level fits the lesson (SC-004): [ ] yes [ ] no\n")
    for number, question in enumerate(build.quiz.questions, start=1):
        handle.write(f"\n### {number}. ({question.type}) {question.text}\n\n")
        for position, option in enumerate(question.options):
            mark = "(correct) " if position == question.answerIdx else ""
            handle.write(f"- {'ABC'[position]}. {mark}{option.root}\n")
        handle.write("\nEvidence:\n")
        for item in question.evidence:
            sentence = sentences[item.root]
            minutes, secs = divmod(int(sentence.start), 60)
            handle.write(f"- [{minutes}:{secs:02d}] {sentence.text}\n")
        if question_is_guessable(build, question):
            handle.write("\nThe model answered this without the text; kept to reach the minimum.\n")
        handle.write(
            "\nOne defensible answer, proved by the evidence: [ ] yes [ ] no\n"
            "Cannot be answered without listening: [ ] yes [ ] no\n"
        )
    dropped = [c for c in build.candidates if c.dropped]
    if not build.quiz.questions:
        handle.write("\nNo quiz.\n")
    if dropped:
        handle.write("\n### Dropped\n\n")
        for c in dropped:
            handle.write(
                f"- {c.dropped}: ({c.type}) {c.question} | (correct) {c.correct} | "
                f"{' | '.join(c.wrong)} | sentences {', '.join(map(str, c.evidence)) or '-'}\n"
            )


if __name__ == "__main__":
    import logging

    logging.basicConfig(level=logging.WARNING, format="%(levelname)s %(message)s")
    sys.exit(main())
