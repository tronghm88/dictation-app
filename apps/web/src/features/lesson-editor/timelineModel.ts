/**
 * Pure helpers of the Timeline section (spec 005 FR-014 to FR-023). The rules themselves live in
 * `@dictation/timeline`; these only arrange their results for the list and the side panel.
 */
import { mapPosition, ms } from '@dictation/timeline';
import type { FlagCode, ProblemCode, Sentence, TimelineProblem } from '@dictation/timeline';

export interface RowProblem {
  code: ProblemCode;
  wordIndex?: number;
}

/** Blocking problems per row; `no_sentences` (index `null`) belongs to no row. */
export function problemsByRow(problems: readonly TimelineProblem[], length: number): RowProblem[][] {
  const rows: RowProblem[][] = Array.from({ length }, () => []);
  for (const p of problems) {
    if (p.index === null) continue;
    rows[p.index]?.push(p.wordIndex === undefined ? { code: p.code } : { code: p.code, wordIndex: p.wordIndex });
  }
  return rows;
}

/** Marks that put a row into "Chỉ hiện câu cần xem" (FR-015): the row chips, reports, problems. */
const reviewFlags: ReadonlySet<FlagCode> = new Set(['empty', 'silence', 'too_long', 'overlap', 'gap']);

export function needsReview(flags: readonly FlagCode[], reports: number, problems: readonly RowProblem[]): boolean {
  return reports > 0 || problems.length > 0 || flags.some((f) => reviewFlags.has(f));
}

/** Words cut by the start or the end (the `cut_word` flag, per word). */
export function cutWords(s: Sentence): number[] {
  const start = ms(s.start);
  const end = ms(s.end);
  const inside = (t: number, ws: number, we: number) => ws < t && t < we;
  return s.words.flatMap((w, i) => {
    const ws = ms(w.start);
    const we = ms(w.end);
    return inside(start, ws, we) || inside(end, ws, we) ? [i] : [];
  });
}

/** Words whose middle is outside the sentence (the `word_outside` flag, per word). */
export function outsideWords(s: Sentence): number[] {
  const start = ms(s.start);
  const end = ms(s.end);
  return s.words.flatMap((w, i) => {
    const mid = (ms(w.start) + ms(w.end)) / 2;
    return mid < start || mid > end ? [i] : [];
  });
}

/**
 * The word gap nearest to `time` (shortcut `S`): the index of the word the split goes after, or
 * `null` when the sentence has fewer than two words.
 */
export function gapNearest(s: Sentence, time: number): number | null {
  if (s.words.length < 2) return null;
  let best = 0;
  let bestDistance = Infinity;
  for (let i = 0; i < s.words.length - 1; i++) {
    const a = s.words[i]!;
    const b = s.words[i + 1]!;
    const lo = Math.min(a.end, b.start);
    const hi = Math.max(a.end, b.start);
    const distance = time < lo ? lo - time : time > hi ? time - hi : 0;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = i;
    }
  }
  return best;
}

/** Open reports per row: a sentence keeps the count of its stored id; new sentences have none. */
export function reportsByRow(sentences: readonly Sentence[], byId: ReadonlyMap<string, number>): number[] {
  return sentences.map((s) => (s.id !== undefined ? (byId.get(s.id) ?? 0) : 0));
}

/**
 * Index of the sentence that covers the time `t` (spec 005 FR-035, research R9): the sentence that
 * contains it, else the next one, else the last (the rule of `mapPosition`, FR-030). Used to open a
 * report whose sentence was retired: `t` is the reported sentence's start. `null` when the list is
 * empty.
 */
export function sentenceAt(sentences: readonly Sentence[], t: number): number | null {
  if (sentences.length === 0) return null;
  return mapPosition([{ start: t, end: t, words: [] }], sentences, 0);
}
