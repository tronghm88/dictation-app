"""002 T026: ffprobe / ffmpeg calls with a fake command runner (no tools needed)."""

from __future__ import annotations

import json
import logging
import subprocess
from pathlib import Path

import pytest

from worker.pipeline.convert import FfmpegConverter
from worker.pipeline.errors import PipelineError
from worker.pipeline.scrub import scrub_paths


class FakeTools:
    def __init__(self, probe: dict | str | None = None, fail: tuple[int, str] | None = None) -> None:
        self.probe = (
            probe
            if probe is not None
            else {"streams": [{"codec_type": "audio"}], "format": {"duration": "192.5"}}
        )
        self.fail = fail
        self.calls: list[list[str]] = []

    def __call__(self, args, timeout):
        assert isinstance(args, list | tuple)  # an argument list, never a shell string
        args = list(args)
        self.calls.append(args)
        if self.fail:
            return subprocess.CompletedProcess(args, self.fail[0], "", self.fail[1])
        if args[0] == "ffprobe":
            out = self.probe if isinstance(self.probe, str) else json.dumps(self.probe)
            return subprocess.CompletedProcess(args, 0, out, "")
        Path(args[-1]).write_bytes(b"converted")
        return subprocess.CompletedProcess(args, 0, "", "")


@pytest.fixture
def source(tmp_path: Path) -> Path:
    path = tmp_path / "in" / "Episode 04 - At the Airport.mp3"
    path.parent.mkdir()
    path.write_bytes(b"ID3 original")
    return path


def test_probe_duration_parses_ffprobe_json(source):
    tools = FakeTools()
    assert FfmpegConverter(runner=tools).probe_duration(source) == pytest.approx(192.5)
    args = tools.calls[0]
    assert args[0] == "ffprobe"
    assert args[args.index("-of") + 1] == "json"
    assert args[-1] == str(source.resolve())


@pytest.mark.parametrize(
    "probe",
    [
        {"streams": [], "format": {"duration": "10"}},  # no audio stream (an image, a text file)
        {"streams": [{"codec_type": "audio"}], "format": {}},
        {"streams": [{"codec_type": "audio"}], "format": {"duration": "N/A"}},
        "not json",
    ],
)
def test_probe_without_audio_is_not_audio(source, probe):
    with pytest.raises(PipelineError) as err:
        FfmpegConverter(runner=FakeTools(probe=probe)).probe_duration(source)
    assert err.value.retryable is False
    assert err.value.code == "not_audio"


def test_to_asr_wav_builds_mono_16k_args_in_the_work_folder(source, tmp_path):
    tools = FakeTools()
    work = tmp_path / "work"
    work.mkdir()
    out = FfmpegConverter("/opt/ffmpeg", runner=tools).to_asr_wav(source, work)
    assert out.parent == work and out.exists()
    args = tools.calls[0]
    assert args[0] == "/opt/ffmpeg"
    assert args[args.index("-i") + 1] == str(source.resolve())
    assert args[args.index("-ac") + 1] == "1" and args[args.index("-ar") + 1] == "16000"
    assert args[-1] == str(out.resolve())


@pytest.mark.parametrize("kbps, channels", [(64, 1), (96, 2)])
def test_to_playback_m4a_builds_aac_faststart_args(source, tmp_path, kbps, channels):
    tools = FakeTools()
    out = FfmpegConverter(runner=tools, bitrate_kbps=kbps, channels=channels).to_playback_m4a(
        source, tmp_path
    )
    assert out == tmp_path / "playback.m4a" and out.exists()
    args = tools.calls[0]
    joined = " ".join(args)
    assert f"-c:a aac -b:a {kbps}k -ac {channels} -movflags +faststart" in joined
    assert "-vn" in args  # cover art is dropped
    assert args[-1] == str(out.resolve())


def test_original_file_is_not_changed(source, tmp_path):
    before = (source.read_bytes(), source.stat().st_mtime_ns)
    converter = FfmpegConverter(runner=FakeTools())
    converter.probe_duration(source)
    converter.to_asr_wav(source, tmp_path)
    converter.to_playback_m4a(source, tmp_path)
    assert (source.read_bytes(), source.stat().st_mtime_ns) == before


def test_non_zero_exit_gives_a_short_reason(source, tmp_path):
    stderr = "line one\n" + "x" * 1000 + "\n"
    tools = FakeTools(fail=(1, stderr))
    with pytest.raises(PipelineError) as err:
        FfmpegConverter(runner=tools).to_playback_m4a(source, tmp_path)
    assert err.value.retryable is False
    assert len(str(err.value)) < 300
    assert str(err.value).startswith("ffmpeg (playback m4a) failed: xxx")


def test_ffprobe_failure_is_not_audio(source):
    with pytest.raises(PipelineError) as err:
        FfmpegConverter(
            runner=FakeTools(fail=(1, "Invalid data found when processing input"))
        ).probe_duration(source)
    assert err.value.code == "not_audio"
    assert "Invalid data found" in str(err.value)


def test_missing_tool_and_timeout_are_retryable(source, tmp_path):
    def missing(args, timeout):
        raise FileNotFoundError(args[0])

    def slow(args, timeout):
        raise subprocess.TimeoutExpired(args, timeout)

    for runner in (missing, slow):
        with pytest.raises(PipelineError) as err:
            FfmpegConverter(runner=runner).to_asr_wav(source, tmp_path)
        assert err.value.retryable is True


def test_no_output_file_is_an_error(source, tmp_path):
    def silent(args, timeout):
        return subprocess.CompletedProcess(list(args), 0, "", "")

    with pytest.raises(PipelineError):
        FfmpegConverter(runner=silent).to_asr_wav(source, tmp_path)


def test_error_text_has_no_local_paths(source, tmp_path, caplog):
    """Security review L2: the reason is sent to the api and shown to the learner as `lastError`;
    it must not show the work folder or the operator's user name. The full text stays in the
    local log."""
    work = tmp_path / "Users" / "operator" / "dictation-job-abc"
    work.mkdir(parents=True)
    src = str(source.resolve())
    stderr = f"Input #0, mp3, from '{src}':\n{src}: Invalid data found when processing input\n"
    tools = FakeTools(fail=(1, stderr))
    with (
        caplog.at_level(logging.DEBUG, logger="worker.pipeline.convert"),
        pytest.raises(PipelineError) as err,
    ):
        FfmpegConverter(runner=tools).to_playback_m4a(source, work)
    reason = str(err.value)
    assert reason == "ffmpeg (playback m4a) failed: <file>: Invalid data found when processing input"
    assert str(tmp_path) not in reason and "operator" not in reason
    assert src in caplog.text  # the full stderr is only in the local log

    out = str((work / "playback.m4a").resolve())
    tools = FakeTools(fail=(1, f"{out}: Permission denied\n"))
    with pytest.raises(PipelineError) as err:
        FfmpegConverter(runner=tools).to_playback_m4a(source, work)
    assert str(err.value) == "ffmpeg (playback m4a) failed: <file>: Permission denied"


def test_scrub_paths_replaces_any_absolute_path():
    text = "Error opening /Users/alice/Library/x/asr.wav for audio/mp4 at 1/2"
    assert scrub_paths(text) == "Error opening <file> for audio/mp4 at 1/2"
    folder = "/Users/alice/My Music"
    args = ["ffprobe", "-i", f"{folder}/a b.mp3"]
    text = f"{folder}/a b.mp3: bad; {folder}/other: x"
    assert scrub_paths(text, args) == "<file>: bad; <file>/other: x"


def test_missing_tool_names_only_the_program(source, tmp_path):
    def missing(args, timeout):
        raise FileNotFoundError(args[0])

    with pytest.raises(PipelineError) as err:
        FfmpegConverter("/Users/alice/bin/ffmpeg", runner=missing).to_asr_wav(source, tmp_path)
    assert "alice" not in str(err.value)
    assert "(ffmpeg)" in str(err.value)
