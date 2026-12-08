"""Proper nouns per sentence with spaCy NER, used as hint chips (H-09).

The spaCy model name comes from config (`spacyModel`); spaCy is imported lazily.
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from typing import Any, Protocol

# spaCy entity labels that name a specific person, place, group or thing
PROPER_NOUN_LABELS: frozenset[str] = frozenset(
    {"PERSON", "NORP", "FAC", "ORG", "GPE", "LOC", "PRODUCT", "EVENT", "WORK_OF_ART", "LAW", "LANGUAGE"}
)
MAX_PER_SENTENCE = 20  # Segment.properNouns maxItems
MAX_LENGTH = 100  # Segment.properNouns item maxLength


class ProperNounExtractor(Protocol):
    def extract(self, texts: list[str]) -> list[list[str]]: ...


class SpacyProperNouns:
    def __init__(self, model: str) -> None:
        self.model = model
        self._nlp: Any = None

    def extract(self, texts: list[str]) -> list[list[str]]:
        if self._nlp is None:
            import spacy  # heavy

            self._nlp = spacy.load(self.model)
        return [
            [ent.text for ent in doc.ents if ent.label_ in PROPER_NOUN_LABELS]
            for doc in self._nlp.pipe(texts)
        ]


def clean_proper_nouns(names: Iterable[str]) -> list[str]:
    """Trim, drop duplicates (case-insensitive), keep order and the contract limits."""
    out: list[str] = []
    seen: set[str] = set()
    for name in names:
        value = name.strip().strip(".,;:!?\"'“”‘’()[]")
        if not value or len(value) > MAX_LENGTH:
            continue
        if value.lower() in seen:
            continue
        seen.add(value.lower())
        out.append(value)
        if len(out) == MAX_PER_SENTENCE:
            break
    return out


def extract_all(extractor: ProperNounExtractor, texts: Sequence[str]) -> list[list[str]]:
    result = extractor.extract(list(texts)) if texts else []
    if len(result) != len(texts):
        raise ValueError("proper-noun extractor returned a different number of sentences")
    return [clean_proper_nouns(nouns) for nouns in result]
