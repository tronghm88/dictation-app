"""Speech-to-text (PRD §7 step 3). `mlx-whisper` runs locally on the M4 GPU (Principle I).

The model name comes from config (`asrModel`); it is chosen by spike T012. `mlx_whisper` is
imported lazily so tests and machines without the `pipeline` extra never load it.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Protocol

LANGUAGE = "en"  # product scope is English only


@dataclass(frozen=True)
class AsrSegment:
    start: float
    end: float
    text: str


class Transcriber(Protocol):
    def transcribe(self, audio_path: Path) -> list[AsrSegment]: ...


class MlxWhisperTranscriber:
    def __init__(self, model: str) -> None:
        self.model = model

    def transcribe(self, audio_path: Path) -> list[AsrSegment]:
        import mlx_whisper  # heavy, Apple Silicon only

        output = mlx_whisper.transcribe(str(audio_path), path_or_hf_repo=self.model, language=LANGUAGE)
        return to_asr_segments(output.get("segments") or [])


def to_asr_segments(raw_segments: list[dict[str, Any]]) -> list[AsrSegment]:
    segments: list[AsrSegment] = []
    for seg in raw_segments:
        text = str(seg.get("text") or "").strip()
        start, end = as_float(seg.get("start")), as_float(seg.get("end"))
        if not text or start is None or end is None:
            continue
        segments.append(AsrSegment(start=max(0.0, start), end=max(start, end), text=text))
    return segments


def as_float(value: Any) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return None if math.isnan(number) else number
