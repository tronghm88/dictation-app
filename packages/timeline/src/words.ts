/** Rules for one typed word (FR-024, data-model §3, spec Edge Cases). */

/** Longest accepted word, in characters (Unicode code points). */
export const maxWordLength = 50;

export type WordProblem = 'empty' | 'too_long' | 'whitespace' | 'punctuation_only';

/** Number of Unicode code points (an emoji or accented letter counts once). */
export const wordLength = (w: string): number => [...w].length;

/**
 * Why a typed word is not accepted, or `null` when it is: 1–50 characters, no whitespace, and at
 * least one letter or digit (a word of only punctuation or symbols, such as "..." or "—", is
 * refused).
 */
export function wordProblem(w: string): WordProblem | null {
  if (w.length === 0) return 'empty';
  if (/\s/u.test(w)) return 'whitespace';
  if (wordLength(w) > maxWordLength) return 'too_long';
  if (!/[\p{L}\p{N}]/u.test(w)) return 'punctuation_only';
  return null;
}
