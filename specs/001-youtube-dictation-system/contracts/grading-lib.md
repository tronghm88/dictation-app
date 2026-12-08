# Contract: `packages/grading` (shared library)

Pure TypeScript functions with no I/O and no framework dependency. Used by `apps/web`
(instant feedback) and `apps/api` (authoritative score and word errors). These signatures are
the starting point for the test-first tasks (Principle IV): tests call these names first.

```ts
// config.ts — defaults; callers merge user settings on top (data-model.md §7)
export interface GradingConfig {
  hint: { replaysPerLevel: [number, number, number, number] };       // [5,3,3,3]
  score: { replayPenalty: number; revealPenalty: number; min: number }; // 3,10,10
  nearMiss: { shortWordMaxLen: number; shortMaxDistance: number; longMaxDistance: number }; // 5,1,2
}
export const defaultGradingConfig: GradingConfig;

// normalize.ts — F-11
export function normalizeTokens(text: string): string[];
// "I'm twenty!" -> ["i","am","twenty"];  "I am 20" -> ["i","am","twenty"]

// diff.ts — F-12, H-05, H-06, H-07
export type SlotState =
  | { kind: 'empty' }                                  // not typed yet ("chưa có"), never "wrong"
  | { kind: 'correct'; word: string; ordered: true }
  | { kind: 'anyPosition'; word: string }              // level ≥ 2, dotted underline
  | { kind: 'nearMiss'; marks: CharMark[] }             // yellow, no correct letters revealed
  | { kind: 'revealed'; word: string };                // shown in blue (H-08)
export type CharMark = { kind: 'ok' } | { kind: 'wrong' } | { kind: 'missing' }; // '‸'

export interface CheckInput {
  expected: string;          // coalesce(editedText, text)
  typed: string;
  hintLevel: 0 | 1 | 2 | 3 | 4;
  revealedWordIdx: number[];
  config: GradingConfig;
}
export interface CheckResult {
  isExactMatch: boolean;     // 100% after normalisation (F-13)
  slots: SlotState[];        // one per expected token; level 0 callers show only isExactMatch
  firstLetters?: string[];   // level ≥ 3
  accuracy: number;          // 0..1, matched tokens / expected tokens
  words: WordDiff[];         // word-by-word alignment in sentence order (FR-027)
}
// Indexes point into the normalised token lists. LCS in-order matches; between two matches
// unmatched tokens pair in order as `wrong`, the rest are `missing` / `extra`.
export type WordDiff =
  | { state: 'correct' | 'wrong'; expected: string; typed: string; expectedIndex: number; typedIndex: number }
  | { state: 'missing'; expected: string; expectedIndex: number }
  | { state: 'extra'; typed: string; typedIndex: number };
export function alignTokens(expected: readonly string[], typed: readonly string[]): WordDiff[];
export function checkAnswer(input: CheckInput): CheckResult;

// ladder.ts — H-01, H-02
export function hintLevelForReplays(replays: number, config: GradingConfig): 0 | 1 | 2 | 3 | 4;
// with [5,3,3,3]: 0..4 -> 0, 5..7 -> 1, 8..10 -> 2, 11..13 -> 3, >=14 -> 4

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

## Required named tests (from PRD §4 acceptance criteria and spec)

| Test | Function |
|---|---|
| `"I'm twenty"` matches `"I am 20"` | `checkAnswer` |
| level 1, `"professor whit"` → only slot 0 correct, others `empty` | `checkAnswer` |
| level 2, three "the": `"story ship person the"` → 4 words shown; add one "the" → exactly 2 "the" | `checkAnswer` |
| thresholds 5/8/11/14 map to levels 1/2/3/4 | `hintLevelForReplays` |
| score floor 10; skip/reveal = 0 | `sentenceScore` |
| `recieve/receive` spelling; `go store` (for "go to the store") missing_function_word ×2; `want/wanted` inflection; `alot/a lot` word_boundary; `their/there` spelling; `cat/house` wrong_word | `classifyErrors` |
