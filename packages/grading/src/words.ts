// Original words of a sentence for the hint word frame (owner decision 2026-12-10;
// contracts/grading-lib.md "Hint slots"). Grading stays token-based: each original word lists
// the normalised tokens it produces, so slots can be built per word from token results.
import { normalizeTokens } from './normalize';

export interface DisplayWord {
  /** The word as written, without punctuation before or after it: `I'm`, `20`, `Doug`. */
  text: string;
  /** Punctuation shown before the word (e.g. `"`, `(`), outside its slot. */
  before: string;
  /** Punctuation shown after the word (e.g. `.`, `,"`), outside its slot. */
  after: string;
  /** Indexes into `normalizeTokens(sentence)` of the tokens this word produces (one or more). */
  tokenIdx: number[];
}

/** Leading non-letter/digit chars, the word (letters, digits, combining marks inside), trailing rest. */
const WORD_PARTS = /^([^\p{L}\p{N}]*)(.*?)([^\p{L}\p{N}\p{M}]*)$/su;

/**
 * Groups `tokenize(text)` by the whitespace-separated words of `text`. A word that gives no
 * token (punctuation only, e.g. `—`) is added to the `after` of the word before it, or to the
 * `before` of the next word at the start of the sentence. If the tokens of the words, joined in
 * order, are not exactly `tokenize(text)` (never seen with `normalizeTokens`), the result falls
 * back to one word per token, shown as the token, so slots and indexes always stay valid.
 * Exported for tests; use `displayWords`.
 */
export function groupWords(text: string, tokenize: (s: string) => string[]): DisplayWord[] {
  const all = tokenize(text);
  const words: DisplayWord[] = [];
  let pendingBefore = '';
  let next = 0;
  let consistent = true;
  for (const raw of text.split(/\s+/u)) {
    if (!raw) continue;
    const tokens = tokenize(raw);
    if (tokens.length === 0) {
      const last = words.at(-1);
      if (last) last.after += ` ${raw}`;
      else pendingBefore += `${raw} `;
      continue;
    }
    for (const [k, token] of tokens.entries()) if (all[next + k] !== token) consistent = false;
    const m = WORD_PARTS.exec(raw);
    words.push({
      text: m?.[2] ?? raw,
      before: pendingBefore + (m?.[1] ?? ''),
      after: m?.[3] ?? '',
      tokenIdx: tokens.map((_, k) => next + k),
    });
    pendingBefore = '';
    next += tokens.length;
  }
  if (consistent && next === all.length) return words;
  return all.map((token, i) => ({ text: token, before: '', after: '', tokenIdx: [i] }));
}

/**
 * The original words of `text` (whitespace split), each with the indexes of the
 * `normalizeTokens(text)` tokens it produces. Invariant (tested): the `tokenIdx` of all words,
 * in order, are `0 .. normalizeTokens(text).length - 1`. Hint slots and `revealedWordIdx` use
 * the indexes of this list.
 */
export function displayWords(text: string): DisplayWord[] {
  return groupWords(text, normalizeTokens);
}
