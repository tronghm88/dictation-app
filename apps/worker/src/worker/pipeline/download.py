"""Audio download (PRD §7 step 2): `yt-dlp` then `ffmpeg` to mono 16 kHz WAV.

Steps:
1. `yt-dlp --dump-single-json --skip-download` reads metadata (title, duration, availability,
   `playable_in_embed`). Private or non-embeddable videos fail with `retryable=False`, before
   any audio is downloaded (the app can only play videos through the YouTube IFrame player).
   A video longer than the job's `limits.maxDurationS` fails with code `too_long` here too
   (spec 004 R9).
2. `yt-dlp -f bestaudio -x --audio-format wav` downloads the audio into the job folder.
3. `ffmpeg` converts it to mono 16 kHz.

The audio stays inside `dest_dir`; the runner deletes that folder in a `finally` block (FR-017).
yt-dlp and ffmpeg are external tools (Homebrew), called as subprocesses without a shell.
"""

from __future__ import annotations

import json
import logging
import re
import subprocess
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

from worker.pipeline.errors import FailCode, PipelineError
from worker.pipeline.scrub import scrub_paths
from worker.pipeline.youtube_limit import is_youtube_limited

YOUTUBE_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")

# yt-dlp `availability` values that will not change by retrying, with their code (spec 006)
NON_RETRYABLE_AVAILABILITY: dict[str, FailCode] = {
    "private": "video_unavailable",
    "needs_auth": "video_unavailable",
    "premium_only": "members_only",
    "subscriber_only": "members_only",
}

# yt-dlp error messages for videos that will not become available by retrying, with the code
# sent to the api (spec 006 T057). YouTube limit texts are in `youtube_limit.py` (retryable).
NON_RETRYABLE_MESSAGES: tuple[tuple[re.Pattern[str], FailCode], ...] = (
    (re.compile(r"private video", re.I), "video_unavailable"),
    (re.compile(r"video unavailable", re.I), "video_unavailable"),
    (re.compile(r"has been removed", re.I), "video_unavailable"),
    (re.compile(r"members[- ]only", re.I), "members_only"),
    (re.compile(r"confirm your age", re.I), "age_restricted"),
    (
        re.compile(r"embedding .*disabled|playback on other websites has been disabled", re.I),
        "not_embeddable",
    ),
    (re.compile(r"not (made this video )?available in your country", re.I), "geo_blocked"),
)


def lasting_failure_code(stderr: str | None) -> FailCode | None:
    """The code of a failure that will not pass on a new try, or None."""
    for pattern, code in NON_RETRYABLE_MESSAGES:
        if pattern.search(stderr or ""):
            return code
    return None


MAX_ERROR_DETAIL = 500
MAX_LOGGED_STDERR = 4000

log = logging.getLogger(__name__)


@dataclass(frozen=True)
class DownloadedAudio:
    path: Path
    title: str | None
    duration_s: float | None


class Downloader(Protocol):
    def download(
        self,
        youtube_id: str,
        dest_dir: Path,
        *,
        max_duration_s: float | None = None,
        on_stage: Callable[[str], None] | None = None,
    ) -> DownloadedAudio: ...


def check_length(duration_s: float | None, max_duration_s: float | None) -> None:
    """Final `too_long` failure when the length is known and over the limit (spec 004 R9).
    An unknown length is let through."""
    if max_duration_s is None or duration_s is None or duration_s <= max_duration_s:
        return
    raise PipelineError(
        f"too long ({_minutes(duration_s)} min, max {_minutes(max_duration_s)} min)",
        retryable=False,
        code="too_long",
    )


def _minutes(seconds: float) -> str:
    return f"{seconds / 60:.0f}" if seconds >= 60 else f"{seconds / 60:.1f}"


CommandRunner = Callable[[Sequence[str], float], subprocess.CompletedProcess[str]]


def run_command(args: Sequence[str], timeout: float) -> subprocess.CompletedProcess[str]:
    return subprocess.run(list(args), capture_output=True, text=True, timeout=timeout, check=False)


def validate_youtube_id(youtube_id: object) -> str:
    if not isinstance(youtube_id, str) or not YOUTUBE_ID.fullmatch(youtube_id):
        raise PipelineError("invalid YouTube video ID in the job payload", retryable=False)
    return youtube_id


class YtDlpDownloader:
    def __init__(
        self,
        yt_dlp: str = "yt-dlp",
        ffmpeg: str = "ffmpeg",
        timeout_s: float = 1800.0,
        runner: CommandRunner = run_command,
    ) -> None:
        self.yt_dlp = yt_dlp
        self.ffmpeg = ffmpeg
        self.timeout_s = timeout_s
        self._run = runner

    def download(
        self,
        youtube_id: str,
        dest_dir: Path,
        *,
        max_duration_s: float | None = None,
        on_stage: Callable[[str], None] | None = None,
    ) -> DownloadedAudio:
        """Metadata first (no audio): availability and length. Over `max_duration_s` → final
        `too_long` before any download. `on_stage` gets `checking`, then `downloading`."""
        url = f"https://www.youtube.com/watch?v={validate_youtube_id(youtube_id)}"
        if on_stage:
            on_stage("checking")
        title, duration = self._check_metadata(url)
        check_length(duration, max_duration_s)

        if on_stage:
            on_stage("downloading")
        self._call(
            [
                self.yt_dlp,
                "-f",
                "bestaudio",
                "-x",
                "--audio-format",
                "wav",
                "--no-playlist",
                "--no-progress",
                "-o",
                str(dest_dir / "source.%(ext)s"),
                "--",
                url,
            ],
            "yt-dlp download",
        )
        source = dest_dir / "source.wav"
        if not source.exists():
            raise PipelineError("yt-dlp finished but no audio file was written", retryable=True)

        audio = dest_dir / "audio.wav"
        self._call(
            [
                self.ffmpeg,
                "-nostdin",
                "-hide_banner",
                "-loglevel",
                "error",
                "-y",
                "-i",
                str(source),
                "-ac",
                "1",
                "-ar",
                "16000",
                str(audio),
            ],
            "ffmpeg",
        )
        source.unlink(missing_ok=True)
        if not audio.exists():
            raise PipelineError("ffmpeg finished but no audio file was written", retryable=True)
        return DownloadedAudio(path=audio, title=title, duration_s=duration)

    def _check_metadata(self, url: str) -> tuple[str | None, float | None]:
        out = self._call(
            [
                self.yt_dlp,
                "--dump-single-json",
                "--skip-download",
                "--no-playlist",
                "--no-warnings",
                "--",
                url,
            ],
            "yt-dlp metadata",
        )
        try:
            info = json.loads(out.stdout)
        except ValueError as exc:
            raise PipelineError("yt-dlp returned metadata that is not JSON", retryable=True) from exc
        if not isinstance(info, dict):
            raise PipelineError("yt-dlp returned unexpected metadata", retryable=True)
        availability = info.get("availability")
        if isinstance(availability, str) and availability in NON_RETRYABLE_AVAILABILITY:
            raise PipelineError(
                f"video is not public ({availability})",
                retryable=False,
                code=NON_RETRYABLE_AVAILABILITY[availability],
            )
        if info.get("playable_in_embed") is False:
            raise PipelineError(
                "video cannot be embedded on other websites", retryable=False, code="not_embeddable"
            )
        title = info.get("title")
        duration = info.get("duration")
        return (
            title[:300] if isinstance(title, str) and title else None,
            float(duration) if isinstance(duration, int | float) and duration >= 0 else None,
        )

    def _call(self, args: list[str], step: str) -> subprocess.CompletedProcess[str]:
        try:
            result = self._run(args, self.timeout_s)
        except FileNotFoundError as exc:
            raise PipelineError(f"{step}: program not found ({args[0]})", retryable=True) from exc
        except subprocess.TimeoutExpired as exc:
            raise PipelineError(f"{step}: timed out after {self.timeout_s:.0f} s", retryable=True) from exc
        if result.returncode != 0:
            # The full text stays in the local log; the error (sent to the api as `lastError`)
            # has no local paths (work folder, the operator's user name).
            log.debug("%s stderr: %s", step, (result.stderr or "")[-MAX_LOGGED_STDERR:])
            raise command_error(step, result.stderr, args)
        return result


def command_error(step: str, stderr: str | None, args: Sequence[str]) -> PipelineError:
    """The error for a failed yt-dlp call: `youtube_limited` (retryable), a lasting code
    (final), or a plain retryable error."""
    detail = f"{step} failed: {_last_error_line(stderr, args)}"
    if is_youtube_limited(stderr):
        return PipelineError(detail, retryable=True, code="youtube_limited")
    code = lasting_failure_code(stderr)
    if code is not None:
        return PipelineError(detail, retryable=False, code=code)
    return PipelineError(detail, retryable=True)


def _last_error_line(stderr: str | None, args: Sequence[str] = ()) -> str:
    lines = [line.strip() for line in (stderr or "").splitlines() if line.strip()]
    errors = [line for line in lines if line.startswith("ERROR")]
    line = (errors or lines or ["no error message"])[-1]
    return scrub_paths(line, args)[:MAX_ERROR_DETAIL]
