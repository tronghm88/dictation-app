import { classifyErrors, normalizeTokens, type WordError } from '@dictation/grading';

/** Longer texts are not a dictated sentence; comparing them would block the api for too long. */
const MAX_TOKENS = 100;
const EMAIL_LIKE = /\S@\S/;

/**
 * Word errors of the first check that may be stored (FR-061). An answer with an email address is
 * not classified at all: its parts would be stored as ordinary words, and a repeated part could
 * then be sent to the AI (FR-065b).
 */
export function firstCheckErrors(expected: string, typed: string): WordError[] {
  if (EMAIL_LIKE.test(typed)) return [];
  if (normalizeTokens(expected).length > MAX_TOKENS || normalizeTokens(typed).length > MAX_TOKENS) return [];
  return classifyErrors(expected, typed);
}
