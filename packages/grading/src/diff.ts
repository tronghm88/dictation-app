// Answer checking (F-12, F-13, FR-027, FR-028; contracts/grading-lib.md).
// Level 0 gives exact match, accuracy and per-word states from an LCS alignment; levels 1–4 add
// hint slots (H-05..H-08). Grading is token-based; slots are one per ORIGINAL word of the
// sentence (`displayWords`, owner decision 2026-12-10), built from the token results.
import type { GradingConfig } from './config';
import { normalizeTokens } from './normalize';
import { type DisplayWord, displayWords } from './words';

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
  /**
   * Level ≥ 1: the learner's own token that took the place of this word and is none of the above
   * (#20261211-090000). Drawn in red, struck through, over the word's placeholder.
   */
  | { kind: 'wrong'; typed: string }
  | { kind: 'revealed'; word: string }; // shown in blue (H-08)

/**
 * A typed token that has no slot (#20261211-090000): drawn struck through between the slots,
 * after original word `afterWord` (−1 = before the first word).
 */
export interface ExtraWord {
  afterWord: number;
  typed: string;
}

/** Where a slot sits in the sentence: the punctuation drawn around it and its size. */
export interface WordFrame {
  /** Punctuation drawn before the slot (e.g. `"`, `(`), never inside it. */
  before: string;
  /** Punctuation drawn after the slot (e.g. `.`, `,"`), never inside it. */
  after: string;
  /** Characters of the original word (placeholder size): `I'm` → 3, `20` → 2. */
  length: number;
}

/**
 * One slot per original word. `word` of `correct` / `anyPosition` / `revealed` is the original
 * word as written (`Doug`, `I'm`, `20`); `empty` carries only its frame, never word content.
 */
export type WordSlot = SlotState & WordFrame;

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
  /** Indexes of ORIGINAL words (`displayWords(expected)`); invalid ones are ignored. */
  revealedWordIdx: number[];
  config: GradingConfig;
}

export interface CheckResult {
  /** 100% after normalisation (F-13): same tokens, same order, nothing extra. */
  isExactMatch: boolean;
  /**
   * One per original word of `expected` (`displayWords(expected)`). Level 0 callers show only
   * `isExactMatch`.
   */
  slots: WordSlot[];
  /** Level ≥ 3: first character of every original word, without leading punctuation (same length as `slots`). */
  firstLetters?: string[];
  /** Level ≥ 1: typed tokens without a slot, in typed order (empty at level 0). */
  extras: ExtraWord[];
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
    } else if ((lcs[(i + 1) * width + j] ?? 0) > (lcs[i * width + j + 1] ?? 0)) {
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

/** Levenshtein distance in characters. */
export function editDistance(a: string, b: string): number {
  const x = [...a];
  const y = [...b];
  return distanceTable(x, y)[x.length]?.[y.length] ?? 0;
}

/**
 * Pairs the unmatched tokens between two matched words in order, the most similar ones together
 * (same rule as the hint slots, `pairWrong`). `related` pairs, e.g. two forms of one word, win over
 * pairs that only look alike. Indexes point into the two given lists.
 */
export function pairTokens(
  expected: readonly string[],
  typed: readonly string[],
  related: (e: string, t: string) => boolean,
): { ei?: number; ti?: number }[] {
  return pairWrong(
    expected.map((_, i) => i),
    typed.map((_, i) => i),
    expected,
    typed,
    expected.map(() => true),
    related,
  );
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
 * Token states for levels 1–4 (H-05..H-07), one per normalised expected token; `checkAnswer`
 * groups them into word slots. Order of rules:
 * 1. ordered `correct` words from the LCS alignment (`words`);
 * 2. level ≥ 2: every other typed token, in typed order, fills the earliest free expected slot
 *    with the same token as `anyPosition` (so a repeated word shows at most as often as typed);
 * 3. near-misses: between two ordered matches, the free typed and expected tokens of that gap
 *    are paired in order (longest pairing) when the typed token is a near-miss.
 * 4. wrong / extra (#20261211-090000): between two anchors (ordered matches and near-misses), the
 *    still free tokens are aligned in order at least cost (`pairWrong`); a paired typed token is
 *    `wrong` in that slot, an unpaired one is extra. After the last anchor the learner may not
 *    have finished, so the typed tokens there only go to the next free slots.
 * Untyped slots stay `empty`, never "wrong". Only tokens with `pairable` (a word of one token)
 * take a wrong word.
 */
function hintSlots(
  expected: readonly string[],
  typed: readonly string[],
  words: readonly WordDiff[],
  hintLevel: number,
  config: GradingConfig,
  pairable: readonly boolean[],
): { slots: SlotState[]; extras: { typedIndex: number; afterToken: number }[] } {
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

  const gaps = (list: readonly [number, number][]) => {
    const out: { gapE: number[]; gapT: number[]; prevE: number; open: boolean }[] = [];
    let prevE = -1;
    let prevT = -1;
    for (const [ae, at] of [...list, [expected.length, typed.length] as [number, number]]) {
      const gapE: number[] = [];
      const gapT: number[] = [];
      for (let k = prevE + 1; k < ae; k++) if (!expectedUsed[k]) gapE.push(k);
      for (let k = prevT + 1; k < at; k++) if (!typedUsed[k]) gapT.push(k);
      out.push({ gapE, gapT, prevE, open: ae === expected.length && at === typed.length });
      prevE = ae;
      prevT = at;
    }
    return out;
  };

  const near = (ei: number, ti: number) => isNearMiss(expected[ei] ?? '', typed[ti] ?? '', config);
  const nearAnchors: [number, number][] = [];
  for (const { gapE, gapT } of gaps(anchors)) {
    if (gapE.length === 0 || gapT.length === 0) continue;
    for (const [ei, ti] of orderedPairs(gapE, gapT, near)) {
      const t = typed[ti] ?? '';
      slots[ei] = { kind: 'nearMiss', typed: t, marks: charMarks(t, expected[ei] ?? '') };
      expectedUsed[ei] = true;
      typedUsed[ti] = true;
      nearAnchors.push([ei, ti]);
    }
  }

  // Ordered matches and near-misses are both in sentence and typed order, so merged they still are.
  const allAnchors = [...anchors, ...nearAnchors].sort((a, b) => a[0] - b[0]);
  const extras: { typedIndex: number; afterToken: number }[] = [];
  for (const { gapE, gapT, prevE, open } of gaps(allAnchors)) {
    if (gapT.length === 0) continue;
    let candidates = gapE;
    if (open) {
      // Unfinished end: only as many next free slots as typed tokens (tokens of longer words ride along).
      let room = gapT.length;
      const end = gapE.findIndex((ei) => pairable[ei] && --room < 0);
      candidates = end < 0 ? gapE : gapE.slice(0, end);
    }
    let after = prevE;
    for (const step of pairWrong(candidates, gapT, expected, typed, pairable)) {
      if (step.ei !== undefined) after = step.ei;
      if (step.ti === undefined) continue;
      if (step.ei === undefined) {
        extras.push({ typedIndex: step.ti, afterToken: after });
      } else {
        slots[step.ei] = { kind: 'wrong', typed: typed[step.ti] ?? '' };
      }
    }
  }
  return { slots, extras };
}

/**
 * In-order alignment of free expected tokens `gapE` and typed tokens `gapT` at least cost: a pair
 * costs `distance / longer length` (0..1), an unpaired token costs 1, so as many tokens as possible
 * are paired and the most similar ones are chosen. A token that is not `pairable` is never paired.
 * Steps come in order; ties prefer a pair, then an unpaired expected token.
 */
function pairWrong(
  gapE: readonly number[],
  gapT: readonly number[],
  expected: readonly string[],
  typed: readonly string[],
  pairable: readonly boolean[],
  related: (e: string, t: string) => boolean = () => false,
): { ei?: number; ti?: number }[] {
  const n = gapE.length;
  const m = gapT.length;
  const pairCost = (i: number, j: number) => {
    const ei = gapE[i] ?? 0;
    if (!pairable[ei]) return Infinity;
    if (related(expected[ei] ?? '', typed[gapT[j] ?? 0] ?? '')) return 0;
    const e = [...(expected[ei] ?? '')];
    const t = [...(typed[gapT[j] ?? 0] ?? '')];
    const dist = distanceTable(e, t)[e.length]?.[t.length] ?? 0;
    return dist / Math.max(e.length, t.length, 1);
  };
  // best[i][j] = least cost of aligning gapE[i..] with gapT[j..]
  const best: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  const at = (i: number, j: number) => best[i]?.[j] ?? 0;
  for (let i = n; i >= 0; i--) {
    for (let j = m; j >= 0; j--) {
      if (i === n && j === m) continue;
      let v = Infinity;
      if (i < n && j < m) v = Math.min(v, pairCost(i, j) + at(i + 1, j + 1));
      if (i < n) v = Math.min(v, 1 + at(i + 1, j));
      if (j < m) v = Math.min(v, 1 + at(i, j + 1));
      (best[i] as number[])[j] = v;
    }
  }
  const EPS = 1e-9;
  const steps: { ei?: number; ti?: number }[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    const here = at(i, j);
    if (i < n && j < m && Math.abs(pairCost(i, j) + at(i + 1, j + 1) - here) < EPS) {
      steps.push({ ei: gapE[i], ti: gapT[j] });
      i++;
      j++;
    } else if (i < n && Math.abs(1 + at(i + 1, j) - here) < EPS) {
      steps.push({ ei: gapE[i] });
      i++;
    } else {
      steps.push({ ti: gapT[j] });
      j++;
    }
  }
  return steps;
}

/**
 * Slot of one original word from the states of its tokens: `correct` when every token is an
 * ordered match; `anyPosition` when every token is matched and at least one only by any position;
 * `nearMiss` only for a word of one token; otherwise `empty` (a partly matched word shows nothing).
 */
function wordState(word: DisplayWord, tokens: readonly SlotState[]): SlotState {
  const states = word.tokenIdx.map((k) => tokens[k] ?? { kind: 'empty' as const });
  if (states.every((t) => t.kind === 'correct')) return { kind: 'correct', word: word.text, ordered: true };
  if (states.every((t) => t.kind === 'correct' || t.kind === 'anyPosition')) {
    return { kind: 'anyPosition', word: word.text };
  }
  const only = states.length === 1 ? states[0] : undefined;
  if (only?.kind === 'nearMiss' || only?.kind === 'wrong') return only;
  return { kind: 'empty' };
}

/**
 * Checks a typed answer against the expected sentence. `isExactMatch`, `accuracy` and `words`
 * are token-based and do not depend on the hint level. `slots` has one entry per original word
 * (`displayWords(expected)`), built from token states:
 * level 0 → ordered matches only; level 1 → ordered matches and near-misses (H-05, H-06);
 * level ≥ 2 → also any-position matches with repeat limits (H-07); level ≥ 3 → `firstLetters`.
 * Level 4 returns the same as level 3: "show full sentence" is an action of the caller, not a
 * slot state. Revealed words (`revealedWordIdx`, original word indexes) show as `revealed` at
 * every level unless the slot is already `correct` / `anyPosition`; invalid indexes are ignored.
 */
export function checkAnswer(input: CheckInput): CheckResult {
  const expected = normalizeTokens(input.expected);
  const typed = normalizeTokens(input.typed);
  const words = alignTokens(expected, typed);
  const frame = displayWords(input.expected);

  let matched = 0;
  for (const w of words) if (w.state === 'correct') matched++;

  const wordOfToken: number[] = [];
  frame.forEach((w, wi) => w.tokenIdx.forEach((k) => (wordOfToken[k] = wi)));
  const pairable = expected.map((_, k) => frame[wordOfToken[k] ?? -1]?.tokenIdx.length === 1);

  let tokenSlots: SlotState[];
  let extras: ExtraWord[] = [];
  if (input.hintLevel >= 1) {
    const hints = hintSlots(expected, typed, words, input.hintLevel, input.config, pairable);
    tokenSlots = hints.slots;
    extras = hints.extras.map((x) => ({
      afterWord: x.afterToken < 0 ? -1 : (wordOfToken[x.afterToken] ?? -1),
      typed: typed[x.typedIndex] ?? '',
    }));
  } else {
    tokenSlots = expected.map(() => ({ kind: 'empty' }));
    for (const w of words) {
      if (w.state === 'correct') tokenSlots[w.expectedIndex] = { kind: 'correct', word: w.expected, ordered: true };
    }
  }

  const revealed = new Set(input.revealedWordIdx.filter((i) => Number.isInteger(i) && i >= 0 && i < frame.length));
  const slots: WordSlot[] = frame.map((w, i) => {
    let state = wordState(w, tokenSlots);
    if (revealed.has(i) && state.kind !== 'correct' && state.kind !== 'anyPosition') {
      state = { kind: 'revealed', word: w.text };
    }
    return { ...state, before: w.before, after: w.after, length: [...w.text].length };
  });

  const isExactMatch = expected.length === typed.length && matched === expected.length;
  const accuracy = expected.length === 0 ? (typed.length === 0 ? 1 : 0) : matched / expected.length;
  const result: CheckResult = { isExactMatch, slots, extras, accuracy, words };
  if (input.hintLevel >= 3) result.firstLetters = frame.map((w) => [...w.text][0] ?? '');
  return result;
}
