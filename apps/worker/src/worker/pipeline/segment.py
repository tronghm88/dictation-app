"""Rule-based sentence segmentation (FR-014, PRD §7 step 5).

Rules, all thresholds from config (Principle VII):
1. Split after sentence punctuation (`.`, `?`, `!`, `…`), except after common abbreviations.
2. Split at a pause strictly longer than `pause_s` between two words.
3. A piece longer than `max_words` words or `max_seconds` seconds is cut in two, preferring
   (a) after a comma / semicolon / colon / dash, then (b) before a connector word, then
   (c) at the longest pause, then (d) in the middle. Among cuts of the same kind the most
   balanced one wins; preferred cuts must leave at least `min_words` words on each side.
   The cut repeats until every piece fits.

Padding (150–250 ms) is applied at play time by the web player, not stored here.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, field

from worker.models.ingest import Word

DEFAULT_CONNECTORS: frozenset[str] = frozenset(
    {
        "and",
        "but",
        "or",
        "so",
        "because",
        "which",
        "who",
        "when",
        "while",
        "if",
        "although",
        "though",
        "whereas",
        "where",
        "until",
        "unless",
        "since",
    }
)

# Lower-case tokens ending in "." that do not end a sentence.
ABBREVIATIONS: frozenset[str] = frozenset(
    {"mr.", "mrs.", "ms.", "dr.", "prof.", "st.", "jr.", "sr.", "vs.", "e.g.", "i.e.", "u.s.", "u.k."}
)

SENTENCE_END = (".", "?", "!", "…")
CLAUSE_END = (",", ";", ":", "—", "–")
CLOSING = "\"'”’)]»"
LEADING = "\"'“‘([«"


@dataclass(frozen=True)
class SegmentationConfig:
    pause_s: float
    max_words: int
    max_seconds: float
    min_words: int = 3
    connectors: frozenset[str] = field(default=DEFAULT_CONNECTORS)


@dataclass(frozen=True)
class SegmentSpan:
    word_from: int  # inclusive index into the words list
    word_to: int  # inclusive
    start: float
    end: float
    text: str
    speech_rate: float  # words per second (F-32, FR-062)


def split_sentences(words: Sequence[Word], config: SegmentationConfig) -> list[SegmentSpan]:
    if not words:
        return []
    pieces: list[tuple[int, int]] = []
    for lo, hi in _split_at_punctuation_and_pauses(words, config):
        pieces.extend(_split_long(words, lo, hi, config))
    return [_span(words, lo, hi) for lo, hi in pieces]


# ---- helpers ------------------------------------------------------------------------------


def _gap(words: Sequence[Word], i: int) -> float:
    """Silence between word i and word i + 1, rounded to ms to avoid float noise."""
    return round(words[i + 1].start - words[i].end, 3)


def _ends_sentence(token: str) -> bool:
    stripped = token.rstrip(CLOSING)
    if not stripped.endswith(SENTENCE_END):
        return False
    return stripped.lstrip(LEADING).lower() not in ABBREVIATIONS


def _ends_clause(token: str) -> bool:
    return token.rstrip(CLOSING).endswith(CLAUSE_END)


def _is_connector(token: str, connectors: frozenset[str]) -> bool:
    return token.strip(LEADING + CLOSING + ",.;:!?").lower() in connectors


def _split_at_punctuation_and_pauses(
    words: Sequence[Word], config: SegmentationConfig
) -> list[tuple[int, int]]:
    pieces: list[tuple[int, int]] = []
    lo = 0
    last = len(words) - 1
    for i in range(last):
        if _ends_sentence(words[i].w) or _gap(words, i) > config.pause_s:
            pieces.append((lo, i))
            lo = i + 1
    pieces.append((lo, last))
    return pieces


def _fits(words: Sequence[Word], lo: int, hi: int, config: SegmentationConfig) -> bool:
    n = hi - lo + 1
    duration = round(words[hi].end - words[lo].start, 3)
    return n <= config.max_words and duration <= config.max_seconds


def _split_long(words: Sequence[Word], lo: int, hi: int, config: SegmentationConfig) -> list[tuple[int, int]]:
    if lo == hi or _fits(words, lo, hi, config):
        return [(lo, hi)]
    cut = _choose_cut(words, lo, hi, config)
    return _split_long(words, lo, cut, config) + _split_long(words, cut + 1, hi, config)


def _choose_cut(words: Sequence[Word], lo: int, hi: int, config: SegmentationConfig) -> int:
    """Return c so that the piece becomes [lo..c] and [c+1..hi]."""
    middle = (lo + hi) / 2

    def balance(c: int) -> float:
        # 0 when both sides have the same number of words
        return abs(c + 0.5 - middle)

    cuts = range(lo, hi)
    sized = [c for c in cuts if c - lo + 1 >= config.min_words and hi - c >= config.min_words]

    for preferred in (
        lambda c: _ends_clause(words[c].w),
        lambda c: _is_connector(words[c + 1].w, config.connectors),
    ):
        candidates = [c for c in sized if preferred(c)]
        if candidates:
            return min(candidates, key=balance)

    pool = sized or list(cuts)
    return max(pool, key=lambda c: (_gap(words, c), -balance(c)))


def _span(words: Sequence[Word], lo: int, hi: int) -> SegmentSpan:
    start = words[lo].start
    end = words[hi].end
    duration = end - start
    count = hi - lo + 1
    rate = round(count / duration, 2) if duration > 0 else 0.0
    text = " ".join(w.w for w in words[lo : hi + 1])
    return SegmentSpan(word_from=lo, word_to=hi, start=start, end=end, text=text, speech_rate=rate)
