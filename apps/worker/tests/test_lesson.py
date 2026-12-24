"""002 T007: `build_lesson()` gives the same `TranscribeResult` as `Runner._build_result` did
before the refactor (T019), for the fake steps of test_run_once.py."""

from __future__ import annotations

import math
from dataclasses import replace
from pathlib import Path

import pytest
from quiz_fakes import settings as quiz_settings
from test_run_once import LEVEL_ANSWER, LEVEL_ON, Harness, job

from worker.config import WorkerConfig, job_settings
from worker.lesson import PIPELINE_VERSION, PipelineSteps, build_lesson
from worker.models.ingest import LevelEstimateSettings
from worker.pipeline.align import RawWord
from worker.pipeline.errors import PipelineError

# Result posted by the pre-refactor `Runner._build_result` (commit 5191b46) for `job()` with
# the default fakes; pipelineVersion is checked separately.
EXPECTED = {
    "title": "Title dQw4w9WgXcQ",
    "durationS": 10.0,
    "words": [
        {"w": "Hello", "start": 0.0, "end": 0.4, "score": 0.9},
        {"w": "there.", "start": 0.5, "end": 0.9, "score": 0.2},
        {"w": "I", "start": 1.0, "end": 1.1, "score": 0.9},
        {"w": "am", "start": 1.2, "end": 1.4, "score": 0.9},
        {"w": "20", "start": 1.4, "end": 2.0, "score": 0.0, "interpolated": True},
        {"w": "years", "start": 2.0, "end": 2.4, "score": 0.9},
        {"w": "old.", "start": 2.5, "end": 3.0, "score": 0.9},
    ],
    "segments": [
        {
            "idx": 0,
            "start": 0.0,
            "end": 0.9,
            "text": "Hello there.",
            "translationVi": "dịch",
            "wordFrom": 0,
            "wordTo": 1,
            "speechRate": 2.22,
            "lowConfidenceWordIdx": [1],
            "properNouns": ["Hello"],
        },
        {
            "idx": 1,
            "start": 1.0,
            "end": 3.0,
            "text": "I am 20 years old.",
            "translationVi": "dịch",
            "wordFrom": 2,
            "wordTo": 6,
            "speechRate": 2.5,
            "lowConfidenceWordIdx": [],
            "properNouns": [],
        },
    ],
    "vocabItems": [
        {
            "segmentIdx": 1,
            "type": "collocation",
            "text": "years old",
            "lemma": "years old",
            "wordFrom": 3,
            "wordTo": 4,
            "pos": "ADJ",
            "meaningEn": "of a given age",
            "meaningVi": "tuổi",
            "cefr": "A1",
        }
    ],
}


class NoDownloader:
    def download(self, youtube_id: str, dest_dir: Path):
        raise AssertionError("build_lesson must not download")


def lesson_steps(h: Harness) -> PipelineSteps:
    """The harness fakes, with a downloader that fails the test if it is called."""
    return PipelineSteps(
        downloader=NoDownloader(),
        transcriber=h.steps.transcriber,
        aligner=h.steps.aligner,
        ner=h.steps.ner,
        llm=h.steps.llm,
        analyzer=h.steps.analyzer,
        zipf=h.steps.zipf,
        phrases=h.steps.phrases,
    )


def run_build_lesson(tmp_path: Path, h: Harness, config: WorkerConfig, log_prefix: str = "job x"):
    audio = tmp_path / "audio.wav"
    audio.write_bytes(b"RIFF fake audio")
    seg, asr, _ = job_settings(config, None)
    return build_lesson(audio, 10.0, "Title dQw4w9WgXcQ", seg, asr, lesson_steps(h), config, log_prefix)


def dump(result) -> dict:
    return result.model_dump(mode="json", exclude_unset=True)


def test_build_lesson_gives_the_pre_refactor_result(tmp_path):
    h = Harness(tmp_path)
    result = run_build_lesson(tmp_path, h, h.config)
    data = dump(result)
    assert data.pop("pipelineVersion") == PIPELINE_VERSION
    assert data == EXPECTED


def test_build_lesson_equals_the_result_the_runner_posts(tmp_path):
    h = Harness(tmp_path / "runner")
    h.runner().run_once()
    (_, posted) = h.client.results[0]

    direct = run_build_lesson(tmp_path, Harness(tmp_path / "direct"), h.config)
    assert dump(direct) == dump(posted)


def test_payload_settings_reach_build_lesson_like_in_the_runner(tmp_path):
    # a job config with maxWords 3 cuts "I am 20 years old." in the runner; build_lesson with the
    # same settings must cut it the same way
    config = {"segmentation": {"maxWords": 3}}
    h = Harness(tmp_path / "runner", jobs=[job(config=config)])
    h.runner().run_once()
    (_, posted) = h.client.results[0]

    direct_h = Harness(tmp_path / "direct")
    seg, asr, fallback = job_settings(direct_h.config, config)
    assert not fallback
    audio = tmp_path / "audio.wav"
    audio.write_bytes(b"RIFF fake audio")
    direct = build_lesson(
        audio, 10.0, "Title dQw4w9WgXcQ", seg, asr, lesson_steps(direct_h), direct_h.config, "job x"
    )
    assert dump(direct) == dump(posted)
    assert len(direct.segments) > len(EXPECTED["segments"])


def test_no_speech_is_a_final_pipeline_error(tmp_path):
    h = Harness(tmp_path, words=[])
    with pytest.raises(PipelineError) as err:
        run_build_lesson(tmp_path, h, h.config)
    assert err.value.retryable is False


def test_log_lines_start_with_the_given_prefix(tmp_path, caplog):
    words = [
        RawWord("Hello", 0.0, 0.4, 0.9),
        RawWord("there.", 0.5, 0.9, 0.9),
        RawWord("I", 0.92, 1.1, 0.9),
        RawWord("am", 1.2, 1.4, 0.9),
        RawWord("fine.", 1.5, 2.0, 0.9),
    ]
    h = Harness(tmp_path, words=words)
    with caplog.at_level("INFO", logger="worker.lesson"):
        run_build_lesson(tmp_path, h, h.config, log_prefix="file Episode 12.mp3")
    messages = [r.getMessage() for r in caplog.records if r.name == "worker.lesson"]
    assert messages and all(m.startswith("file Episode 12.mp3: ") for m in messages)
    assert any("sentence boundaries are tight" in m for m in messages)


# ---- end trim (pipeline/boundary.py) -------------------------------------------------------

SR = 16000
# "there." is stretched by alignment to the start of "I" (1.0): no silence at the boundary
STRETCHED = [
    RawWord("Hello", 0.0, 0.4, 0.9),
    RawWord("there.", 0.5, 1.0, 0.9),
    RawWord("I", 1.0, 1.1, 0.9),
    RawWord("am", 1.2, 1.4, 0.9),
    RawWord("fine.", 1.5, 2.0, 0.9),
]


def audio_with_pause(pause_from: float, pause_to: float, total: float = 2.5) -> list[float]:
    """A loud tone everywhere except silence from `pause_from` to `pause_to`."""
    out = []
    for i in range(round(total * SR)):
        t = i / SR
        out.append(0.0 if pause_from <= t < pause_to else 0.5 * math.sin(2 * math.pi * 220 * t))
    return out


def steps_with_samples(h: Harness, loader) -> PipelineSteps:
    return replace(lesson_steps(h), samples=loader)


def build(tmp_path: Path, h: Harness, steps: PipelineSteps, config: WorkerConfig | None = None):
    config = config or h.config
    audio = tmp_path / "audio.wav"
    audio.write_bytes(b"RIFF fake audio")
    seg, asr, _ = job_settings(config, None)
    return build_lesson(audio, 10.0, "Title", seg, asr, steps, config, "job x")


def test_the_pause_at_the_end_of_a_tight_sentence_is_cut(tmp_path):
    h = Harness(tmp_path, words=STRETCHED)
    calls: list[Path] = []

    def loader(path: Path):
        calls.append(path)
        return audio_with_pause(0.8, 1.0)

    result = build(tmp_path, h, steps_with_samples(h, loader))
    assert calls == [tmp_path / "audio.wav"]
    first = result.segments[0]
    assert first.text == "Hello there."
    assert math.isclose(first.end, 0.84, abs_tol=0.011)
    assert result.words[1].end == first.end
    assert result.segments[1].start == 1.0
    assert result.words[2].start == 1.0


def test_no_loader_keeps_the_aligned_end(tmp_path):
    h = Harness(tmp_path, words=STRETCHED)
    result = build(tmp_path, h, lesson_steps(h))
    assert result.segments[0].end == 1.0


def test_end_trim_max_gap_zero_turns_it_off(tmp_path):
    h = Harness(tmp_path, words=STRETCHED)
    config = h.config.model_copy(
        update={"segmentation": h.config.segmentation.model_copy(update={"endTrimMaxGapS": 0.0})}
    )

    def loader(path: Path):
        raise AssertionError("the audio must not be read when the trim is off")

    result = build(tmp_path, h, steps_with_samples(h, loader), config)
    assert result.segments[0].end == 1.0


def test_a_loader_error_keeps_the_aligned_end_and_the_lesson(tmp_path, caplog):
    h = Harness(tmp_path, words=STRETCHED)

    def loader(path: Path):
        raise RuntimeError("ffmpeg failed on /secret/path")

    with caplog.at_level("WARNING", logger="worker.lesson"):
        result = build(tmp_path, h, steps_with_samples(h, loader))
    assert result.segments[0].end == 1.0
    messages = [r.getMessage() for r in caplog.records if r.name == "worker.lesson"]
    assert any("sentence ends not trimmed: RuntimeError" in m for m in messages)
    # Only the error type is logged, never its message (it can hold a local path)
    assert not any("/secret/path" in m for m in messages)


# ---- listening quiz (spec 007, T020) --------------------------------------------------------


def with_quiz(tmp_path: Path, h: Harness, quiz, duration_s: float = 300.0, level=None):
    audio = tmp_path / "audio.wav"
    audio.write_bytes(b"RIFF fake audio")
    seg, asr, _ = job_settings(h.config, None)
    stages: list[str] = []
    result = build_lesson(
        audio,
        duration_s,
        "Title",
        seg,
        asr,
        lesson_steps(h),
        h.config,
        "job x",
        on_stage=stages.append,
        level=level,
        quiz=quiz,
    )
    return result, stages


@pytest.mark.parametrize("quiz", [None, quiz_settings(enabled=False)])
def test_without_quiz_settings_the_lesson_is_as_before(tmp_path, quiz):
    h = Harness(tmp_path)
    result, stages = with_quiz(tmp_path, h, quiz)
    assert "quiz" not in dump(result)
    assert "writing_quiz" not in stages
    assert h.steps.llm.quiz.token_limits == []


def test_the_quiz_is_written_after_the_level_step_and_for_that_level(tmp_path):
    h = Harness(tmp_path)
    h.steps.llm.level_answer = LEVEL_ANSWER
    level = LevelEstimateSettings.model_validate(LEVEL_ON)
    result, stages = with_quiz(tmp_path, h, quiz_settings(), level=level)
    assert stages[-2:] == ["estimating_level", "writing_quiz"]
    assert result.quiz.level.root == "A2"
    assert len(result.quiz.questions) == 5  # 6 for this length, one fewer for A2
    assert dump(result)["quiz"]["questions"][0]["evidence"]


def test_without_an_estimate_the_quiz_is_written_for_b1(tmp_path):
    h = Harness(tmp_path)
    result, _ = with_quiz(tmp_path, h, quiz_settings())
    assert result.quiz.level.root == "B1"
    assert len(result.quiz.questions) == 6


def test_a_short_lesson_carries_an_empty_quiz(tmp_path):
    h = Harness(tmp_path)
    result, _ = with_quiz(tmp_path, h, quiz_settings(), duration_s=10.0)
    assert dump(result)["quiz"]["questions"] == []


def test_a_broken_model_leaves_the_quiz_out_so_it_is_made_later(tmp_path):
    h = Harness(tmp_path)
    h.steps.llm.quiz.error = lambda prompt: RuntimeError("boom")
    result, _ = with_quiz(tmp_path, h, quiz_settings())
    assert "quiz" not in dump(result)
    assert len(result.segments) == len(EXPECTED["segments"])


def test_an_unexpected_quiz_error_never_fails_the_lesson(tmp_path, monkeypatch, caplog):
    def broken(*args, **kwargs):
        raise ValueError("secret line")

    monkeypatch.setattr("worker.lesson.build_quiz_report", broken)
    caplog.set_level("DEBUG")
    h = Harness(tmp_path)
    result, _ = with_quiz(tmp_path, h, quiz_settings())
    assert "quiz" not in dump(result)
    assert "secret line" not in caplog.text
