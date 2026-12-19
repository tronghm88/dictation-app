import type { Sentence, Word } from '../src/types';

/** A word with a default recognition score. */
export const wd = (w: string, start: number, end: number, score: number | null = 0.9): Word => ({
  w,
  start,
  end,
  score,
});

/** A sentence; `start`/`end` default to the first word's start and the last word's end. */
export const sn = (words: Word[], opts: { id?: string; start?: number; end?: number } = {}): Sentence => ({
  ...(opts.id !== undefined ? { id: opts.id } : {}),
  start: opts.start ?? words[0]?.start ?? 0,
  end: opts.end ?? words[words.length - 1]?.end ?? 0,
  words,
});

/** Deep copy, to check that an operation did not change its input. */
export const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
