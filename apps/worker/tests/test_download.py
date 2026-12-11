"""T047: yt-dlp/ffmpeg download with a fake command runner (no network, no tools needed)."""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

import pytest

from worker.pipeline.download import YtDlpDownloader
from worker.pipeline.errors import PipelineError

VIDEO = "dQw4w9WgXcQ"


class FakeTools:
    def __init__(self, metadata: dict | None = None, fail: dict[str, tuple[int, str]] | None = None) -> None:
        self.metadata = metadata if metadata is not None else {"title": "A talk", "duration": 600}
        self.fail = fail or {}
        self.calls: list[list[str]] = []

    def __call__(self, args, timeout):
        args = list(args)
        self.calls.append(args)
        step = "meta" if "--dump-single-json" in args else "download" if args[0] == "yt-dlp" else "ffmpeg"
        if step in self.fail:
            code, stderr = self.fail[step]
            return subprocess.CompletedProcess(args, code, "", stderr)
        if step == "meta":
            return subprocess.CompletedProcess(args, 0, json.dumps(self.metadata), "")
        if step == "download":
            template = Path(args[args.index("-o") + 1])
            template.with_name("source.wav").write_bytes(b"wav")
        else:
            Path(args[-1]).write_bytes(b"mono16k")
        return subprocess.CompletedProcess(args, 0, "", "")


def test_downloads_and_converts_to_mono_16k(tmp_path):
    tools = FakeTools()
    audio = YtDlpDownloader(runner=tools).download(VIDEO, tmp_path)
    assert audio.path == tmp_path / "audio.wav" and audio.path.exists()
    assert not (tmp_path / "source.wav").exists()
    assert (audio.title, audio.duration_s) == ("A talk", 600.0)
    download, ffmpeg = tools.calls[1], tools.calls[2]
    assert download[:6] == ["yt-dlp", "-f", "bestaudio", "-x", "--audio-format", "wav"]
    assert download[-2:] == ["--", f"https://www.youtube.com/watch?v={VIDEO}"]
    assert ffmpeg[ffmpeg.index("-ac") + 1] == "1" and ffmpeg[ffmpeg.index("-ar") + 1] == "16000"


@pytest.mark.parametrize("bad_id", ["", "short", "../../etc/pw", "dQw4w9WgXcQ; rm", None, 123])
def test_invalid_id_is_rejected_before_any_command(tmp_path, bad_id):
    tools = FakeTools()
    with pytest.raises(PipelineError) as err:
        YtDlpDownloader(runner=tools).download(bad_id, tmp_path)
    assert err.value.retryable is False
    assert tools.calls == []


@pytest.mark.parametrize(
    "metadata",
    [
        {"title": "x", "availability": "private"},
        {"title": "x", "availability": "needs_auth"},
        {"title": "x", "playable_in_embed": False},
    ],
)
def test_private_or_not_embeddable_is_non_retryable_and_not_downloaded(tmp_path, metadata):
    tools = FakeTools(metadata=metadata)
    with pytest.raises(PipelineError) as err:
        YtDlpDownloader(runner=tools).download(VIDEO, tmp_path)
    assert err.value.retryable is False
    assert len(tools.calls) == 1  # metadata only


@pytest.mark.parametrize(
    "stderr, retryable",
    [
        ("ERROR: [youtube] x: Private video. Sign in if you've been granted access", False),
        ("ERROR: [youtube] x: Video unavailable", False),
        ("ERROR: [youtube] x: Sign in to confirm your age", False),
        ("ERROR: [youtube] x: Sign in to confirm you're not a bot", True),
        ("ERROR: unable to download webpage: HTTP Error 503", True),
    ],
)
def test_yt_dlp_errors_map_to_retryable(tmp_path, stderr, retryable):
    tools = FakeTools(fail={"meta": (1, "WARNING: something\n" + stderr)})
    with pytest.raises(PipelineError) as err:
        YtDlpDownloader(runner=tools).download(VIDEO, tmp_path)
    assert err.value.retryable is retryable
    assert stderr[:40] in str(err.value)


def test_missing_tool_and_timeout_are_retryable(tmp_path):
    def missing(args, timeout):
        raise FileNotFoundError(args[0])

    def slow(args, timeout):
        raise subprocess.TimeoutExpired(args, timeout)

    for runner in (missing, slow):
        with pytest.raises(PipelineError) as err:
            YtDlpDownloader(runner=runner).download(VIDEO, tmp_path)
        assert err.value.retryable is True


def test_ffmpeg_failure_is_retryable(tmp_path):
    tools = FakeTools(fail={"ffmpeg": (1, "Invalid data found when processing input")})
    with pytest.raises(PipelineError) as err:
        YtDlpDownloader(runner=tools).download(VIDEO, tmp_path)
    assert err.value.retryable is True
