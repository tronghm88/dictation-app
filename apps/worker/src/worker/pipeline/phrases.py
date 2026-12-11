"""Phrase boundaries for cutting long sentences (#20261211-165505), with spaCy's parser.

A sentence over the length limits must be cut somewhere. Cutting inside a phrase ("a
circle-shaped | pattern", "growing | under the ground") breaks the meaning, so the splitter
avoids cuts that separate a word from a tightly bound head, and prefers cuts where a clause
starts ("questions | that I'm thinking about"). Code decides from the parse; no AI model.

Cut c means "between word c and word c + 1" (the same index the splitter uses). spaCy is
imported lazily through `load_spacy`; the mapping below is pure and unit tested.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any, Protocol

from worker.pipeline.proper_nouns import load_spacy

# A token with one of these relations is never cut off its head, at any distance:
# "a | circle-shaped pattern", "under | the ground", "picked | out", "to | do".
TIGHT_ANY: frozenset[str] = frozenset(
    {
        "det",
        "amod",
        "compound",
        "poss",
        "nummod",
        "quantmod",
        "npadvmod",
        "nmod",
        "case",
        "aux",
        "auxpass",
        "neg",
        "prt",
        "pobj",
        "pcomp",
    }
)
# These are only kept with a head right next to them: "growing | under the ground",
# "part | of these mushrooms". A far head ("a big tree ... | in the garden") may be cut.
TIGHT_ADJACENT: frozenset[str] = frozenset({"prep", "dobj", "acomp", "attr", "agent", "dative"})
# A verb with one of these relations starts a clause: a good place to cut before.
CLAUSE: frozenset[str] = frozenset({"ccomp", "advcl", "relcl", "acl", "conj", "parataxis"})
CLAUSE_POS: frozenset[str] = frozenset({"VERB", "AUX"})
# A conjunction or subordinator right before a clause goes with the clause: "jar | and picked".
CLAUSE_LEAD: frozenset[str] = frozenset({"cc", "mark"})


@dataclass(frozen=True)
class PhraseInfo:
    inside: frozenset[int]  # cuts that would split a phrase
    clause_starts: frozenset[int]  # cuts right before a clause


@dataclass(frozen=True)
class Tok:
    """The part of a spaCy token the mapping needs (indexes are token indexes)."""

    idx: int  # character offset in the text
    dep: str
    pos: str
    head: int
    left_edge: int


class PhraseAnalyzer(Protocol):
    def analyze(self, words: Sequence[str]) -> PhraseInfo: ...


class SpacyPhrases:
    def __init__(self, model: str) -> None:
        self.model = model

    def analyze(self, words: Sequence[str]) -> PhraseInfo:
        doc: Any = load_spacy(self.model)(" ".join(words))
        tokens = [Tok(idx=t.idx, dep=t.dep_, pos=t.pos_, head=t.head.i, left_edge=t.left_edge.i) for t in doc]
        return phrase_info(words, tokens)


def phrase_info(words: Sequence[str], tokens: Sequence[Tok]) -> PhraseInfo:
    """Map a parse of `" ".join(words)` to cut positions between words."""
    starts: list[int] = []
    pos = 0
    for w in words:
        starts.append(pos)
        pos += len(w) + 1

    def word_of(tok: int) -> int:
        # the last word that starts at or before the token's first character
        char = tokens[tok].idx
        lo, hi = 0, len(starts) - 1
        while lo < hi:
            mid = (lo + hi + 1) // 2
            if starts[mid] <= char:
                lo = mid
            else:
                hi = mid - 1
        return lo

    inside: set[int] = set()
    clause_starts: set[int] = set()
    for i, tok in enumerate(tokens):
        if tok.head == i:
            continue
        a, b = sorted((word_of(i), word_of(tok.head)))
        if a == b:
            continue
        if tok.dep in TIGHT_ANY or (tok.dep in TIGHT_ADJACENT and b == a + 1):
            inside.update(range(a, b))
        if tok.dep in CLAUSE and tok.pos in CLAUSE_POS:
            first = tok.left_edge
            if first > 0 and tokens[first - 1].dep in CLAUSE_LEAD:
                first -= 1
            start_word = word_of(first)
            if start_word > 0:
                clause_starts.add(start_word - 1)
    return PhraseInfo(inside=frozenset(inside), clause_starts=frozenset(clause_starts - inside))
