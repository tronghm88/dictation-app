/**
 * Warning marks of a Timeline row (FR-015, clarification U1). Flags never block a save and never
 * change a sentence or move a word; they only tell the moderator where to look.
 * ("open reports" is also a mark in FR-015, but it comes from the api, not from the timeline.)
 */
import { ms } from './time';
import type { FlagCode, Sentence, TimelineConfig } from './types';

/** Flags in this fixed order, so a row always lists them the same way. */
const order: readonly FlagCode[] = [
  'empty',
  'silence',
  'too_long',
  'overlap',
  'gap',
  'cut_word',
  'word_outside',
];

/**
 * Flags of `sentence`, given the `next` sentence (or `undefined` for the last one):
 * - `empty`: no words;
 * - `silence`: a stretch longer than `silenceS` inside `[start, end]` that no word covers, also
 *   between the start and the first word and between the last word and the end;
 * - `too_long`: longer than `longSentenceS` seconds or more than `longSentenceWords` words;
 * - `overlap`: the next sentence starts before this one ends (touching is fine);
 * - `gap`: more than `gapS` seconds until the next sentence starts;
 * - `cut_word`: the start or the end lies strictly inside a word;
 * - `word_outside`: a word's middle point is before the start or after the end.
 * Times are compared to the millisecond.
 */
export function flags(sentence: Sentence, next: Sentence | undefined, cfg: TimelineConfig): FlagCode[] {
  const out = new Set<FlagCode>();
  const start = ms(sentence.start);
  const end = ms(sentence.end);
  const words = sentence.words.map((w) => ({ start: ms(w.start), end: ms(w.end) }));

  if (words.length === 0) out.add('empty');
  else if (longestSilence(start, end, words) > ms(cfg.silenceS)) out.add('silence');

  if (end - start > ms(cfg.longSentenceS) || words.length > cfg.longSentenceWords) out.add('too_long');

  if (next) {
    const nextStart = ms(next.start);
    if (nextStart < end) out.add('overlap');
    if (nextStart - end > ms(cfg.gapS)) out.add('gap');
  }

  const inside = (t: number, w: { start: number; end: number }) => w.start < t && t < w.end;
  if (words.some((w) => inside(start, w) || inside(end, w))) out.add('cut_word');
  if (words.some((w) => (w.start + w.end) / 2 < start || (w.start + w.end) / 2 > end))
    out.add('word_outside');

  return order.filter((f) => out.has(f));
}

/** Longest time (ms) inside `[start, end]` not covered by any word (words clipped to the sentence). */
function longestSilence(
  start: number,
  end: number,
  words: ReadonlyArray<{ start: number; end: number }>,
): number {
  const sorted = [...words].sort((x, y) => x.start - y.start);
  let cursor = start;
  let longest = 0;
  for (const w of sorted) {
    const ws = Math.min(Math.max(w.start, start), end);
    const we = Math.min(Math.max(w.end, start), end);
    if (ws > cursor) longest = Math.max(longest, ws - cursor);
    cursor = Math.max(cursor, we);
  }
  return Math.max(longest, end - cursor);
}

/**
 * Flags of every row of a timeline. An overlap marks both sentences (the earlier one through
 * `flags`, the later one here).
 */
export function timelineFlags(sentences: readonly Sentence[], cfg: TimelineConfig): FlagCode[][] {
  return sentences.map((s, i) => {
    const own = new Set(flags(s, sentences[i + 1], cfg));
    const prev = sentences[i - 1];
    if (prev && ms(s.start) < ms(prev.end)) own.add('overlap');
    return order.filter((f) => own.has(f));
  });
}
