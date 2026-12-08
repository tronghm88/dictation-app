// Vocabulary visibility after a correction (FR-030a, research R10, data-model §2).
import { normalizeTokens } from './normalize';

/**
 * True when the normalised tokens of `itemText` appear in order (other words may be between
 * them, e.g. "pick it up" for "pick up") in the normalised `expectedText`. An item with no
 * tokens never matches.
 */
export function vocabStillMatches(itemText: string, expectedText: string): boolean {
  const item = normalizeTokens(itemText);
  if (item.length === 0) return false;
  let k = 0;
  for (const token of normalizeTokens(expectedText)) {
    if (token === item[k]) k++;
    if (k === item.length) return true;
  }
  return false;
}
