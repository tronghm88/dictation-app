// Word error types of one answer (F-31, FR-061, research R10). Simple fixed rules only, first
// match wins: word_boundary, missing_function_word, missing / extra, inflection, spelling,
// wrong_word. There is no sound-alike type: that is judged by the AI report (FR-065a).
import functionWordsData from '../data/function-words.json';
import { alignTokens, editDistance, pairTokens } from './diff';
import { normalizeTokens } from './normalize';

export type ErrorType =
  | 'word_boundary'
  | 'missing_function_word'
  | 'missing'
  | 'extra'
  | 'inflection'
  | 'spelling'
  | 'wrong_word';

export interface WordError {
  /**
   * Index in `normalizeTokens(expected)`: the (first) expected token, or for `extra` the number
   * of expected tokens before the extra word.
   */
  wordIndex: number;
  /** Normalised token(s); empty for `extra`. Two or three tokens joined by a space for `word_boundary`. */
  expected: string;
  /** Normalised token(s); empty for a missing word. */
  typed: string;
  errorType: ErrorType;
}

const FUNCTION_WORDS: ReadonlySet<string> = new Set(functionWordsData as string[]);
const SUFFIXES = ["'s", 'ing', 'ed', 'es', 's', 'd'] as const;
/** Words split into (or joined from) at most this many parts are a boundary error. */
const MAX_BOUNDARY_PARTS = 3;
const SPELLING_MAX_DISTANCE = 2;

/** The word without each ending it has. An "s" after "s" is not an ending: "clas" is a misspelt "class". */
const stems = (word: string, minLen: number): string[] =>
  SUFFIXES.filter((s) => word.endsWith(s) && word.length - s.length >= minLen)
    .map((s) => ({ s, stem: word.slice(0, -s.length) }))
    .filter(({ s, stem }) => s !== 's' || !stem.endsWith('s'))
    .map(({ stem }) => stem);

/** `want` / `wanted`, or two endings of one stem: `wants` / `wanted`. */
function differsBySuffix(a: string, b: string): boolean {
  if (stems(a, 2).includes(b) || stems(b, 2).includes(a)) return true;
  const other = new Set(stems(b, 3));
  return stems(a, 3).some((s) => other.has(s));
}

function pairType(expected: string, typed: string): ErrorType {
  if (differsBySuffix(expected, typed)) return 'inflection';
  const distance = editDistance(expected, typed);
  // below the longer length: at least one letter in common ("i" is not a misspelt "a")
  if (distance <= SPELLING_MAX_DISTANCE && distance < Math.max(expected.length, typed.length)) return 'spelling';
  return 'wrong_word';
}

interface Boundary {
  e: number;
  eLen: number;
  t: number;
  tLen: number;
}

/** First place in the gap where 2–3 tokens of one side, joined, are one token of the other side. */
function findBoundary(expected: readonly string[], typed: readonly string[]): Boundary | null {
  for (let e = 0; e < expected.length; e++) {
    for (let t = 0; t < typed.length; t++) {
      for (let n = 2; n <= MAX_BOUNDARY_PARTS; n++) {
        if (e + n <= expected.length && expected.slice(e, e + n).join('') === typed[t]) return { e, eLen: n, t, tLen: 1 };
        if (t + n <= typed.length && typed.slice(t, t + n).join('') === expected[e]) return { e, eLen: 1, t, tLen: n };
      }
    }
  }
  return null;
}

/** Errors of the tokens between two matched words. `at` = index of `expected[0]` in the sentence. */
function gapErrors(expected: readonly string[], typed: readonly string[], at: number): WordError[] {
  if (expected.length === 0 && typed.length === 0) return [];
  const b = findBoundary(expected, typed);
  if (b) {
    return [
      ...gapErrors(expected.slice(0, b.e), typed.slice(0, b.t), at),
      {
        wordIndex: at + b.e,
        expected: expected.slice(b.e, b.e + b.eLen).join(' '),
        typed: typed.slice(b.t, b.t + b.tLen).join(' '),
        errorType: 'word_boundary',
      },
      ...gapErrors(expected.slice(b.e + b.eLen), typed.slice(b.t + b.tLen), at + b.e + b.eLen),
    ];
  }
  let before = at;
  return pairTokens(expected, typed, differsBySuffix).map(({ ei, ti }): WordError => {
    const e = ei === undefined ? '' : (expected[ei] ?? '');
    const t = ti === undefined ? '' : (typed[ti] ?? '');
    if (ei === undefined) return { wordIndex: before, expected: '', typed: t, errorType: 'extra' };
    before = at + ei + 1;
    if (ti === undefined) {
      return { wordIndex: at + ei, expected: e, typed: '', errorType: FUNCTION_WORDS.has(e) ? 'missing_function_word' : 'missing' };
    }
    return { wordIndex: at + ei, expected: e, typed: t, errorType: pairType(e, t) };
  });
}

/** Word errors of `typed` against `expected`, in sentence order; empty when the answer is correct. */
export function classifyErrors(expected: string, typed: string): WordError[] {
  const e = normalizeTokens(expected);
  const t = normalizeTokens(typed);
  const errors: WordError[] = [];
  let fromE = 0;
  let fromT = 0;
  for (const w of alignTokens(e, t)) {
    if (w.state !== 'correct') continue;
    errors.push(...gapErrors(e.slice(fromE, w.expectedIndex), t.slice(fromT, w.typedIndex), fromE));
    fromE = w.expectedIndex + 1;
    fromT = w.typedIndex + 1;
  }
  errors.push(...gapErrors(e.slice(fromE), t.slice(fromT), fromE));
  return errors;
}
