"""CEFR level estimate of a lesson with the local model (spec 004 US7, FR-039..FR-047, R12).

Principle II: code measures and checks, the model interprets.

1. Code measures the numbers the model cannot hear (`level_metrics.compute_metrics`).
2. Prompt `level-v1`: the transcript, or, when it has more than `maxWords` words, an even
   sample of whole sentences (`sample_sentences`), plus the measured numbers. The model
   answers with JSON `{"level", "confidence", "reasons", "hardWords"}`: reasons in Vietnamese,
   hard words and phrases in English, copied from the transcript.
3. Code checks the answer (`parse_estimate`): `level` in A1..C2, `confidence` in
   low/medium/high, 1–3 non-empty reasons of at most 200 characters, at most 10 hard words of
   1–100 characters. A hard word not found in the whole transcript (case-insensitive, whole
   words, any whitespace between words) is removed and the rest is kept (FR-040, owner
   decision 2026-12-13). Any other failed check makes the whole answer invalid ("no
   estimate"): code never fills in an answer. The api checks again.
4. `runs` > 1: the prompt runs N times; the valid answer with the middle level in CEFR order is
   kept (the lower middle one when the number of valid answers is even).

The step never fails a lesson: model errors and invalid answers give `None`. Transcript text
is never logged.
"""

from __future__ import annotations

import json
import logging
import re
import time
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

from pydantic import ValidationError

from worker.models.ingest import LevelEstimate, LevelEstimateSettings, LevelMetrics
from worker.pipeline.translate import LlmClient, _decode_objects

PROMPT_VERSION = "level-v1"
LEVELS = ("A1", "A2", "B1", "B2", "C1", "C2")
CONFIDENCES = ("low", "medium", "high")
MAX_REASONS = 3
MAX_REASON_LENGTH = 200
MAX_HARD_WORDS = 10
MAX_HARD_WORD_LENGTH = 100
UNKNOWN_MODEL = "unknown"

# Used when the api sends no settings for a run (an older api without `levelEstimate` in a job
# payload or in the folder import's lookup answer): research R15 defaults
# (LEVEL_ESTIMATE_ENABLED, _RUNS, _MAX_WORDS).
DEFAULT_SETTINGS = LevelEstimateSettings(enabled=True, runs=1, maxWords=6000)

log = logging.getLogger(__name__)


@dataclass(frozen=True)
class ParsedEstimate:
    level: str
    confidence: str
    reasons: list[str]
    hardWords: list[str]


def _word_count(text: str) -> int:
    return len(text.split())


def sample_sentences(sentences: Sequence[str], max_words: int) -> list[str]:
    """All sentences when they have at most `max_words` words; else an even sample of whole
    sentences, in their order, with at most `max_words` words (at least one sentence)."""
    return [sentences[i] for i in sample_positions(sentences, max_words)]


def sample_positions(sentences: Sequence[str], max_words: int) -> list[int]:
    """The positions of the sentences `sample_sentences` keeps."""
    counts = [_word_count(s) for s in sentences]
    total = sum(counts)
    n = len(sentences)
    if total <= max_words or n == 0:
        return list(range(n))
    k = max(1, min(n, n * max_words // total))
    while k > 1:
        picked = [i * n // k for i in range(k)]
        if sum(counts[i] for i in picked) <= max_words:
            return picked
        k -= 1
    return [0]


def build_prompt(sentences: Sequence[str], metrics: LevelMetrics, total_sentences: int | None = None) -> str:
    """Prompt `level-v1`. `sentences` are the ones to show (already sampled); `total_sentences`
    is the number in the lesson, given when the transcript is a sample."""
    measured = {
        "wordsPerMinute": metrics.wpm,
        "meanWordsPerSentence": metrics.meanWords,
        "unclearAudioSentenceShare": metrics.unclearShare,
        "words": metrics.words,
    }
    sample_note = ""
    if total_sentences is not None and total_sentences > len(sentences):
        sample_note = (
            f"The transcript below is an even sample of {len(sentences)} of the "
            f"{total_sentences} sentences of the lesson.\n"
        )
    return (
        "You are an English teacher. Estimate the CEFR level (A1, A2, B1, B2, C1 or C2) a "
        "learner needs to understand this listening transcript. Judge vocabulary and phrase "
        "difficulty, grammar and idioms most; use the measured numbers too (speaking speed, "
        "sentence length, share of sentences with unclear audio), because you cannot hear "
        "the audio.\n"
        "Rules:\n"
        '- Answer with JSON only, one object: {"level": "B1", "confidence": "low|medium|high", '
        '"reasons": ["..."], "hardWords": ["..."]}\n'
        '- "reasons": 2 or 3 short reasons in Vietnamese, each at most 200 characters.\n'
        '- "hardWords": up to 10 hard English words or phrases, each copied exactly, word for '
        "word, from one place in the transcript. Do not change word forms and do not leave out "
        "words in the middle.\n"
        "\n"
        f"Measured by code: {json.dumps(measured)}\n"
        f"{sample_note}"
        "\n"
        "Transcript:\n" + "\n".join(sentences) + "\n"
    )


def occurs_in(phrase: str, transcript: str) -> bool:
    """`phrase` is found in `transcript`: case-insensitive, whole words, any whitespace."""
    tokens = phrase.split()
    if not tokens:
        return False
    pattern = r"(?<![\w'])" + r"\s+".join(re.escape(t) for t in tokens) + r"(?![\w'])"
    return re.search(pattern, transcript, re.IGNORECASE) is not None


def parse_estimate(raw: str, transcript: str) -> ParsedEstimate | None:
    """The checked answer, or None when anything in it is invalid."""
    data = _find_object(raw)
    if data is None:
        return None
    level = data.get("level")
    confidence = data.get("confidence")
    reasons = data.get("reasons")
    hard_words = data.get("hardWords")
    if level not in LEVELS or confidence not in CONFIDENCES:
        return None
    if not isinstance(reasons, list) or not 1 <= len(reasons) <= MAX_REASONS:
        return None
    clean_reasons: list[str] = []
    for reason in reasons:
        if not isinstance(reason, str) or not reason.strip() or len(reason.strip()) > MAX_REASON_LENGTH:
            return None
        clean_reasons.append(reason.strip())
    if not isinstance(hard_words, list) or len(hard_words) > MAX_HARD_WORDS:
        return None
    clean_words: list[str] = []
    for word in hard_words:
        if not isinstance(word, str):
            return None
        text = word.strip()
        if not text or len(text) > MAX_HARD_WORD_LENGTH:
            return None
        # FR-040: a word not copied exactly from the transcript is removed; the estimate stays.
        if occurs_in(text, transcript):
            clean_words.append(text)
    return ParsedEstimate(level, confidence, clean_reasons, clean_words)


def _find_object(raw: str) -> dict[str, Any] | None:
    """The first JSON object with a `level` key, allowing a code fence or text around it."""
    if not raw:
        return None
    for obj in _decode_objects(raw):
        if isinstance(obj, dict) and "level" in obj:
            return obj
    return None


def estimate_level(
    llm: LlmClient,
    sentences: Sequence[str],
    metrics: LevelMetrics,
    runs: int = 1,
    max_words: int = DEFAULT_SETTINGS.maxWords,
    *,
    model: str | None = None,
    log_prefix: str = "level",
) -> LevelEstimate | None:
    """Run the prompt `runs` times and keep the middle valid level; None when no answer is valid.

    `model` is the model name stored with the estimate (FR-041); by default the client's
    `model` attribute (`MlxLmClient`)."""
    texts = [s for s in sentences if s and s.strip()]
    if not texts:
        return None
    shown = sample_sentences(texts, max_words)
    prompt = build_prompt(shown, metrics, total_sentences=len(texts))
    transcript = " ".join(texts)
    model_name = (model or getattr(llm, "model", None) or UNKNOWN_MODEL)[:200]
    count = max(1, runs)

    valid: list[ParsedEstimate] = []
    for run in range(1, count + 1):
        started = time.monotonic()
        try:
            parsed = parse_estimate(llm.complete(prompt), transcript)
        except Exception as exc:  # a failed run never fails the lesson (FR-040)
            log.warning("%s: level run %d/%d failed: %s", log_prefix, run, count, type(exc).__name__)
            continue
        took = time.monotonic() - started
        if parsed is None:
            log.info("%s: level run %d/%d: invalid answer (%.0f s)", log_prefix, run, count, took)
            continue
        log.info(
            "%s: level run %d/%d: %s (%s, %.0f s)",
            log_prefix,
            run,
            count,
            parsed.level,
            parsed.confidence,
            took,
        )
        valid.append(parsed)
    if not valid:
        return None

    ordered = sorted(valid, key=lambda p: LEVELS.index(p.level))
    chosen = ordered[(len(ordered) - 1) // 2]
    try:
        return LevelEstimate.model_validate(
            {
                "level": chosen.level,
                "confidence": chosen.confidence,
                "reasons": chosen.reasons,
                "hardWords": chosen.hardWords,
                "metrics": metrics.model_dump(),
                "promptVersion": PROMPT_VERSION,
                "model": model_name,
            }
        )
    except ValidationError:
        return None
