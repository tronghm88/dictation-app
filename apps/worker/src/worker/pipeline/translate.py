"""Sentence translation into Vietnamese with a local LLM (FR-013a, research R9, Principle I).

- Sentences go to the model in batches (default ~10) as JSON `[{"idx", "en"}]`.
- The model must answer with a JSON array of `{"idx", "vi"}` objects. Code validates it
  (Principle II): `idx` must be an integer of the batch, `vi` a non-empty string ≤ 2000 chars,
  each `idx` at most once. Anything else becomes `null` for that sentence.
- Code never fills in or invents a translation. A failed batch gives `null` for its sentences;
  it does not fail the job (FR-013a: a sentence without translation is shown without one).

The model name comes from config (`llmModel`, spike T013). `mlx_lm` is imported lazily.
"""

from __future__ import annotations

import json
import logging
from collections.abc import Sequence
from typing import Any, Protocol

PROMPT_VERSION = "translate-v1"
MAX_TRANSLATION_LENGTH = 2000  # Segment.translationVi maxLength in ingest.schema.json

log = logging.getLogger(__name__)


class LlmClient(Protocol):
    def complete(self, prompt: str) -> str: ...


class MlxLmClient:
    """Local model through `mlx-lm`. Loaded on first use and kept for the rest of the run."""

    def __init__(self, model: str, max_tokens: int) -> None:
        self.model = model
        self.max_tokens = max_tokens
        self._loaded: tuple[Any, Any] | None = None

    def complete(self, prompt: str) -> str:
        from mlx_lm import generate, load  # heavy, Apple Silicon only

        if self._loaded is None:
            self._loaded = load(self.model)
        model, tokenizer = self._loaded
        text = prompt
        if getattr(tokenizer, "chat_template", None):
            text = tokenizer.apply_chat_template(
                [{"role": "user", "content": prompt}], add_generation_prompt=True, tokenize=False
            )
        return generate(model, tokenizer, prompt=text, max_tokens=self.max_tokens, verbose=False)


def build_prompt(batch: Sequence[tuple[int, str]]) -> str:
    sentences = json.dumps([{"idx": idx, "en": text} for idx, text in batch], ensure_ascii=False)
    return (
        "Translate each English sentence below into natural Vietnamese.\n"
        "Rules:\n"
        "- Answer with JSON only: an array with one object per sentence, each object with the keys "
        '"idx" (the same integer as the input) and "vi" (the Vietnamese translation).\n'
        "- Translate only the given text. Do not add explanations, notes or extra sentences.\n"
        '- If you cannot translate a sentence, use an empty string for "vi".\n'
        "\n"
        f"Sentences:\n{sentences}\n"
    )


def parse_translations(raw: str, expected_idx: Sequence[int]) -> dict[int, str | None]:
    result: dict[int, str | None] = {idx: None for idx in expected_idx}
    items = _extract_json_array(raw)
    if items is None:
        return result
    seen: dict[int, int] = {}
    found: dict[int, str | None] = {}
    for item in items:
        if not isinstance(item, dict):
            continue
        idx = item.get("idx")
        if not isinstance(idx, int) or isinstance(idx, bool) or idx not in result:
            continue
        seen[idx] = seen.get(idx, 0) + 1
        vi = item.get("vi")
        if isinstance(vi, str) and vi.strip() and len(vi.strip()) <= MAX_TRANSLATION_LENGTH:
            found[idx] = vi.strip()
        else:
            found[idx] = None
    for idx, count in seen.items():
        result[idx] = found[idx] if count == 1 else None
    return result


def translate_sentences(sentences: Sequence[str], llm: LlmClient, batch_size: int = 10) -> list[str | None]:
    """Return one translation (or None) per sentence, in the same order."""
    out: list[str | None] = [None] * len(sentences)
    size = max(1, batch_size)
    for first in range(0, len(sentences), size):
        batch = [(i, sentences[i]) for i in range(first, min(first + size, len(sentences)))]
        try:
            raw = llm.complete(build_prompt(batch))
        except Exception as exc:  # a failed batch must not fail the job (FR-013a)
            log.warning("translation batch %d-%d failed: %s", first, batch[-1][0], type(exc).__name__)
            continue
        parsed = parse_translations(raw, [i for i, _ in batch])
        missing = sum(1 for v in parsed.values() if v is None)
        if missing:
            log.info(
                "translation batch %d-%d: %d sentence(s) without translation", first, batch[-1][0], missing
            )
        for i, vi in parsed.items():
            out[i] = vi
    return out


def _extract_json_array(raw: str) -> list[Any] | None:
    """Parse the JSON array in `raw`, allowing a code fence or text around it."""
    if not raw:
        return None
    start, end = raw.find("["), raw.rfind("]")
    if start == -1 or end <= start:
        return None
    try:
        data = json.loads(raw[start : end + 1])
    except ValueError:
        return None
    return data if isinstance(data, list) else None
