"""007 T031: `quiz_eval` builds quizzes from an export file, writes a review file outside the
repository and prints counts and timings only. All lesson texts here are invented."""

from __future__ import annotations

import json
import logging
import shutil
from pathlib import Path

import pytest
from quiz_fakes import FakeQuizLlm

from worker.pipeline.quiz_eval import main

REPOSITORY = Path(__file__).resolve().parents[3]


def export(tmp_path: Path, *lessons: dict) -> Path:
    path = tmp_path / "export.json"
    path.write_text(json.dumps({"lessons": list(lessons)}), encoding="utf-8")
    return path


def lesson(lesson_id: str = "lesson-a", duration_s: float = 300.0, level: str | None = "B2") -> dict:
    return {
        "id": lesson_id,
        "level": level,
        "durationS": duration_s,
        "sentences": [
            {"idx": i, "start": i * 5.0, "end": i * 5.0 + 4, "text": f"Invented line {i} about a lantern."}
            for i in range(60)
        ],
    }


def run(tmp_path: Path, path: Path, *extra: str, llm=None) -> tuple[int, Path]:
    out = tmp_path / "review"
    code = main(
        ["--input", str(path), "--out", str(out), "--config-dir", str(tmp_path), *extra],
        llm=llm or FakeQuizLlm(guessable=lambda n: n == 2),
    )
    return code, out


def review_text(out: Path) -> str:
    (path,) = out.glob("review-*.md")
    return path.read_text(encoding="utf-8")


def test_the_review_file_has_questions_answers_evidence_and_dropped_reasons(tmp_path):
    code, out = run(tmp_path, export(tmp_path, lesson()))
    assert code == 0
    text = review_text(out)
    assert "lesson-a" in text and "B2" in text
    assert "Q1?" in text
    assert "(correct) right 1" in text
    assert "wrong 1a" in text
    assert "Invented line 0 about a lantern." in text  # evidence
    assert "guessable" in text and "Q2?" in text


def test_only_counts_and_timings_are_printed(tmp_path, capsys, caplog):
    caplog.set_level(logging.DEBUG)
    short = lesson("lesson-short", duration_s=30.0, level=None)
    code, _ = run(tmp_path, export(tmp_path, lesson(), short))
    assert code == 0
    printed = capsys.readouterr()
    everything = printed.out + printed.err + caplog.text
    for secret in ("Invented line", "lantern", "right ", "wrong ", "Q1?"):
        assert secret not in everything
    assert "lesson-a" in printed.out
    assert "check answers readable" in printed.out
    # the short lesson is not counted in the share without a quiz (SC-002)
    assert "0 of 1 lessons long enough have no quiz" in printed.out


def test_guess_runs_can_be_changed(tmp_path):
    llm = FakeQuizLlm(guessable=lambda n: True)
    code, out = run(tmp_path, export(tmp_path, lesson()), "--guess-runs", "0", llm=llm)
    assert code == 0 and llm.guess_prompts == []
    assert "Q1?" in review_text(out)


@pytest.mark.parametrize("inside", ["", "apps/worker/quiz-review-test", "specs/quiz-review-test"])
def test_an_output_folder_inside_the_repository_is_refused(tmp_path, inside, capsys):
    target = REPOSITORY / inside
    code = main(["--input", str(export(tmp_path, lesson())), "--out", str(target)], llm=FakeQuizLlm())
    assert code == 2
    assert "outside the repository" in capsys.readouterr().err
    assert not (REPOSITORY / "apps/worker/quiz-review-test").exists()
    assert not (REPOSITORY / "specs/quiz-review-test").exists()


def test_a_link_into_the_repository_is_refused_too(tmp_path):
    link = tmp_path / "link"
    link.symlink_to(REPOSITORY / "apps/worker", target_is_directory=True)
    llm = FakeQuizLlm()
    out = link / "quiz-review-test"
    try:
        assert main(["--input", str(export(tmp_path, lesson())), "--out", str(out)], llm=llm) == 2
        assert llm.token_limits == [] and not out.exists()
    finally:
        shutil.rmtree(out, ignore_errors=True)


@pytest.mark.parametrize("content", ["not json secret-lantern", '{"lessons": [{"id": "secret-lantern"}]}'])
def test_an_invalid_export_stops_without_showing_its_content(tmp_path, content, capsys):
    path = tmp_path / "export.json"
    path.write_text(content, encoding="utf-8")
    code, out = run(tmp_path, path)
    assert code == 2
    assert not out.exists()
    printed = capsys.readouterr()
    assert "secret-lantern" not in printed.out + printed.err


def test_a_broken_model_is_reported(tmp_path, capsys):
    llm = FakeQuizLlm(error=lambda prompt: RuntimeError("secret"))
    code, _ = run(tmp_path, export(tmp_path, lesson()), llm=llm)
    assert code == 1
    assert "the model did not answer" in capsys.readouterr().out


def test_without_a_model_name_in_the_config_it_stops(tmp_path, capsys):
    out = tmp_path / "review"
    path = export(tmp_path, lesson())
    assert main(["--input", str(path), "--out", str(out), "--config-dir", str(tmp_path)]) == 2
    assert "llmModel" in capsys.readouterr().err
