"""Sentence translation into Vietnamese with a local LLM (FR-013a, research R9, Principle I).

- Sentences go to the model in batches (default ~10) as JSON `[{"idx", "en"}]`.
- The model must answer with a JSON array of `{"idx", "en", "vi"}` objects, where `en` is a
  copy of the English sentence. Code validates it (Principle II): `idx` must be an integer of
  the batch, `vi` a non-empty string ≤ 2000 chars, each `idx` at most once, and in a batch the
  words of `en` must equal the words of the source sentence, and `vi` must not contain Chinese,
  Japanese or Korean characters (the model sometimes switches language). The echo check catches a model
  that merges a split sentence and shifts the other translations by one (seen on a real video).
- Sentences that get no valid translation in their batch are retried one at a time (a single
  sentence cannot be shifted). Anything still invalid becomes `null` for that sentence.
- Code never fills in or invents a translation. A failed batch gives `null` for its sentences;
  it does not fail the job (FR-013a: a sentence without translation is shown without one).

The model name comes from config (`llmModel`, spike T013). `mlx_lm` is imported lazily.
"""

from __future__ import annotations

import json
import logging
import re
from collections.abc import Mapping, Sequence
from typing import Any, Protocol

PROMPT_VERSION = "translate-v2"
MAX_TRANSLATION_LENGTH = 2000  # Segment.translationVi maxLength in ingest.schema.json
# Han, kana and Hangul: a multilingual model sometimes switches language inside the Vietnamese text.
_CJK = re.compile(r"[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]")

log = logging.getLogger(__name__)


class LlmClient(Protocol):
    def complete(self, prompt: str, max_tokens: int | None = None) -> str:
        """`max_tokens`: a lower token limit for this call (spec 007 R1); None: the client's."""
        ...


class MlxLmClient:
    """Local model through `mlx-lm`. Loaded on first use and kept for the rest of the run."""

    def __init__(self, model: str, max_tokens: int) -> None:
        self.model = model
        self.max_tokens = max_tokens
        self._loaded: tuple[Any, Any] | None = None

    def complete(self, prompt: str, max_tokens: int | None = None) -> str:
        from mlx_lm import generate, load  # heavy, Apple Silicon only

        if self._loaded is None:
            self._loaded = load(self.model)
        model, tokenizer = self._loaded
        text = prompt
        if getattr(tokenizer, "chat_template", None):
            text = tokenizer.apply_chat_template(
                [{"role": "user", "content": prompt}],
                add_generation_prompt=True,
                tokenize=False,
                # Models with a reasoning mode (Gemma 4) would spend the token budget on hidden
                # "thinking" text; mlx-lm turns it on by default. Templates without it ignore this.
                enable_thinking=False,
            )
        # The configured limit (llmMaxTokens) stays the upper limit of a call.
        limit = self.max_tokens if max_tokens is None else min(max_tokens, self.max_tokens)
        return generate(model, tokenizer, prompt=text, max_tokens=limit, verbose=False)


def build_prompt(batch: Sequence[tuple[int, str]]) -> str:
    sentences = json.dumps([{"idx": idx, "en": text} for idx, text in batch], ensure_ascii=False)
    return (
        "Translate each English sentence below into natural Vietnamese.\n"
        "Rules:\n"
        "- Answer with JSON only: an array with one object per sentence, each object with the keys "
        '"idx" (the same integer as the input), "en" (an exact copy of the English text of that '
        'item) and "vi" (the Vietnamese translation of that item only).\n'
        "- Each item is separate, even when it is only part of a sentence. Never merge items, "
        "never split them and never move words from one item to another.\n"
        "- Translate only the given text. Do not add explanations, notes or extra sentences.\n"
        '- If you cannot translate a sentence, use an empty string for "vi".\n'
        "\n"
        f"Sentences:\n{sentences}\n"
    )


def _words(text: str) -> list[str]:
    return re.findall(r"[a-z0-9]+(?:'[a-z0-9]+)*", text.lower())


def parse_translations(
    raw: str, expected_idx: Sequence[int], sources: Mapping[int, str] | None = None
) -> dict[int, str | None]:
    """Validate model output. With `sources`, each item's `en` echo must have the same words."""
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
        if sources is not None:
            echo = item.get("en")
            if not isinstance(echo, str) or _words(echo) != _words(sources[idx]):
                found[idx] = None
                continue
        if (
            isinstance(vi, str)
            and vi.strip()
            and len(vi.strip()) <= MAX_TRANSLATION_LENGTH
            and not _CJK.search(vi)
        ):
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
        last = batch[-1][0]
        try:
            raw = llm.complete(build_prompt(batch))
            parsed = parse_translations(raw, [i for i, _ in batch], sources=dict(batch))
        except Exception as exc:  # a failed batch must not fail the job (FR-013a)
            log.warning("translation batch %d-%d failed: %s", first, last, type(exc).__name__)
            parsed = {i: None for i, _ in batch}
        retry = [i for i, vi in parsed.items() if vi is None]
        if retry and len(batch) > 1:
            log.info("translation batch %d-%d: retrying %d sentence(s) one by one", first, last, len(retry))
            for i in retry:
                parsed[i] = _translate_one(i, sentences[i], llm)
        missing = sum(1 for v in parsed.values() if v is None)
        if missing:
            log.info("translation batch %d-%d: %d sentence(s) without translation", first, last, missing)
        for i, vi in parsed.items():
            out[i] = vi
    return out


def _translate_one(idx: int, text: str, llm: LlmClient) -> str | None:
    """A single sentence cannot be shifted onto another one, so no echo check is needed."""
    try:
        return parse_translations(llm.complete(build_prompt([(idx, text)])), [idx])[idx]
    except Exception as exc:
        log.warning("translation of sentence %d failed: %s", idx, type(exc).__name__)
        return None


def _extract_json_array(raw: str) -> list[Any] | None:
    """Parse the JSON array in `raw`, allowing a code fence or text around it.

    When the whole text is not one valid array (for example the model closed the array in the
    middle: `}], [{`), every JSON object that can be decoded is collected instead. This is safe
    because each object is still checked on its own (idx, echo, text).
    """
    if not raw:
        return None
    start, end = raw.find("["), raw.rfind("]")
    if start == -1 or end <= start:
        return None
    try:
        data = json.loads(raw[start : end + 1])
    except ValueError:
        objects = _decode_objects(raw[start : end + 1])
        return objects or None
    return data if isinstance(data, list) else None


def _decode_objects(text: str) -> list[Any]:
    decoder = json.JSONDecoder()
    objects: list[Any] = []
    pos = text.find("{")
    while pos != -1:
        try:
            obj, end = decoder.raw_decode(text, pos)
        except ValueError:
            pos = text.find("{", pos + 1)
            continue
        if isinstance(obj, dict):
            objects.append(obj)
        pos = text.find("{", end)
    return objects
