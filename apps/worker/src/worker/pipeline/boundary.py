"""Trim the silence that alignment gives to the last word of a sentence.

wav2vec2 alignment (CTC, `align.py`) gives the silent frames after a word to that word. Inside
one ASR segment, the last word of a sentence then ends exactly where the next word starts, and
the sentence plays its pause and often the start of the next sentence. On the first edited
lesson, the moderator cut 0.13–0.47 s from the end of 17 of 21 sentences and never moved a start.

The fix uses the audio itself, code only (Principle II): at a boundary with less than
`max_gap_s` of silence, the last word ends `tail_s` after its last frame that is louder than
`silence_db` below the word's loudest frame. Conservative by design:

- only the end of the last word of a sentence moves, and only earlier;
- the next sentence, every start and every other word stay as they are;
- no quiet tail (continuous speech, music under the voice), a silent or an interpolated word,
  or audio that does not cover the word: nothing changes;
- the word keeps at least `min_word_s`.

Pure Python on a sequence of samples (a numpy array works): only the samples of the trimmed
words are read, so the worker needs no extra dependency.
"""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import dataclass, replace

from worker.models.ingest import Word
from worker.pipeline.segment import SegmentSpan

FRAME_S = 0.01  # loudness is measured on 10 ms frames


@dataclass(frozen=True)
class EndTrimConfig:
    # Boundaries with less silence than this are trimmed; 0 turns the trim off.
    max_gap_s: float = 0.05
    # A frame this many dB below the loudest frame of the word is silence.
    silence_db: float = -20.0
    # Sound kept after the last loud frame (the fade of the last consonant).
    tail_s: float = 0.04
    # The last word is never shorter than this.
    min_word_s: float = 0.08


def trim_sentence_ends(
    words: Sequence[Word],
    spans: Sequence[SegmentSpan],
    samples: Sequence[float],
    sample_rate: int,
    config: EndTrimConfig,
) -> tuple[list[Word], list[SegmentSpan]]:
    """New `words` and `spans` with the trailing silence of tight sentences cut off.

    The inputs are not changed. The last sentence is never trimmed: nothing follows it.
    """
    new_words = list(words)
    new_spans = list(spans)
    if config.max_gap_s <= 0:
        return new_words, new_spans
    for i in range(len(spans) - 1):
        current, following = spans[i], spans[i + 1]
        if following.start - current.end >= config.max_gap_s:
            continue
        last = words[current.word_to]
        if last.interpolated:
            continue
        end = _sound_end(last, samples, sample_rate, config)
        if end is None or end >= last.end:
            continue
        new_words[current.word_to] = last.model_copy(update={"end": end})
        new_spans[i] = _with_end(current, words[current.word_from].start, end)
    return new_words, new_spans


def _sound_end(word: Word, samples: Sequence[float], sample_rate: int, config: EndTrimConfig) -> float | None:
    """Where the sound of `word` ends, or None when it cannot be told."""
    first = round(word.start * sample_rate)
    last = round(word.end * sample_rate)
    frame = max(1, round(FRAME_S * sample_rate))
    if last > len(samples) or last - first < frame:
        return None
    chunk = samples[first:last]
    values = chunk.tolist() if hasattr(chunk, "tolist") else list(chunk)
    levels = [_rms(values[k : k + frame]) for k in range(0, len(values) - frame + 1, frame)]
    peak = max(levels)
    if peak <= 0:
        return None
    threshold = peak * 10 ** (config.silence_db / 20)
    loud = max(k for k, level in enumerate(levels) if level >= threshold)
    if loud == len(levels) - 1:
        return None  # sound up to the end of the word: no quiet tail
    sound_end = word.start + (loud + 1) * frame / sample_rate + config.tail_s
    return round(max(sound_end, word.start + config.min_word_s), 3)


def _rms(values: Sequence[float]) -> float:
    return math.sqrt(math.fsum(v * v for v in values) / len(values))


def _with_end(span: SegmentSpan, start: float, end: float) -> SegmentSpan:
    count = span.word_to - span.word_from + 1
    duration = end - start
    rate = round(count / duration, 2) if duration > 0 else 0.0
    return replace(span, end=end, speech_rate=rate)
