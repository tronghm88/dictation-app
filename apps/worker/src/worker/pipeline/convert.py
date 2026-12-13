"""Audio file checks and conversions with ffprobe / ffmpeg (spec 002 R1, R4).

- `probe_duration`: the length of an audio file in seconds (`ffprobe`, JSON output).
- `to_asr_wav`: mono 16 kHz WAV for speech recognition.
- `to_playback_m4a`: the playback copy, AAC-LC in M4A with `+faststart` (bitrate and channels
  from config), so browsers seek exactly (spike T002).

The original file is only read, never changed (FR-024c). Outputs go into the given work folder,
which the caller deletes in a `finally` block. ffmpeg and ffprobe are external tools
(Homebrew), called as subprocesses without a shell, like `YtDlpDownloader`.
"""

from __future__ import annotations

import json
import logging
import math
import os
import re
import subprocess
from collections.abc import Sequence
from pathlib import Path
from typing import Protocol

from worker.pipeline.download import CommandRunner, run_command
from worker.pipeline.errors import FailCode, PipelineError

ASR_WAV = "asr.wav"
PLAYBACK_M4A = "playback.m4a"
MAX_REASON = 200
# Shown instead of a local path in error text that leaves the worker (security review L2).
PATH_PLACEHOLDER = "<file>"
# Any absolute path left after the known ones are replaced (it may hold the macOS user name).
_ABSOLUTE_PATH = re.compile(r"(?<![\w.<>/])/[^\s'\":,;()\[\]]+")
MAX_LOGGED_STDERR = 4000

log = logging.getLogger(__name__)


class Converter(Protocol):
    def probe_duration(self, source: Path) -> float: ...

    def to_asr_wav(self, source: Path, work_dir: Path) -> Path: ...

    def to_playback_m4a(self, source: Path, work_dir: Path) -> Path: ...


class FfmpegConverter:
    def __init__(
        self,
        ffmpeg: str = "ffmpeg",
        ffprobe: str = "ffprobe",
        *,
        bitrate_kbps: int = 64,
        channels: int = 1,
        timeout_s: float = 1800.0,
        runner: CommandRunner = run_command,
    ) -> None:
        self.ffmpeg = ffmpeg
        self.ffprobe = ffprobe
        self.bitrate_kbps = bitrate_kbps
        self.channels = channels
        self.timeout_s = timeout_s
        self._run = runner

    def probe_duration(self, source: Path) -> float:
        """Length in seconds. A file ffprobe cannot read, or without an audio stream, raises a
        final `PipelineError` with code `not_audio`."""
        result = self._call(
            [
                self.ffprobe,
                "-v",
                "error",
                "-select_streams",
                "a",
                "-show_entries",
                "format=duration:stream=codec_type",
                "-of",
                "json",
                str(source.resolve()),
            ],
            "ffprobe",
            code="not_audio",
        )
        try:
            info = json.loads(result.stdout)
        except ValueError as exc:
            raise PipelineError(
                "ffprobe returned output that is not JSON", retryable=False, code="not_audio"
            ) from exc
        if not isinstance(info, dict):
            raise PipelineError("ffprobe returned unexpected output", retryable=False, code="not_audio")
        streams = info.get("streams")
        if not isinstance(streams, list) or not streams:
            raise PipelineError("the file has no audio stream", retryable=False, code="not_audio")
        fmt = info.get("format")
        raw = fmt.get("duration") if isinstance(fmt, dict) else None
        try:
            duration = float(raw)  # ffprobe writes it as a string
        except (TypeError, ValueError):
            duration = math.nan
        if math.isnan(duration) or math.isinf(duration) or duration <= 0:
            raise PipelineError("ffprobe found no audio length", retryable=False, code="not_audio")
        return duration

    def to_asr_wav(self, source: Path, work_dir: Path) -> Path:
        out = work_dir / ASR_WAV
        self._convert(source, out, ["-ac", "1", "-ar", "16000"], "ffmpeg (asr wav)")
        return out

    def to_playback_m4a(self, source: Path, work_dir: Path) -> Path:
        out = work_dir / PLAYBACK_M4A
        options = [
            "-c:a",
            "aac",
            "-b:a",
            f"{self.bitrate_kbps}k",
            "-ac",
            str(self.channels),
            "-movflags",
            "+faststart",
        ]
        self._convert(source, out, options, "ffmpeg (playback m4a)")
        return out

    # -- internals --

    def _convert(self, source: Path, out: Path, options: Sequence[str], step: str) -> None:
        args = [
            self.ffmpeg,
            "-nostdin",
            "-hide_banner",
            "-loglevel",
            "error",
            "-y",
            "-i",
            str(source.resolve()),
            "-vn",  # drop cover art: the playback file is audio only
            *options,
            str(out.resolve()),
        ]
        self._call(args, step)
        if not out.exists():
            raise PipelineError(f"{step}: finished but no file was written", retryable=True)

    def _call(
        self, args: list[str], step: str, code: FailCode | None = None
    ) -> subprocess.CompletedProcess[str]:
        try:
            result = self._run(args, self.timeout_s)
        except FileNotFoundError as exc:
            program = Path(args[0]).name
            raise PipelineError(f"{step}: program not found ({program})", retryable=True) from exc
        except subprocess.TimeoutExpired as exc:
            raise PipelineError(f"{step}: timed out after {self.timeout_s:.0f} s", retryable=True) from exc
        if result.returncode != 0:
            # The full text stays in the local log; the error (sent to the api and shown to the
            # learner as `lastError`) has no local paths.
            log.debug("%s stderr: %s", step, (result.stderr or "")[-MAX_LOGGED_STDERR:])
            # A file ffmpeg/ffprobe cannot decode will not decode on a retry either.
            raise PipelineError(
                f"{step} failed: {_short_reason(result.stderr, args)}",
                retryable=False,
                code=code,
            )
        return result


def _short_reason(stderr: str | None, args: Sequence[str] = ()) -> str:
    lines = [line.strip() for line in (stderr or "").splitlines() if line.strip()]
    return scrub_paths(lines[-1] if lines else "no error message", args)[:MAX_REASON]


def scrub_paths(text: str, args: Sequence[str] = ()) -> str:
    """Replaces local paths in `text` with `<file>`: first the absolute paths in `args` (input and
    output file) and their folders (the work folder), longest first, then any other absolute
    path. Known paths go first because they may contain spaces."""
    known: set[str] = set()
    for arg in args[1:]:
        if os.path.isabs(arg):
            known.update({arg, os.path.dirname(arg)})
    for path in sorted((p for p in known if p not in ("", "/")), key=len, reverse=True):
        text = text.replace(path, PATH_PLACEHOLDER)
    return _ABSOLUTE_PATH.sub(PATH_PLACEHOLDER, text)
