"""002 T029: language detection before an audio file is transcribed (research R11)."""

from __future__ import annotations

import sys
import types
from pathlib import Path

import pytest

from worker.config import WorkerConfig
from worker.pipeline.errors import PipelineError
from worker.pipeline.transcribe import MlxWhisperTranscriber, check_english


@pytest.fixture
def fake_mlx_whisper(monkeypatch):
    """A stand-in for `mlx_whisper` (Apple Silicon only) that records its calls."""
    calls: list[dict] = []
    state = {"language": "en"}

    def transcribe(audio, **kwargs):
        calls.append({"audio": audio, **kwargs})
        return {"text": "hello", "segments": [], "language": state["language"]}

    module = types.ModuleType("mlx_whisper")
    module.transcribe = transcribe
    audio_module = types.ModuleType("mlx_whisper.audio")
    audio_module.SAMPLE_RATE = 100
    audio_module.load_audio = lambda path: [0.0] * (100 * 120)  # 120 s (a numpy array in real use)
    module.audio = audio_module
    monkeypatch.setitem(sys.modules, "mlx_whisper", module)
    monkeypatch.setitem(sys.modules, "mlx_whisper.audio", audio_module)
    return calls, state


def test_detect_language_returns_the_asr_language_from_the_first_30_s(fake_mlx_whisper, tmp_path):
    calls, state = fake_mlx_whisper
    state["language"] = "vi"
    assert MlxWhisperTranscriber("asr-model").detect_language(tmp_path / "a.wav") == "vi"
    call = calls[0]
    assert call["language"] is None  # no forced language
    assert call["path_or_hf_repo"] == "asr-model"
    assert len(call["audio"]) == 30 * 100  # first 30 s only


def test_detect_language_without_an_answer_is_empty(fake_mlx_whisper, tmp_path):
    _, state = fake_mlx_whisper
    state["language"] = None
    assert MlxWhisperTranscriber("m").detect_language(tmp_path / "a.wav") == ""


class Detector:
    def __init__(self, language: str) -> None:
        self.language = language
        self.calls = 0

    def detect_language(self, audio_path: Path) -> str:
        self.calls += 1
        return self.language


def test_english_passes(tmp_path):
    check_english(Detector("en"), tmp_path / "a.wav")


@pytest.mark.parametrize("language", ["vi", "fr", ""])
def test_non_english_is_a_final_not_english_error(tmp_path, language):
    with pytest.raises(PipelineError) as err:
        check_english(Detector(language), tmp_path / "a.wav")
    assert str(err.value) == "not English"
    assert err.value.retryable is False
    assert err.value.code == "not_english"


def test_the_check_is_skipped_when_audio_language_check_is_false(tmp_path):
    config = WorkerConfig.model_validate({"audioLanguageCheck": False})
    detector = Detector("vi")
    check_english(detector, tmp_path / "a.wav", config.audioLanguageCheck)
    assert detector.calls == 0


def test_audio_language_check_is_on_by_default():
    assert WorkerConfig().audioLanguageCheck is True
