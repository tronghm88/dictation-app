"""Vocabulary per sentence with spaCy + wordfreq + a local LLM (F-20..F-22, research R9, Principle II).

1. Pre-filter (code): spaCy gives lemma, part of speech, stopword and entity flags; a word is a
   candidate when it is an alphabetic content word of 3+ letters, not a stopword or proper noun,
   and its `wordfreq` Zipf frequency is below the threshold of the learner level
   (`vocabLevel`, a word at or above the threshold is treated as already known).
2. The model gets ~10 sentences per prompt with their candidates and answers with JSON items
   `{"idx", "text", "lemma", "type", "pos", "meaningEn", "meaningVi", "cefr"}`. It may also
   give collocations, phrasal verbs and idioms built from common words.
3. Validation (code): each item is checked field by field against the ingest schema; `text` must
   be found in its sentence — code computes `wordFrom`/`wordTo` (positions of the whitespace
   words of the sentence, contracts/ingest-api.md), the model never gives positions; a `word`
   item must be one word and a candidate; other types must be 2+ words. Invalid items are
   dropped. A failed batch gives no vocabulary for its sentences; it never fails the job.
4. Once per video (code): a lemma is given only at its first sentence and leaves the candidates
   of later batches. A phrase must pass `phrase_ok`. A word has no CEFR label: Zipf frequency is
   not difficulty ("mushroom" would be C1) and the model's label was missing or unreliable.

The api re-checks every item again (contracts/ingest-api.md); the rule here is the same one,
with a simpler tokenizer, so the worker only sends items the api will keep.
spaCy, wordfreq and mlx-lm are imported lazily (Apple Silicon pipeline extra).
"""

from __future__ import annotations

import json
import logging
import re
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Protocol

from pydantic import ValidationError

from worker.models.ingest import VocabItem
from worker.pipeline.proper_nouns import load_spacy
from worker.pipeline.translate import LlmClient, _extract_json_array

PROMPT_VERSION = "vocab-v2"
DEFAULT_MAX_PER_SENTENCE = 6
# Words allowed between two words of one item ("pick it up", "take a short break").
MAX_GAP_WORDS = 3
MIN_CANDIDATE_LEN = 3
# Zipf frequency (wordfreq, log10 per billion words) at or above which a word is treated as
# known at the level. Starting values, checked with spike T013 on real lessons (Principle VII).
LEVEL_MAX_ZIPF: Mapping[str, float] = {"A1": 5.5, "A2": 5.0, "B1": 4.5, "B2": 4.0, "C1": 3.5, "C2": 3.0}
_CONTENT_POS = frozenset({"NOUN", "VERB", "ADJ", "ADV"})
_TYPES = frozenset({"word", "collocation", "phrasal_verb", "idiom"})
_CEFR = frozenset(LEVEL_MAX_ZIPF)
_CJK = re.compile(r"[぀-ヿ㐀-䶿一-鿿가-힯豈-﫿＀-￯]")
_TOKEN = re.compile(r"[a-z0-9]+(?:'[a-z0-9]+)*")

log = logging.getLogger(__name__)

Zipf = Callable[[str], float]


@dataclass(frozen=True)
class TokenInfo:
    text: str
    lemma: str
    pos: str
    is_stop: bool
    is_alpha: bool
    is_entity: bool


class Analyzer(Protocol):
    def analyze(self, texts: list[str]) -> list[list[TokenInfo]]: ...


class SpacyAnalyzer:
    def __init__(self, model: str) -> None:
        self.model = model

    def analyze(self, texts: list[str]) -> list[list[TokenInfo]]:
        nlp = load_spacy(self.model)
        return [
            [
                TokenInfo(
                    text=t.text,
                    lemma=t.lemma_,
                    pos=t.pos_,
                    is_stop=t.is_stop,
                    is_alpha=t.is_alpha,
                    is_entity=bool(t.ent_type_),
                )
                for t in doc
            ]
            for doc in nlp.pipe(texts)
        ]


def wordfreq_zipf(word: str) -> float:
    from wordfreq import zipf_frequency  # heavy word lists

    return zipf_frequency(word, "en")


def max_zipf_for_level(level: str) -> float:
    try:
        return LEVEL_MAX_ZIPF[level]
    except KeyError:
        raise ValueError(f"unknown CEFR level: {level}") from None


# ---- pre-filter ------------------------------------------------------------------------------


def candidate_words(tokens: Sequence[TokenInfo], max_zipf: float, zipf: Zipf) -> list[str]:
    """Lemmas of the content words that are rare enough for the level, unique, in order."""
    out: list[str] = []
    for t in tokens:
        if not t.is_alpha or t.is_stop or t.is_entity or t.pos not in _CONTENT_POS:
            continue
        lemma = t.lemma.lower()
        if len(lemma) < MIN_CANDIDATE_LEN or lemma in out:
            continue
        if zipf(lemma) >= max_zipf:
            continue
        out.append(lemma)
    return out


# ---- phrase guard ----------------------------------------------------------------------------

MAX_PHRASE_WORDS = 4
_PHRASE_CHARS = re.compile(r"^[A-Za-z0-9'’ -]+$")


def phrase_ok(text: str, kind: str, tokens: Sequence[TokenInfo]) -> bool:
    """Deterministic check of a collocation, phrasal verb or idiom (Principle II): at most 4
    words, no punctuation or proper noun, not starting with a function word (an idiom may:
    "in the wild") and not ending with one (a phrasal verb may: "narrow down")."""
    words = _tokens(text)
    if not 2 <= len(words) <= MAX_PHRASE_WORDS or not _PHRASE_CHARS.match(text):
        return False
    stops = {t.text.lower() for t in tokens if t.is_stop}
    entities = {t.text.lower() for t in tokens if t.is_entity}

    def base(w: str) -> str:
        return re.split(r"['’]", w)[0]

    if any(w in entities for w in words):
        return False
    if kind != "idiom" and (base(words[0]) in stops):
        return False
    if kind not in ("idiom", "phrasal_verb") and base(words[-1]) in stops:
        return False
    return True


# ---- word ranges -----------------------------------------------------------------------------


def _tokens(text: str) -> list[str]:
    return _TOKEN.findall(text.lower().replace("’", "'"))


def _sentence_tokens(words: Sequence[str]) -> list[tuple[str, int]]:
    """(token, word position) for every token of the sentence's whitespace words."""
    return [(token, pos) for pos, word in enumerate(words) for token in _tokens(word)]


def locate(words: Sequence[str], text: str) -> tuple[int, int] | None:
    """Word positions (inclusive) of the shortest in-order match of `text` in the sentence.

    Words may sit between the item's words (split phrasal verbs), at most MAX_GAP_WORDS
    between two of them.
    """
    item = _tokens(text)
    sent = _sentence_tokens(words)
    if not item:
        return None
    best: tuple[int, int] | None = None
    for start, (token, start_pos) in enumerate(sent):
        if token != item[0]:
            continue
        k, last_pos, j = 1, start_pos, start + 1
        while k < len(item) and j < len(sent):
            tok, pos = sent[j]
            if pos - last_pos - 1 > MAX_GAP_WORDS:
                break
            if tok == item[k]:
                k, last_pos = k + 1, pos
            j += 1
        if k == len(item) and (best is None or last_pos - start_pos < best[1] - best[0]):
            best = (start_pos, last_pos)
    return best


def check_range(words: Sequence[str], word_from: int, word_to: int, text: str) -> bool:
    """The api rule: inside the sentence; the range's tokens start with the item's first
    token, end with its last one, and contain the item's tokens in order."""
    if word_from < 0 or word_to < word_from or word_to >= len(words):
        return False
    item = _tokens(text)
    span = [t for t, _ in _sentence_tokens(words[word_from : word_to + 1])]
    if not item or not span or span[0] != item[0] or span[-1] != item[-1]:
        return False
    k = 0
    for token in span:
        if k < len(item) and token == item[k]:
            k += 1
    return k == len(item)


# ---- model output ----------------------------------------------------------------------------

Sentences = Mapping[int, tuple[Sequence[str], set[str] | frozenset[str] | Sequence[str]]]


def build_prompt(batch: Sequence[tuple[int, str, Sequence[str]]]) -> str:
    sentences = json.dumps(
        [{"idx": idx, "en": text, "candidates": list(cands)} for idx, text, cands in batch],
        ensure_ascii=False,
    )
    return (
        "You help a Vietnamese learner of English. For each English sentence below, choose the "
        "words and expressions worth learning.\n"
        "Rules:\n"
        "- Answer with JSON only: an array of objects with the keys "
        '"idx" (the sentence idx), "text" (the words exactly as they are written in that sentence), '
        '"lemma" (dictionary form), "type" (one of "word", "collocation", "phrasal_verb", "idiom"), '
        '"pos" (part of speech such as NOUN, VERB, ADJ, ADV), "meaningEn" (short meaning in this '
        'context, in English), "meaningVi" (the same meaning in Vietnamese) and "cefr" (A1, A2, B1, '
        "B2, C1 or C2).\n"
        '- A "word" item must be one of the sentence\'s "candidates". Collocations, phrasal verbs '
        "and idioms may use any words of the sentence.\n"
        '- "text" must be copied from the sentence; do not change word forms. For a separated '
        'phrasal verb copy only its words, e.g. "picked up" for "picked it up".\n'
        "- Prefer phrasal verbs, collocations and idioms of 2 to 4 words over single words. Choose "
        "a single word only when it is hard and has no useful phrase around it.\n"
        '- "meaningVi" must be natural Vietnamese for the meaning in this sentence, never English.\n'
        "- At most 5 items per sentence. Skip a sentence with nothing useful.\n"
        "- Do not add explanations.\n"
        "\n"
        f"Sentences:\n{sentences}\n"
    )


def _str(value: Any, max_len: int, *, required: bool = True) -> str | None:
    if not isinstance(value, str):
        return None
    value = value.strip()
    if (required and not value) or len(value) > max_len:
        return None
    return value


def _parse_item(obj: Any, sentences: Sentences) -> VocabItem | None:
    if not isinstance(obj, dict):
        return None
    idx = obj.get("idx")
    if not isinstance(idx, int) or isinstance(idx, bool) or idx not in sentences:
        return None
    words, candidates = sentences[idx]
    text = _str(obj.get("text"), 200)
    lemma = _str(obj.get("lemma"), 200)
    pos = _str(obj.get("pos"), 20)
    meaning_en = _str(obj.get("meaningEn"), 500)
    meaning_vi = _str(obj.get("meaningVi"), 500)
    kind = obj.get("type")
    cefr = obj.get("cefr")
    if None in (text, lemma, pos, meaning_en, meaning_vi) or kind not in _TYPES:
        return None
    if cefr is not None and cefr not in _CEFR:
        return None
    if _CJK.search(meaning_vi) or _CJK.search(meaning_en):
        return None
    n_tokens = len(_tokens(text))
    if kind == "word":
        if n_tokens != 1 or not ({lemma.lower(), _tokens(text)[0]} & set(candidates)):
            return None
    elif n_tokens < 2:
        return None
    found = locate(words, text)
    if found is None or not check_range(words, found[0], found[1], text):
        return None
    try:
        return VocabItem(
            segmentIdx=idx,
            type=kind,
            text=text,
            lemma=lemma,
            wordFrom=found[0],
            wordTo=found[1],
            pos=pos,
            meaningEn=meaning_en,
            meaningVi=meaning_vi,
            cefr=cefr,
        )
    except ValidationError:
        return None


def parse_vocab(
    raw: str, sentences: Sentences, max_per_sentence: int = DEFAULT_MAX_PER_SENTENCE
) -> list[VocabItem]:
    """Valid items in model order; duplicates (same sentence and range) and items over the
    per-sentence limit are dropped."""
    items = _extract_json_array(raw)
    if not items:
        return []
    out: list[VocabItem] = []
    seen: set[tuple[int, int, int]] = set()
    per_sentence: dict[int, int] = {}
    for obj in items:
        parsed = _parse_item(obj, sentences)
        if parsed is None:
            continue
        key = (parsed.segmentIdx, parsed.wordFrom, parsed.wordTo)
        if key in seen or per_sentence.get(parsed.segmentIdx, 0) >= max_per_sentence:
            continue
        seen.add(key)
        per_sentence[parsed.segmentIdx] = per_sentence.get(parsed.segmentIdx, 0) + 1
        out.append(parsed)
    return out


def extract_vocab(
    texts: Sequence[str],
    analyzer: Analyzer,
    llm: LlmClient,
    *,
    zipf: Zipf = wordfreq_zipf,
    level: str = "B1",
    batch_size: int = 10,
    max_per_sentence: int = DEFAULT_MAX_PER_SENTENCE,
) -> list[VocabItem]:
    """Vocabulary items of all sentences, ordered by sentence. `segmentIdx` = position in `texts`."""
    if not texts:
        return []
    max_zipf = max_zipf_for_level(level)
    analyzed = analyzer.analyze(list(texts))
    if len(analyzed) != len(texts):
        raise ValueError("analyzer returned a different number of sentences")
    candidates = [candidate_words(tokens, max_zipf, zipf) for tokens in analyzed]
    words = [t.split() for t in texts]
    out: list[VocabItem] = []
    seen: set[str] = set()  # a lemma is given once per video, at its first sentence
    size = max(1, batch_size)
    for first in range(0, len(texts), size):
        idxs = range(first, min(first + size, len(texts)))
        cands = {i: [c for c in candidates[i] if c not in seen] for i in idxs}
        batch = [(i, texts[i], cands[i]) for i in idxs]
        sentences = {i: (words[i], frozenset(cands[i])) for i in idxs}
        try:
            items = parse_vocab(llm.complete(build_prompt(batch)), sentences, max_per_sentence)
        except Exception as exc:  # a failed batch must not fail the job
            log.warning("vocabulary batch %d-%d failed: %s", first, idxs[-1], type(exc).__name__)
            continue
        for v in sorted(items, key=lambda v: (v.segmentIdx, v.wordFrom, v.wordTo)):
            key = v.lemma.lower()
            if key in seen:
                continue
            if v.type != "word" and not phrase_ok(v.text, v.type, analyzed[v.segmentIdx]):
                continue
            if v.cefr is not None and v.type == "word":
                v = v.model_copy(update={"cefr": None})  # the model's label for a word is unreliable
            seen.add(key)
            out.append(v)
    out.sort(key=lambda v: (v.segmentIdx, v.wordFrom, v.wordTo))
    return out
