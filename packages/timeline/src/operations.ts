/**
 * Editing operations of the lesson timeline (spec 005 FR-017 to FR-024, research R4, R5).
 *
 * Every operation takes the whole sentence list and returns a NEW list; the input is never
 * changed, so the web editor can keep each step for undo/redo. Sentences and words that an
 * operation does not touch are the same objects in the result.
 *
 * `id` rules: split and merge make new sentences (no `id`, the server inserts new rows);
 * set start/end, word edits and word moves keep the `id` (the server sees a changed sentence).
 * No operation ever moves a word in time because of an edge (clarification U1).
 */
import { roundMs } from './time';
import type { Sentence, TimelineConfig, Word } from './types';
import { wordProblem } from './words';

export type OperationErrorCode =
  | 'no_sentence'
  | 'bad_split'
  | 'no_next'
  | 'no_previous'
  | 'last_word'
  | 'no_words'
  | 'invalid_word'
  | 'bad_edit';

/** Thrown when an operation is not possible (the editor should not offer it). */
export class TimelineOperationError extends Error {
  constructor(
    readonly code: OperationErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'TimelineOperationError';
  }
}

/** Shortest sentence that `setStart`/`setEnd` leave (keeps `start < end`). */
export const minSentenceS = 0.01;

const at = (sentences: readonly Sentence[], index: number): Sentence => {
  const s = Number.isInteger(index) ? sentences[index] : undefined;
  if (!s) throw new TimelineOperationError('no_sentence', `No sentence at index ${index}`);
  return s;
};

const replaceAt = (
  sentences: readonly Sentence[],
  index: number,
  count: number,
  ...items: Sentence[]
): Sentence[] => [...sentences.slice(0, index), ...items, ...sentences.slice(index + count)];

/** The sentence without its `id` (a new sentence). */
const fresh = (start: number, end: number, words: Word[]): Sentence => ({ start, end, words });

/** Same sentence (keeps `id` when present) with other fields. */
const withFields = (s: Sentence, patch: Partial<Omit<Sentence, 'id'>>): Sentence => ({ ...s, ...patch });

/**
 * FR-018: split sentence `index` between word `afterWord` and word `afterWord + 1`. Part 1 keeps
 * the start and ends at word `afterWord`'s end; part 2 starts at word `afterWord + 1`'s start and
 * keeps the end. Both parts are new sentences (no `id`).
 */
export function split(sentences: readonly Sentence[], index: number, afterWord: number): Sentence[] {
  const s = at(sentences, index);
  if (!Number.isInteger(afterWord) || afterWord < 0 || afterWord >= s.words.length - 1) {
    throw new TimelineOperationError('bad_split', 'A sentence can only be split between two of its words');
  }
  const left = s.words.slice(0, afterWord + 1);
  const right = s.words.slice(afterWord + 1);
  const p1 = fresh(s.start, left[left.length - 1]!.end, left);
  const p2 = fresh(right[0]!.start, s.end, right);
  return replaceAt(sentences, index, 1, p1, p2);
}

/** FR-019: merge sentence `index` with the next one: words joined, start of the first, end of the second. */
export function merge(sentences: readonly Sentence[], index: number): Sentence[] {
  const a = at(sentences, index);
  const b = sentences[index + 1];
  if (!b) throw new TimelineOperationError('no_next', 'There is no next sentence to merge with');
  return replaceAt(sentences, index, 2, fresh(a.start, b.end, [...a.words, ...b.words]));
}

/**
 * FR-020: move the first word of sentence `index` to the end of the previous sentence. The
 * previous sentence's end grows to cover the word; this sentence starts at its new first word.
 */
export function moveFirstWordToPrevious(sentences: readonly Sentence[], index: number): Sentence[] {
  const s = at(sentences, index);
  const prev = sentences[index - 1];
  if (index === 0 || !prev) throw new TimelineOperationError('no_previous', 'There is no previous sentence');
  if (s.words.length < 2)
    throw new TimelineOperationError('last_word', 'A sentence keeps at least one word; merge instead');
  const [moved, ...rest] = s.words as [Word, ...Word[]];
  return replaceAt(
    sentences,
    index - 1,
    2,
    withFields(prev, { end: Math.max(prev.end, moved.end), words: [...prev.words, moved] }),
    withFields(s, { start: rest[0]!.start, words: rest }),
  );
}

/**
 * FR-020: move the last word of sentence `index` to the start of the next sentence. The next
 * sentence's start moves back to cover the word; this sentence ends at its new last word.
 */
export function moveLastWordToNext(sentences: readonly Sentence[], index: number): Sentence[] {
  const s = at(sentences, index);
  const next = sentences[index + 1];
  if (!next) throw new TimelineOperationError('no_next', 'There is no next sentence');
  if (s.words.length < 2)
    throw new TimelineOperationError('last_word', 'A sentence keeps at least one word; merge instead');
  const rest = s.words.slice(0, -1);
  const moved = s.words[s.words.length - 1]!;
  return replaceAt(
    sentences,
    index,
    2,
    withFields(s, { end: rest[rest.length - 1]!.end, words: rest }),
    withFields(next, { start: Math.min(next.start, moved.start), words: [moved, ...next.words] }),
  );
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/**
 * FR-017: set the start of sentence `index`, rounded to the millisecond and clamped to
 * `[0, end − minSentenceS]` (and to the media). Words are never moved (U1); a cut word or a word
 * outside the sentence becomes a warning flag. An overlap with the previous sentence is allowed
 * here and reported by `validateTimeline`.
 */
export function setStart(
  sentences: readonly Sentence[],
  index: number,
  time: number,
  durationS: number,
): Sentence[] {
  const s = at(sentences, index);
  const start = roundMs(clamp(time, 0, Math.min(durationS, s.end) - minSentenceS));
  return replaceAt(sentences, index, 1, withFields(s, { start: Math.max(0, start) }));
}

/** FR-017: set the end of sentence `index`; clamped to `[start + minSentenceS, durationS]`. See `setStart`. */
export function setEnd(
  sentences: readonly Sentence[],
  index: number,
  time: number,
  durationS: number,
): Sentence[] {
  const s = at(sentences, index);
  const end = roundMs(clamp(time, Math.max(0, s.start) + minSentenceS, durationS));
  return replaceAt(sentences, index, 1, withFields(s, { end: Math.min(durationS, end) }));
}

/** FR-021: delete sentence `index`. Deleting the last sentence is allowed here; saving refuses it (`no_sentences`). */
export function deleteSentence(sentences: readonly Sentence[], index: number): Sentence[] {
  at(sentences, index);
  return replaceAt(sentences, index, 1);
}

/**
 * One word of the new word list given to `editWords`. `source` is the index of the existing word
 * it comes from (kept or changed); no `source` = an added word. Existing words with no entry are
 * removed. Sources must be strictly increasing (word order is kept).
 */
export interface WordEdit {
  w: string;
  source?: number;
}

/**
 * FR-024 / clarification Q1: change, add and remove words of sentence `index`.
 * - a kept word (same text) is unchanged, with its score;
 * - a changed word keeps its start/end and gets `score: null`;
 * - added words get times inside the sentence: the gap between their kept neighbours (or the
 *   sentence edge) is shared equally; when that gap is shorter than `minWordS` per word, they take
 *   a share of the neighbours (from the middle of the left neighbour to the middle of the right
 *   one), each at least `minWordS` long where the sentence allows it, starts kept in time order;
 * - the sentence start and end never change; at least one word must stay.
 */
export function editWords(
  sentences: readonly Sentence[],
  index: number,
  edits: readonly WordEdit[],
  cfg: Pick<TimelineConfig, 'minWordS'>,
): Sentence[] {
  const s = at(sentences, index);
  if (edits.length === 0)
    throw new TimelineOperationError(
      'no_words',
      'A sentence keeps at least one word; delete the sentence instead',
    );
  let last = -1;
  for (const e of edits) {
    const problem = wordProblem(e.w);
    if (problem) throw new TimelineOperationError('invalid_word', `Word not accepted (${problem})`);
    if (e.source !== undefined) {
      if (!Number.isInteger(e.source) || e.source <= last || e.source >= s.words.length) {
        throw new TimelineOperationError('bad_edit', 'Word sources must be existing words in their order');
      }
      last = e.source;
    }
  }

  const out: (Word | undefined)[] = edits.map((e) => {
    if (e.source === undefined) return undefined;
    const old = s.words[e.source]!;
    return old.w === e.w ? old : { w: e.w, start: old.start, end: old.end, score: null };
  });

  // Give times to each run of added words, between its kept neighbours.
  for (let i = 0; i < out.length;) {
    if (out[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j < out.length && !out[j]) j++;
    const times = addedTimes(s, out[i - 1], out[j], j - i, cfg.minWordS);
    for (let k = i; k < j; k++) out[k] = { w: edits[k]!.w, ...times[k - i]!, score: null };
    i = j;
  }
  return replaceAt(sentences, index, 1, withFields(s, { words: out as Word[] }));
}

/** Times of `n` added words between `left` and `right` (kept words, or the sentence edges). */
function addedTimes(
  s: Sentence,
  left: Word | undefined,
  right: Word | undefined,
  n: number,
  minWordS: number,
): Array<{ start: number; end: number }> {
  const lo = s.start;
  const hi = s.end;
  const a = clamp(left ? left.end : lo, lo, hi);
  const b = clamp(right ? right.start : hi, lo, hi);
  if (b - a >= n * minWordS - 1e-9) {
    const d = (b - a) / n;
    return Array.from({ length: n }, (_, k) => ({
      start: roundMs(a + k * d),
      end: roundMs(k === n - 1 ? b : a + (k + 1) * d),
    }));
  }
  // No usable gap: take a share of the neighbours. Starts stay between the neighbours' starts
  // (time order by start); ends reach to the middle of the right neighbour (or the sentence end).
  const a2 = clamp(left ? (left.start + left.end) / 2 : lo, lo, hi);
  const startsTo = Math.max(a2, clamp(right ? right.start : hi - minWordS, lo, hi));
  const endsTo = Math.max(startsTo, clamp(right ? (right.start + right.end) / 2 : hi, lo, hi));
  const step = (startsTo - a2) / n;
  const starts = Array.from({ length: n }, (_, k) => a2 + k * step);
  return starts.map((start, k) => {
    const nextStart = k < n - 1 ? starts[k + 1]! : endsTo;
    const end = Math.min(hi, Math.max(nextStart, start + minWordS));
    return { start: roundMs(start), end: roundMs(Math.max(end, start)) };
  });
}

/** Change the text of word `wordIndex` of sentence `index` (same times, `score: null` when the text differs). */
export function replaceWord(
  sentences: readonly Sentence[],
  index: number,
  wordIndex: number,
  w: string,
  cfg: Pick<TimelineConfig, 'minWordS'>,
): Sentence[] {
  const s = at(sentences, index);
  return editWords(
    sentences,
    index,
    s.words.map((x, i) => ({ w: i === wordIndex ? w : x.w, source: i })),
    cfg,
  );
}

/** Add word `w` at `position` (0 = before the first word, `words.length` = after the last). */
export function insertWord(
  sentences: readonly Sentence[],
  index: number,
  position: number,
  w: string,
  cfg: Pick<TimelineConfig, 'minWordS'>,
): Sentence[] {
  const s = at(sentences, index);
  if (!Number.isInteger(position) || position < 0 || position > s.words.length) {
    throw new TimelineOperationError('bad_edit', 'No such word position');
  }
  const edits: WordEdit[] = s.words.map((x, i) => ({ w: x.w, source: i }));
  edits.splice(position, 0, { w });
  return editWords(sentences, index, edits, cfg);
}

/** Remove word `wordIndex` of sentence `index` (never the last word: delete the sentence instead). */
export function removeWord(
  sentences: readonly Sentence[],
  index: number,
  wordIndex: number,
  cfg: Pick<TimelineConfig, 'minWordS'>,
): Sentence[] {
  const s = at(sentences, index);
  if (!Number.isInteger(wordIndex) || wordIndex < 0 || wordIndex >= s.words.length) {
    throw new TimelineOperationError('bad_edit', 'No such word');
  }
  return editWords(
    sentences,
    index,
    s.words.flatMap((x, i) => (i === wordIndex ? [] : [{ w: x.w, source: i }])),
    cfg,
  );
}
