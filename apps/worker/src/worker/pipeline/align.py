"""Word timing (PRD §7 step 4): `whisperx.align()` (wav2vec2, CPU) plus code-only post-processing.

- Words that whisperx cannot align (often numbers) get timings interpolated from their
  neighbours, `score = 0` and `interpolated = true`.
- Low-confidence words (F-17) are the positions inside a sentence whose score is below the
  configured threshold. Interpolated words are not marked: their score says nothing about
  recognition, only that alignment had no timing for them.

`whisperx` is imported lazily; the align model comes from config (`alignModel`, spike T012).
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Protocol

from worker.models.ingest import Word
from worker.pipeline.transcribe import LANGUAGE, AsrSegment, as_float

MAX_WORD_LENGTH = 100  # Word.w maxLength in ingest.schema.json
MAX_LOW_CONFIDENCE = 100  # Segment.lowConfidenceWordIdx maxItems
ALIGN_DEVICE = "cpu"  # PRD §7 step 4: wav2vec2 alignment runs on the CPU


@dataclass(frozen=True)
class RawWord:
    w: str
    start: float | None
    end: float | None
    score: float | None


@dataclass(frozen=True)
class AlignedSegment:
    start: float
    end: float
    words: list[RawWord]


class Aligner(Protocol):
    def align(self, segments: list[AsrSegment], audio_path: Path) -> list[AlignedSegment]: ...


class WhisperxAligner:
    def __init__(self, model: str | None = None) -> None:
        # None lets whisperx pick its default wav2vec2 model for English (verify in T012)
        self.model = model
        self._loaded: tuple[Any, Any] | None = None

    def align(self, segments: list[AsrSegment], audio_path: Path) -> list[AlignedSegment]:
        import whisperx  # heavy

        if self._loaded is None:
            self._loaded = whisperx.load_align_model(
                language_code=LANGUAGE, device=ALIGN_DEVICE, model_name=self.model
            )
        model, metadata = self._loaded
        audio = whisperx.load_audio(str(audio_path))
        transcript = [{"start": s.start, "end": s.end, "text": s.text} for s in segments]
        result = whisperx.align(
            transcript, model, metadata, audio, ALIGN_DEVICE, return_char_alignments=False
        )
        return [
            AlignedSegment(
                start=as_float(seg.get("start")) or 0.0,
                end=as_float(seg.get("end")) or 0.0,
                words=[
                    RawWord(
                        w=str(d.get("word") or ""),
                        start=as_float(d.get("start")),
                        end=as_float(d.get("end")),
                        score=as_float(d.get("score")),
                    )
                    for d in seg.get("words") or []
                ],
            )
            for seg in result.get("segments") or []
        ]


SAMPLE_RATE = 16000  # whisperx.load_audio decodes to mono 16 kHz


class SampleLoader(Protocol):
    """Mono samples of the audio at `SAMPLE_RATE`, for pipeline/boundary.py."""

    def __call__(self, audio_path: Path) -> Sequence[float]: ...


def whisperx_samples(audio_path: Path) -> Sequence[float]:
    import whisperx  # heavy

    return whisperx.load_audio(str(audio_path))


# ---- post-processing (pure code, unit tested) ---------------------------------------------


def finalize_words(segments: Sequence[AlignedSegment]) -> list[Word]:
    """Flatten aligned segments into contract `Word`s, interpolating missing timings."""
    out: list[Word] = []
    floor = 0.0  # timings never go backwards
    for seg in segments:
        items = [(w.w.strip()[:MAX_WORD_LENGTH], w) for w in seg.words]
        items = [(text, w) for text, w in items if text]
        if not items:
            continue
        seg_start = max(floor, seg.start)
        seg_end = max(seg_start, seg.end)
        timed = [_has_timing(w) for _, w in items]
        i = 0
        while i < len(items):
            text, w = items[i]
            if timed[i]:
                start = max(floor, float(w.start))  # type: ignore[arg-type]
                end = max(start, float(w.end))  # type: ignore[arg-type]
                out.append(Word(w=text, start=_r(start), end=_r(end), score=_clamp(w.score)))
                floor = end
                i += 1
                continue
            # run of unaligned words i..j-1, placed between `floor` and the next aligned start
            j = i
            while j < len(items) and not timed[j]:
                j += 1
            gap_start = max(floor, seg_start)
            gap_end = float(items[j][1].start) if j < len(items) else seg_end  # type: ignore[arg-type]
            gap_end = max(gap_start, gap_end)
            step = (gap_end - gap_start) / (j - i)
            for k in range(i, j):
                start = gap_start + step * (k - i)
                end = gap_start + step * (k - i + 1)
                out.append(Word(w=items[k][0], start=_r(start), end=_r(end), score=0.0, interpolated=True))
            floor = gap_end
            i = j
    return out


def low_confidence_indexes(
    words: Sequence[Word], word_from: int, word_to: int, threshold: float
) -> list[int]:
    """Positions inside the sentence (0-based) with `score < threshold`, interpolated words excluded."""
    found = [
        pos
        for pos, w in enumerate(words[word_from : word_to + 1])
        if not w.interpolated and w.score < threshold
    ]
    return found[:MAX_LOW_CONFIDENCE]


def _has_timing(w: RawWord) -> bool:
    return w.start is not None and w.end is not None


def _clamp(score: float | None) -> float:
    if score is None:
        return 0.0
    return min(1.0, max(0.0, float(score)))


def _r(value: float) -> float:
    return round(value, 3)
