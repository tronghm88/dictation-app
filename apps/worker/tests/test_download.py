"""T047: yt-dlp/ffmpeg download with a fake command runner (no network, no tools needed)."""

from __future__ import annotations

import json
import logging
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


def test_too_long_video_fails_from_metadata_without_download(tmp_path):
    """004 T038: the length is read from metadata first; over the limit → final `too_long`."""
    tools = FakeTools(metadata={"title": "A long talk", "duration": 45 * 60})
    with pytest.raises(PipelineError) as err:
        YtDlpDownloader(runner=tools).download(VIDEO, tmp_path, max_duration_s=30 * 60)
    assert err.value.retryable is False
    assert err.value.code == "too_long"
    assert "45 min" in str(err.value) and "max 30 min" in str(err.value)
    assert len(tools.calls) == 1 and "--skip-download" in tools.calls[0]  # metadata only


@pytest.mark.parametrize("duration", [30 * 60, None])
def test_video_within_the_limit_or_of_unknown_length_is_downloaded(tmp_path, duration):
    tools = FakeTools(metadata={"title": "A talk", "duration": duration})
    stages: list[str] = []
    audio = YtDlpDownloader(runner=tools).download(
        VIDEO, tmp_path, max_duration_s=30 * 60, on_stage=stages.append
    )
    assert audio.path.exists()
    assert len(tools.calls) == 3
    assert stages == ["checking", "downloading"]


def test_ffmpeg_failure_is_retryable(tmp_path):
    tools = FakeTools(fail={"ffmpeg": (1, "Invalid data found when processing input")})
    with pytest.raises(PipelineError) as err:
        YtDlpDownloader(runner=tools).download(VIDEO, tmp_path)
    assert err.value.retryable is True


def test_error_text_has_no_local_paths(tmp_path, caplog):
    """Security review L2: the error sent to the api has no work folder or user name; the full
    yt-dlp text is only in the local DEBUG log."""
    work = tmp_path / "operator" / "job 1"
    work.mkdir(parents=True)
    stderr = (
        "WARNING: something\n"
        f"ERROR: unable to open for writing: {work}/source.wav: Permission denied "
        "(cache /Users/operator/Library/Caches/yt-dlp)\n"
    )
    tools = FakeTools(fail={"download": (1, stderr)})
    with (
        caplog.at_level(logging.DEBUG, logger="worker.pipeline.download"),
        pytest.raises(PipelineError) as err,
    ):
        YtDlpDownloader(runner=tools).download(VIDEO, work)
    reason = str(err.value)
    assert reason == (
        "yt-dlp download failed: ERROR: unable to open for writing: <file>/source.wav: "
        "Permission denied (cache <file>)"
    )
    assert str(tmp_path) not in reason and "operator" not in reason
    assert f"{work}/source.wav" in caplog.text  # the full stderr is only in the local log


# ---- 006 T057: codes for the lasting failures ----------------------------------------------


@pytest.mark.parametrize(
    "stderr, code",
    [
        ("ERROR: [youtube] x: Private video. Sign in if you've been granted access", "video_unavailable"),
        ("ERROR: [youtube] x: Video unavailable", "video_unavailable"),
        ("ERROR: [youtube] x: This video has been removed by the uploader", "video_unavailable"),
        ("ERROR: [youtube] x: Join this channel to get access to members-only content", "members_only"),
        (
            "ERROR: [youtube] x: Sign in to confirm your age. This video may be inappropriate",
            "age_restricted",
        ),
        (
            "ERROR: [youtube] x: Playback on other websites has been disabled by the video owner",
            "not_embeddable",
        ),
        ("ERROR: [youtube] x: The uploader has not made this video available in your country", "geo_blocked"),
    ],
)
def test_lasting_failures_have_a_code(tmp_path, stderr, code):
    tools = FakeTools(fail={"meta": (1, stderr)})
    with pytest.raises(PipelineError) as err:
        YtDlpDownloader(runner=tools).download(VIDEO, tmp_path)
    assert err.value.retryable is False
    assert err.value.code == code


@pytest.mark.parametrize(
    "metadata, code",
    [
        ({"title": "t", "duration": 60, "availability": "private"}, "video_unavailable"),
        ({"title": "t", "duration": 60, "availability": "needs_auth"}, "video_unavailable"),
        ({"title": "t", "duration": 60, "availability": "subscriber_only"}, "members_only"),
        ({"title": "t", "duration": 60, "availability": "premium_only"}, "members_only"),
        ({"title": "t", "duration": 60, "playable_in_embed": False}, "not_embeddable"),
    ],
)
def test_metadata_failures_have_a_code(tmp_path, metadata, code):
    with pytest.raises(PipelineError) as err:
        YtDlpDownloader(runner=FakeTools(metadata=metadata)).download(VIDEO, tmp_path)
    assert err.value.code == code


def test_a_temporary_failure_has_no_code(tmp_path):
    tools = FakeTools(fail={"download": (1, "ERROR: unable to download video data: timed out")})
    with pytest.raises(PipelineError) as err:
        YtDlpDownloader(runner=tools).download(VIDEO, tmp_path)
    assert err.value.retryable is True and err.value.code is None
