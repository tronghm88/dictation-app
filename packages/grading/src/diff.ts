// Answer checking (F-12, F-13, FR-027, FR-028; contracts/grading-lib.md).
// Level 0 gives exact match, accuracy and per-word states from an LCS alignment; levels 1–4 add
// hint slots (H-05..H-08): one slot per normalised expected token.
import type { GradingConfig } from './config';
import { normalizeTokens } from './normalize';

export type CharMark = { kind: 'ok' } | { kind: 'wrong' } | { kind: 'missing' }; // '‸'

export type SlotState =
  | { kind: 'empty' } // not typed yet ("chưa có"), never "wrong"
  | { kind: 'correct'; word: string; ordered: true }
  | { kind: 'anyPosition'; word: string } // level ≥ 2, dotted underline
  /**
   * Yellow, level ≥ 1 (H-06). `marks` run over the learner's own `typed` token: each `ok` or
   * `wrong` mark consumes the next typed letter (an extra typed letter is `wrong`), each `missing`
   * mark is a `‸` with no letter. Correct letters the learner did not type are never included.
   */
  | { kind: 'nearMiss'; typed: string; marks: CharMark[] }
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
  /**
   * One per normalised expected token (`normalizeTokens(expected)`); words are the normalised
   * tokens. Level 0 callers show only `isExactMatch`.
   */
  slots: SlotState[];
  /** Level ≥ 3: first letter of every normalised expected token (same length as `slots`). */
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

/** Levenshtein distance table between two letter arrays: d[i][j] for a[..i] and b[..j]. */
function distanceTable(a: readonly string[], b: readonly string[]): number[][] {
  const d: number[][] = [];
  for (let i = 0; i <= a.length; i++) {
    const row: number[] = [i];
    for (let j = 1; j <= b.length; j++) {
      if (i === 0) {
        row.push(j);
        continue;
      }
      const prev = d[i - 1] ?? [];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      row.push(Math.min((prev[j] ?? 0) + 1, (row[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + cost));
    }
    d.push(row);
  }
  return d;
}

/**
 * True when `typed` is a near-miss of `expected` (H-06): 1 ≤ edit distance ≤ the limit for the
 * length of the expected word, and at least one letter in common (distance below the longer
 * length, so "i" is not a near-miss of "a"). Expected words shorter than `minWordLen` letters are
 * never near-misses: typing "in" for "on" is hearing another word, and marking it would give the
 * short word away.
 */
function isNearMiss(expected: string, typed: string, config: GradingConfig): boolean {
  if (expected === typed) return false;
  const e = [...expected];
  const t = [...typed];
  const { minWordLen, shortWordMaxLen, shortMaxDistance, longMaxDistance } = config.nearMiss;
  if (e.length < minWordLen) return false;
  const limit = e.length <= shortWordMaxLen ? shortMaxDistance : longMaxDistance;
  if (Math.abs(e.length - t.length) > limit) return false;
  const dist = distanceTable(t, e)[t.length]?.[e.length] ?? Infinity;
  return dist >= 1 && dist <= limit && dist < Math.max(e.length, t.length);
}

/** Marks over the typed letters (see `SlotState` nearMiss); a missing letter becomes `‸`. */
function charMarks(typed: string, expected: string): CharMark[] {
  const t = [...typed];
  const e = [...expected];
  const d = distanceTable(t, e);
  const at = (i: number, j: number) => d[i]?.[j] ?? 0;
  const out: CharMark[] = [];
  let i = t.length;
  let j = e.length;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && t[i - 1] === e[j - 1] && at(i, j) === at(i - 1, j - 1)) {
      out.push({ kind: 'ok' });
      i--;
      j--;
    } else if (i > 0 && j > 0 && at(i, j) === at(i - 1, j - 1) + 1) {
      out.push({ kind: 'wrong' });
      i--;
      j--;
    } else if (i > 0 && at(i, j) === at(i - 1, j) + 1) {
      out.push({ kind: 'wrong' }); // extra typed letter
      i--;
    } else {
      out.push({ kind: 'missing' });
      j--;
    }
  }
  return out.reverse();
}

/** Longest in-order pairing of `a` and `b` under `match`; returns the paired items. */
function orderedPairs<A, B>(a: readonly A[], b: readonly B[], match: (x: A, y: B) => boolean): [A, B][] {
  const width = b.length + 1;
  const t = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      t[i * width + j] = match(a[i] as A, b[j] as B)
        ? (t[(i + 1) * width + j + 1] ?? 0) + 1
        : Math.max(t[(i + 1) * width + j] ?? 0, t[i * width + j + 1] ?? 0);
    }
  }
  const pairs: [A, B][] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const x = a[i] as A;
    const y = b[j] as B;
    if (match(x, y) && (t[i * width + j] ?? 0) === (t[(i + 1) * width + j + 1] ?? 0) + 1) {
      pairs.push([x, y]);
      i++;
      j++;
    } else if ((t[(i + 1) * width + j] ?? 0) >= (t[i * width + j + 1] ?? 0)) {
      i++;
    } else {
      j++;
    }
  }
  return pairs;
}

/**
 * Hint slots for levels 1–4 (H-05..H-07). Order of rules:
 * 1. ordered `correct` words from the LCS alignment (`words`);
 * 2. level ≥ 2: every other typed token, in typed order, fills the earliest free expected slot
 *    with the same token as `anyPosition` (so a repeated word shows at most as often as typed);
 * 3. near-misses: between two ordered matches, the free typed and expected tokens of that gap
 *    are paired in order (longest pairing) when the typed token is a near-miss.
 * Everything else is `empty`: untyped or unmatched slots are never "wrong".
 */
function hintSlots(
  expected: readonly string[],
  typed: readonly string[],
  words: readonly WordDiff[],
  hintLevel: number,
  config: GradingConfig,
): SlotState[] {
  const slots: SlotState[] = expected.map(() => ({ kind: 'empty' }));
  const expectedUsed = expected.map(() => false);
  const typedUsed = typed.map(() => false);
  const anchors: [number, number][] = [];
  for (const w of words) {
    if (w.state !== 'correct') continue;
    slots[w.expectedIndex] = { kind: 'correct', word: w.expected, ordered: true };
    expectedUsed[w.expectedIndex] = true;
    typedUsed[w.typedIndex] = true;
    anchors.push([w.expectedIndex, w.typedIndex]);
  }

  if (hintLevel >= 2) {
    typed.forEach((token, ti) => {
      if (typedUsed[ti]) return;
      const ei = expected.findIndex((e, k) => e === token && !expectedUsed[k]);
      if (ei < 0) return;
      slots[ei] = { kind: 'anyPosition', word: token };
      expectedUsed[ei] = true;
      typedUsed[ti] = true;
    });
  }

  let prevE = -1;
  let prevT = -1;
  for (const [ae, at] of [...anchors, [expected.length, typed.length] as [number, number]]) {
    const gapE: number[] = [];
    const gapT: number[] = [];
    for (let k = prevE + 1; k < ae; k++) if (!expectedUsed[k]) gapE.push(k);
    for (let k = prevT + 1; k < at; k++) if (!typedUsed[k]) gapT.push(k);
    if (gapE.length > 0 && gapT.length > 0) {
      const near = (ei: number, ti: number) => isNearMiss(expected[ei] ?? '', typed[ti] ?? '', config);
      for (const [ei, ti] of orderedPairs(gapE, gapT, near)) {
        const t = typed[ti] ?? '';
        slots[ei] = { kind: 'nearMiss', typed: t, marks: charMarks(t, expected[ei] ?? '') };
      }
    }
    prevE = ae;
    prevT = at;
  }
  return slots;
}

/**
 * Checks a typed answer against the expected sentence. `isExactMatch`, `accuracy` and `words`
 * do not depend on the hint level. `slots` has one entry per normalised expected token:
 * level 0 → ordered matches only; level 1 → ordered matches and near-misses (H-05, H-06);
 * level ≥ 2 → also any-position matches with repeat limits (H-07); level ≥ 3 → `firstLetters`.
 * Level 4 returns the same as level 3: "show full sentence" is an action of the caller, not a
 * slot state. Revealed words (`revealedWordIdx`, token indexes) show as `revealed` at every level
 * unless the slot is already `correct` / `anyPosition`; out-of-range indexes are ignored.
 */
export function checkAnswer(input: CheckInput): CheckResult {
  const expected = normalizeTokens(input.expected);
  const typed = normalizeTokens(input.typed);
  const words = alignTokens(expected, typed);

  let matched = 0;
  for (const w of words) if (w.state === 'correct') matched++;

  let slots: SlotState[];
  if (input.hintLevel >= 1) {
    slots = hintSlots(expected, typed, words, input.hintLevel, input.config);
  } else {
    slots = expected.map(() => ({ kind: 'empty' }));
    for (const w of words) {
      if (w.state === 'correct') slots[w.expectedIndex] = { kind: 'correct', word: w.expected, ordered: true };
    }
  }

  for (const idx of input.revealedWordIdx) {
    const slot = slots[idx];
    const word = expected[idx];
    if (!Number.isInteger(idx) || slot === undefined || word === undefined) continue;
    if (slot.kind === 'correct' || slot.kind === 'anyPosition') continue;
    slots[idx] = { kind: 'revealed', word };
  }

  const isExactMatch = expected.length === typed.length && matched === expected.length;
  const accuracy = expected.length === 0 ? (typed.length === 0 ? 1 : 0) : matched / expected.length;
  const result: CheckResult = { isExactMatch, slots, accuracy, words };
  if (input.hintLevel >= 3) result.firstLetters = expected.map((token) => [...token][0] ?? '');
  return result;
}
