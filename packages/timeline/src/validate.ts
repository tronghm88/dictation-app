/**
 * Save-blocking checks of a timeline (FR-023, data-model §3). The web editor runs them for instant
 * feedback; the api runs the same function on save and never trusts the client (research R5).
 *
 * Allowed (not a problem): touching sentences (next start = previous end); a word cut by an edge
 * or a word outside `[start, end]` — those are warning flags only (clarification U1).
 */
import { ms } from './time';
import type { Sentence, TimelineProblem } from './types';
import { maxWordLength, wordLength } from './words';

/**
 * Every blocking problem, in sentence order (for one sentence: `end_before_start`, `overlap`,
 * `outside_media`, `no_words`, then word problems). An empty list means the timeline can be saved.
 */
export function validateTimeline(sentences: readonly Sentence[], durationS: number): TimelineProblem[] {
  if (sentences.length === 0)
    return [{ index: null, code: 'no_sentences', detail: 'A lesson needs at least one sentence' }];
  const problems: TimelineProblem[] = [];
  const mediaEnd = ms(durationS);
  sentences.forEach((s, index) => {
    const start = ms(s.start);
    const end = ms(s.end);
    if (!(end > start))
      problems.push({ index, code: 'end_before_start', detail: 'The sentence ends before or at its start' });
    const prev = sentences[index - 1];
    if (prev && start < ms(prev.end)) {
      problems.push({ index, code: 'overlap', detail: `The sentence starts before sentence ${index} ends` });
    }
    if (!(start >= 0) || !(end <= mediaEnd)) {
      problems.push({ index, code: 'outside_media', detail: 'The sentence is outside the media length' });
    }
    if (s.words.length === 0) problems.push({ index, code: 'no_words', detail: 'The sentence has no words' });
    s.words.forEach((w, wordIndex) => {
      if (wordLength(w.w) > maxWordLength) {
        problems.push({
          index,
          code: 'word_too_long',
          wordIndex,
          detail: `A word is longer than ${maxWordLength} characters`,
        });
      }
      const before = s.words[wordIndex - 1];
      if (ms(w.end) < ms(w.start) || (before && ms(w.start) < ms(before.start))) {
        problems.push({
          index,
          code: 'words_out_of_order',
          wordIndex,
          detail: 'The words are not in time order',
        });
      }
    });
  });
  return problems;
}
