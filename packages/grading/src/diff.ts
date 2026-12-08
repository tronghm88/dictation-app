// Answer checking (F-12, F-13, FR-027, FR-028; contracts/grading-lib.md).
// This file holds the level-0 result: exact match, accuracy and per-word states from an LCS
// alignment. Level 1–4 slot rules (H-05..H-08) are added by T086.
import type { GradingConfig } from './config';
import { normalizeTokens } from './normalize';

export type CharMark = { kind: 'ok' } | { kind: 'wrong' } | { kind: 'missing' }; // '‸'

export type SlotState =
  | { kind: 'empty' } // not typed yet ("chưa có"), never "wrong"
  | { kind: 'correct'; word: string; ordered: true }
  | { kind: 'anyPosition'; word: string } // level ≥ 2, dotted underline
  | { kind: 'nearMiss'; marks: CharMark[] } // yellow, no correct letters revealed
  | { kind: 'revealed'; word: string }; // shown in blue (H-08)

/** One step of the word alignment (FR-027). Indexes point into the normalised token lists. */
export type WordDiff =
  | { state: 'correct' | 'wrong'; expected: string; typed: string; expectedIndex: number; typedIndex: number }
  | { state: 'missing'; expected: string; expectedIndex: number }
  | { state: 'extra'; typed: string; typedIndex: number };

export interface CheckInput {
  /** coalesce(editedText, text) */
  expected: string;
  typed: string;
  hintLevel: 0 | 1 | 2 | 3 | 4;
  revealedWordIdx: number[];
  config: GradingConfig;
}

export interface CheckResult {
  /** 100% after normalisation (F-13): same tokens, same order, nothing extra. */
  isExactMatch: boolean;
  /** One per expected token; level 0 callers show only `isExactMatch`. */
  slots: SlotState[];
  /** Level ≥ 3 (T086). */
  firstLetters?: string[];
  /** 0..1, matched tokens / expected tokens. */
  accuracy: number;
  /** Word-by-word alignment in sentence order: correct / wrong / missing / extra (FR-027). */
  words: WordDiff[];
}

/**
 * Aligns typed tokens to expected tokens with the longest common subsequence (in-order matches).
 * Between two matches, unmatched tokens are paired in order as `wrong`; the rest of that gap is
 * `missing` (expected side) or `extra` (typed side). Every token appears exactly once.
 */
export function alignTokens(expected: readonly string[], typed: readonly string[]): WordDiff[] {
  const n = expected.length;
  const m = typed.length;
  const width = m + 1;
  // lcs[i * width + j] = LCS length of expected[i..] and typed[j..]
  const lcs = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i * width + j] =
        expected[i] === typed[j]
          ? (lcs[(i + 1) * width + j + 1] ?? 0) + 1
          : Math.max(lcs[(i + 1) * width + j] ?? 0, lcs[i * width + j + 1] ?? 0);
    }
  }

  const out: WordDiff[] = [];
  let gapExpected: number[] = [];
  let gapTyped: number[] = [];
  const flushGap = () => {
    const pairs = Math.min(gapExpected.length, gapTyped.length);
    for (let k = 0; k < pairs; k++) {
      const ei = gapExpected[k] ?? 0;
      const ti = gapTyped[k] ?? 0;
      out.push({ state: 'wrong', expected: expected[ei] ?? '', typed: typed[ti] ?? '', expectedIndex: ei, typedIndex: ti });
    }
    for (const ei of gapExpected.slice(pairs)) {
      out.push({ state: 'missing', expected: expected[ei] ?? '', expectedIndex: ei });
    }
    for (const ti of gapTyped.slice(pairs)) {
      out.push({ state: 'extra', typed: typed[ti] ?? '', typedIndex: ti });
    }
    gapExpected = [];
    gapTyped = [];
  };

  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (expected[i] === typed[j]) {
      flushGap();
      const word = expected[i] ?? '';
      out.push({ state: 'correct', expected: word, typed: word, expectedIndex: i, typedIndex: j });
      i++;
      j++;
    } else if ((lcs[(i + 1) * width + j] ?? 0) >= (lcs[i * width + j + 1] ?? 0)) {
      gapExpected.push(i++);
    } else {
      gapTyped.push(j++);
    }
  }
  while (i < n) gapExpected.push(i++);
  while (j < m) gapTyped.push(j++);
  flushGap();
  return out;
}

/** Checks a typed answer against the expected sentence (level-0 result; T086 adds hint slots). */
export function checkAnswer(input: CheckInput): CheckResult {
  const expected = normalizeTokens(input.expected);
  const typed = normalizeTokens(input.typed);
  const words = alignTokens(expected, typed);

  const slots: SlotState[] = expected.map(() => ({ kind: 'empty' }));
  let matched = 0;
  for (const w of words) {
    if (w.state === 'correct') {
      matched++;
      slots[w.expectedIndex] = { kind: 'correct', word: w.expected, ordered: true };
    }
  }

  const isExactMatch = expected.length === typed.length && matched === expected.length;
  const accuracy = expected.length === 0 ? (typed.length === 0 ? 1 : 0) : matched / expected.length;
  return { isExactMatch, slots, accuracy, words };
}
