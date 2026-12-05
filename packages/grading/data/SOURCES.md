# Sources and licences of bundled data lists (T015)

All lists in this folder were **written for this project** (TECHVIFY, 2026-12-05). They are short,
hand-curated tables of common English facts (contractions, spelling variants, function words).
No third-party word list, dictionary file, stemmer or corpus was copied, so there is no
external licence to follow. Research R10 asked to "verify the licence of the list chosen": the
decision is to avoid third-party lists in phase A.

| File | Content | Size | Used by |
|---|---|---|---|
| `contractions.json` | contraction → expansion, lowercase (`i'm → i am`, `won't → will not`) | 67 entries | `normalizeTokens` (F-11) |
| `uk-us.json` | British → American spelling of common words (`colour → color`) | 114 entries | `normalizeTokens` (F-11) |
| `function-words.json` | articles, prepositions, conjunctions, auxiliaries, pronouns | 74 words | `classifyErrors` rule `missing_function_word` (F-31) |

## Known limits (accepted for phase A)

- `'s` and `'d` are ambiguous (`he's` = *he is* or *he has*; `I'd` = *I would* or *I had*). The
  table expands them to *is* / *would*. If a transcript says "he has" and the learner types
  "he's", the answer is not an exact match. The learner can correct the sentence (FR-030).
- Possessive `'s` on nouns (`John's`) is not expanded.
- Informal reductions (`gonna`, `wanna`, `gotta`) are **not** expanded: the learner types what
  is said. The AI report may comment on them (`LINKING_SOUND_ERRORS`).
- The UK→US list covers common words only. Missing words can be added to the file without code
  changes; tests must be updated when a word is added.

## If a larger list is needed later

Use a source with a permissive licence (for example MIT/BSD/CC0), record its URL, version and
licence text here, and keep the attribution file next to the data.
