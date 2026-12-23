# Contract: `packages/grading` (shared library)

Pure TypeScript functions with no I/O and no framework dependency. Used by `apps/web`
(instant feedback) and `apps/api` (authoritative score and word errors). These signatures are
the starting point for the test-first tasks (Principle IV): tests call these names first.

```ts
// config.ts — defaults; callers merge user settings on top (data-model.md §7)
export interface GradingConfig {
  hint: { replaysPerLevel: [number, number, number, number] };       // [2,2,2,2] (#20261223-102117; was [5,3,3,3])
  score: { replayPenalty: number; revealPenalty: number; min: number }; // 3,10,10
  nearMiss: { minWordLen: number; shortWordMaxLen: number; shortMaxDistance: number; longMaxDistance: number }; // 3,5,1,2 (words < minWordLen letters are never near-misses)
}
export const defaultGradingConfig: GradingConfig;

// normalize.ts — F-11
export function normalizeTokens(text: string): string[];
// lower case; punctuation removed except in-word apostrophes (’ ‘ ʼ become '); numbers 0–999 999,
// ordinals and simple decimals as words; British -> American spelling. Contractions are KEPT as
// one token (owner decision 2026-12-10): hearing a contraction is part of the practice.
// "I'm twenty!" -> ["i'm","twenty"];  "I’m 20" -> ["i'm","twenty"];  "I am 20" -> ["i","am","twenty"]

// words.ts — hint word frame (owner decision 2026-12-10)
export interface DisplayWord {
  text: string;        // the word as written, without punctuation around it: "I'm", "20", "Doug"
  before: string;      // punctuation drawn before the slot, e.g. '"', '('
  after: string;       // punctuation drawn after the slot, e.g. '.', ',"'
  tokenIdx: number[];  // indexes into normalizeTokens(text) of the tokens of this word (>= 1)
}
export function displayWords(text: string): DisplayWord[];

// diff.ts — F-12, H-05, H-06, H-07
export type SlotState =
  | { kind: 'empty' }                                  // not typed yet ("chưa có"), never "wrong"
  | { kind: 'correct'; word: string; ordered: true }
  | { kind: 'anyPosition'; word: string }              // level ≥ 2, dotted underline
  | { kind: 'nearMiss'; typed: string; marks: CharMark[] } // yellow, no correct letters revealed
  | { kind: 'wrong'; typed: string }                   // level ≥ 1: the learner's own token in this slot, red, struck through, placeholder under it (added 2026-12-11, #20261211-090000)
  | { kind: 'revealed'; word: string };                // shown in blue (H-08)
export interface ExtraWord { afterWord: number; typed: string } // a typed token with no slot, drawn after original word afterWord (−1 = before the first) (added 2026-12-11, #20261211-090000)
export interface WordFrame { before: string; after: string; length: number } // length = characters of the original word
export type WordSlot = SlotState & WordFrame;          // one per original word
export type CharMark = { kind: 'ok' } | { kind: 'wrong' } | { kind: 'missing' }; // '‸'

export interface CheckInput {
  expected: string;          // coalesce(editedText, text)
  typed: string;
  hintLevel: 0 | 1 | 2 | 3 | 4;
  revealedWordIdx: number[];  // ORIGINAL word indexes (displayWords(expected)); invalid ones ignored
  config: GradingConfig;
}
export interface CheckResult {
  isExactMatch: boolean;     // 100% after normalisation (F-13)
  slots: WordSlot[];         // one per ORIGINAL word (displayWords(expected)); level 0 callers show only isExactMatch
  firstLetters?: string[];   // level ≥ 3, first character of each original word (no leading punctuation)
  extras: ExtraWord[];       // level ≥ 1, typed tokens without a slot, in typed order; [] at level 0 (added 2026-12-11, #20261211-090000)
  accuracy: number;          // 0..1, matched tokens / expected tokens
  words: WordDiff[];         // word-by-word alignment in sentence order (FR-027)
}
// Indexes point into the normalised token lists. LCS in-order matches; between two matches
// unmatched tokens pair in order as `wrong`, the rest are `missing` / `extra`. When two LCS
// choices have the same length, the match takes the earlier expected token (changed 2026-12-11,
// #20261211-090000; was: the later one, so "hi i am doug" matched "i" with "and I live").
// The number of matches, and so `accuracy`, does not change.
export type WordDiff =
  | { state: 'correct' | 'wrong'; expected: string; typed: string; expectedIndex: number; typedIndex: number }
  | { state: 'missing'; expected: string; expectedIndex: number }
  | { state: 'extra'; typed: string; typedIndex: number };
export function alignTokens(expected: readonly string[], typed: readonly string[]): WordDiff[];
export function checkAnswer(input: CheckInput): CheckResult;

// ladder.ts — H-01, H-02
export type HintLevel = 0 | 1 | 2 | 3 | 4;
export function hintLevelForReplays(replays: number, config: GradingConfig): HintLevel; // RangeError if not a whole number ≥ 0
// with the default [2,2,2,2]: 0..1 -> 0, 2..3 -> 1, 4..5 -> 2, 6..7 -> 3, >=8 -> 4 (#20261223-102117;
// was [5,3,3,3]: 0..4 -> 0, 5..7 -> 1, 8..10 -> 2, 11..13 -> 3, >=14 -> 4)

// score.ts — H-11
export function sentenceScore(
  a: { outcome: 'completed' | 'skipped' | 'revealed'; replays: number; revealedWords: number },
  config: GradingConfig,
): number;

// errors.ts — F-31
// simple rules only, first match wins (research R10); no sound_alike type
export type ErrorType = 'word_boundary' | 'missing_function_word' | 'missing' | 'extra'
  | 'inflection' | 'spelling' | 'wrong_word';
export interface WordError { wordIndex: number; expected: string; typed: string; errorType: ErrorType }
export function classifyErrors(expected: string, typed: string): WordError[];

// vocab.ts — FR-030a
export function vocabStillMatches(itemText: string, expectedText: string): boolean;
```

## Hint slots (`checkAnswer`, levels 0–4)

**Slots are the original words of the sentence** (owner decision 2026-12-10; this replaces the
earlier "one slot per normalised token" rule). Grading stays token-based: `isExactMatch`,
`accuracy` and `words` use `normalizeTokens`. Only the slot layer changes.

- **Words**: `displayWords(expected)` splits the text on whitespace. Each word keeps its text
  as written (`text`: capitals, apostrophes, digits), the punctuation around it (`before` /
  `after`), and the indexes of the tokens it produces (`tokenIdx`). A punctuation-only word
  (`—`, `…`) has no token and no slot: it is added to the `after` of the word before it (or to
  the `before` of the next word at the start of the sentence).
- **Invariant (tested)**: the `tokenIdx` of all words, in order, are `0 .. n-1` for
  `n = normalizeTokens(expected).length` (fixtures with hyphens, contractions, numbers,
  ordinals, decimals, UK spelling, punctuation-only words, combining marks). This holds because
  `normalizeTokens` never joins or splits across whitespace. If it ever breaks, `displayWords`
  falls back to one word per token, shown as the token (the old behaviour), so indexes stay valid.
- Example: `"Hi, I'm Doug. I'm 20 and I live in Zambia."` has 10 words and 10 slots
  (`Hi` + `,`, `I'm`, `Doug` + `.`, `I'm`, `20`, `and`, `I`, `live`, `in`, `Zambia` + `.`);
  `"a well-known man"` has 3 words, `well-known` gives 2 tokens.
- `revealedWordIdx`, `slots[i]` and `firstLetters[i]` use these **original word indexes**
  everywhere (grading input, api storage and validation, web). The api refuses an index
  `>= displayWords(coalesce(editedText, text)).length` (422 `revealed_word_out_of_range`) and
  drops stored out-of-range indexes (e.g. token indexes saved before this change) on the next
  save; the web ignores them; the score counts the valid ones.
- `lowConfidenceWordIdx` (F-17) are positions of ASR words in `text`, joined with single spaces
  by the worker, so they are whitespace-word positions of `text`. They line up with
  `displayWords(text)` unless `text` contains a punctuation-only ASR word (not counted by
  `displayWords`), and they never refer to `editedText`. The two lists are used independently.
- The web draws each slot with `before`, then the slot, then `after` (`Doug` in the slot, `.`
  outside, as in the prototype). An empty slot is `length` underscores (`I'm` → `___`,
  `20` → `__`); at level ≥ 3 the first one is `firstLetters[i]` (`2_`).

Word state from its token states (computed as in the table below):

| Word slot | Rule |
|---|---|
| `correct` (`word` = original text) | every token of the word is an ordered match |
| `anyPosition` (`word` = original text) | every token is matched and at least one only by any position (level ≥ 2) |
| `nearMiss` (`typed`, `marks` of the token) | the word has exactly one token and that token is a near-miss |
| `wrong` (`typed` token) | the word has exactly one token and a typed token was paired with it as wrong (level ≥ 1, see "Wrong and extra words") (added 2026-12-11, #20261211-090000) |
| `empty` | anything else, including a word with only some tokens matched: no partial content is shown |
| `revealed` (`word` = original text) | the word index is in `revealedWordIdx` and the word is not `correct` / `anyPosition` |

`isExactMatch`, `accuracy` and `words` never depend on the hint level. `slots` are built in this
order:

| Level | Slot rules |
|---|---|
| 0 | ordered `correct` from the LCS alignment; everything else `empty` (callers show only `isExactMatch`) |
| 1 | ordered `correct` (H-05) + `nearMiss` (H-06) + `wrong` and `extras` (see below); untyped slots stay `empty`, never wrong (changed 2026-12-11, #20261211-090000; was: "untyped and unmatched slots stay `empty`, never wrong") |
| 2 | level 1 + `anyPosition` (H-07): each typed token not used in the ordered match fills, in typed order, the earliest free slot with the same token, so a repeated word shows at most as many times as it was typed. Exact any-position matches are found before near-misses. |
| 3 | level 2 + `firstLetters` (first character of each original word) |
| 4 | same result as level 3; "Xem cả câu" is a caller action (outcome `revealed`, score 0), not a slot state |

- **Near-miss (H-06)** (computed per token, shown only for a word of one token): only between two ordered matches (the gap they belong to), so nothing
  after the last typed word is compared. In each gap the free typed and expected tokens are
  paired in order, longest pairing. A pair is a near-miss when
  `1 ≤ distance ≤ limit` (Levenshtein, by letters), where `limit` is `shortMaxDistance` if the
  expected token has `≤ shortWordMaxLen` letters, else `longMaxDistance`, and the distance is
  below the longer length (at least one letter in common, so `i` is not a near-miss of `a`).
- **Wrong and extra words** (added 2026-12-11, #20261211-090000; level ≥ 1, after ordered,
  any-position and near-miss matches): ordered matches and near-misses are anchors. In each gap
  between two anchors the still free expected and typed tokens are aligned in order at least
  cost: a pair costs `distance / longer length` (0..1), an unpaired token costs 1, so as many
  tokens as possible are paired and the most similar ones are chosen (ties: pair, then an
  unpaired expected token). A paired typed token is `wrong` in that slot; an unpaired one is an
  `ExtraWord` after the last expected token before it in the gap (or the gap's left anchor).
  After the last anchor (the learner may not have finished) only the next free slots, as many as
  typed tokens there, can be paired, so a word is never put far ahead. Tokens of a word of
  several tokens are never paired: the word keeps its placeholder and the typed tokens are
  extra. Examples: `"I like cats."` + `i like big dogs` → `I like ~big~ [~dogs~]`;
  `"… at this company …"` + `… at this big company …` → every slot correct, extra `big` after
  `this`; `"Professor Whitmore had …"` + `professor whit` → `whit` wrong in the slot of
  `Whitmore`, later slots `empty`. `isExactMatch`, `accuracy` and the score never change.
- **CharMark**: the marks run over the learner's own `typed` token. `ok` and `wrong` each use the
  next typed letter (an extra typed letter is `wrong`); `missing` is a `‸` that uses no letter.
  So the web renders the typed letters plus `‸`, and never letters the learner did not type.
- **Revealed (H-08)**: each valid original word index in `revealedWordIdx` becomes
  `{ kind: 'revealed', word }` at every level, unless that word is already `correct` or
  `anyPosition`; a reveal wins over a near-miss and over a partly matched word. Indexes outside
  the sentence are ignored. A revealed word still has to be typed:
  it does not change `isExactMatch` or `accuracy`.

## Required named tests (from PRD §4 acceptance criteria and spec)

| Test | Function |
|---|---|
| `"I'm twenty"` matches `"I'm 20"`; `"I'm twenty"` does not match `"I am 20"` and the reverse; don't / won't / can't / it's / we'll vs full forms; `I’m` (curly) matches `I'm` | `checkAnswer`, `normalizeTokens` |
| `"Hi, I'm Doug. I'm 20 and I live in Zambia."` → 10 word slots; `tokenIdx` of all words = `normalizeTokens` indexes for every fixture | `displayWords`, `checkAnswer` |
| level 1, `"professor whit"` → only slot 0 correct (`Professor`), others `empty` | `checkAnswer` |
| level 2, three "the": `"story ship person the"` → 4 words shown; add one "the" → exactly 2 "the" | `checkAnswer` |
| thresholds 2/4/6/8 map to levels 1/2/3/4 (#20261223-102117; was 5/8/11/14); the web app calls it once for replays and once for wrong checks and takes the higher level | `hintLevelForReplays` |
| near-miss: ≤ 5 letters distance 1, longer 2; wrong letter marked, `‸` for missing, correct letters not revealed | `checkAnswer` |
| score floor 10; skip/reveal = 0 | `sentenceScore` |
| `recieve/receive` spelling; `go store` (for "go to the store") missing_function_word ×2; `want/wanted` inflection; `alot/a lot` word_boundary; `their/there` spelling; `cat/house` wrong_word | `classifyErrors` |
