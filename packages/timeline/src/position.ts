/**
 * FR-030: where a learner's current position goes after a timeline save.
 */
import { ms } from './time';
import type { Sentence } from './types';

/**
 * The index in `newSentences` of the sentence that contains the start time of
 * `oldSentences[oldIdx]` (`start ≤ t < end`; on a touching edge, the sentence that starts there);
 * when no sentence contains it (the old sentence was in a deleted stretch), the next sentence
 * after it; after the end of the new timeline, the last sentence. `oldIdx` outside the old list
 * is clamped to it. Returns 0 when either list is empty.
 */
export function mapPosition(
  oldSentences: readonly Sentence[],
  newSentences: readonly Sentence[],
  oldIdx: number,
): number {
  if (oldSentences.length === 0 || newSentences.length === 0) return 0;
  const i = Math.min(Math.max(Math.trunc(oldIdx) || 0, 0), oldSentences.length - 1);
  const t = ms(oldSentences[i]!.start);
  const containing = newSentences.findIndex((s) => ms(s.start) <= t && t < ms(s.end));
  if (containing >= 0) return containing;
  const next = newSentences.findIndex((s) => ms(s.start) > t);
  return next >= 0 ? next : newSentences.length - 1;
}
