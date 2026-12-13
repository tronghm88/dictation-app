"""002 T007: `build_lesson()` gives the same `TranscribeResult` as `Runner._build_result` did
before the refactor (T019), for the fake steps of test_run_once.py."""

from __future__ import annotations

from pathlib import Path

import pytest
from test_run_once import Harness, job

from worker.config import WorkerConfig, job_settings
from worker.lesson import PIPELINE_VERSION, PipelineSteps, build_lesson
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
