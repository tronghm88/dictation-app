import { describe, expect, it } from 'vitest';
import { deleteSentence, diffTimelines, editWords, merge, moveLastWordToNext, setEnd, split } from '../src';
import type { Sentence } from '../src';
import { sn, wd } from './helpers';

const before: Sentence[] = [
  sn([wd('Hello', 1.1, 1.5), wd('there', 1.6, 2.0), wd('friend', 2.2, 2.8)], {
    id: 's0',
    start: 1.0,
    end: 3.0,
  }),
  sn([wd('How', 3.6, 3.9), wd('are', 4.0, 4.3), wd('you', 4.5, 5.2)], { id: 's1', start: 3.5, end: 5.5 }),
  sn([wd('Fine', 6.0, 6.4), wd('thanks', 6.5, 7.0)], { id: 's2', start: 5.9, end: 7.2 }),
  sn([wd('Bye', 8.0, 8.4)], { id: 's3', start: 7.9, end: 8.6 }),
];
const none = {
  unchanged: 0,
  changed: 0,
  added: 0,
  retired: 0,
  splits: 0,
  merges: 0,
  deletes: 0,
  wordEdits: 0,
};

describe('diffTimelines (FR-027, FR-029)', () => {
  it('an identical timeline is all unchanged', () => {
    const d = diffTimelines(before, before);
    expect(d.summary).toEqual({ ...none, unchanged: 4 });
    expect(d.after.map((e) => [e.status, e.beforeIndex])).toEqual([
      ['unchanged', 0],
      ['unchanged', 1],
      ['unchanged', 2],
      ['unchanged', 3],
    ]);
    expect(d.retired).toEqual([]);
  });

  it('unchanged means same words (text and times) and same start/end to the millisecond; the score does not count', () => {
    const after = before.map((s) => ({
      ...s,
      start: s.start + 0.0001,
      words: s.words.map((w) => ({ ...w, score: null })),
    }));
    expect(diffTimelines(before, after).summary.unchanged).toBe(4);
    const moved = before.map((s, i) => (i === 1 ? { ...s, end: s.end + 0.001 } : s));
    expect(diffTimelines(before, moved).after[1]!.status).toBe('changed');
  });

  it('an unchanged sentence is found even without its id (e.g. after an undo)', () => {
    const after = before.map(({ id: _id, ...rest }) => rest);
    const d = diffTimelines(before, after);
    expect(d.summary.unchanged).toBe(4);
    expect(d.after.map((e) => e.beforeIndex)).toEqual([0, 1, 2, 3]);
  });

  it('a sentence with a known id and other content is changed; its old row is retired', () => {
    const after = setEnd(before, 2, 7.5, 600);
    const d = diffTimelines(before, after);
    expect(d.after[2]).toEqual({ status: 'changed', beforeIndex: 2 });
    expect(d.retired).toEqual([2]);
    expect(d.summary).toEqual({ ...none, unchanged: 3, changed: 1, retired: 1 });
  });

  it('counts word edits', () => {
    const after = editWords(
      before,
      1,
      [
        { w: 'How', source: 0 },
        { w: 'r', source: 1 },
        { w: 'you', source: 2 },
      ],
      { minWordS: 0.05 },
    );
    expect(diffTimelines(before, after).summary).toEqual({
      ...none,
      unchanged: 3,
      changed: 1,
      retired: 1,
      wordEdits: 1,
    });
  });

  it('a removed word is a word edit; a word moved to a neighbour is not', () => {
    const removed = editWords(
      before,
      1,
      [
        { w: 'How', source: 0 },
        { w: 'you', source: 2 },
      ],
      { minWordS: 0.05 },
    );
    expect(diffTimelines(before, removed).summary.wordEdits).toBe(1);
    expect(diffTimelines(before, moveLastWordToNext(before, 0)).summary.wordEdits).toBe(0);
  });

  it('a split: one retired sentence, two added', () => {
    const d = diffTimelines(before, split(before, 0, 1));
    expect(d.after.map((e) => e.status)).toEqual(['added', 'added', 'unchanged', 'unchanged', 'unchanged']);
    expect(d.retired).toEqual([0]);
    expect(d.summary).toEqual({ ...none, unchanged: 3, added: 2, retired: 1, splits: 1 });
  });

  it('a sentence split into three counts two splits', () => {
    const d = diffTimelines(before, split(split(before, 0, 1), 0, 0));
    expect(d.summary.splits).toBe(2);
    expect(d.summary.added).toBe(3);
  });

  it('a merge: two retired, one added', () => {
    const d = diffTimelines(before, merge(before, 1));
    expect(d.retired).toEqual([1, 2]);
    expect(d.summary).toEqual({ ...none, unchanged: 2, added: 1, retired: 2, merges: 1 });
  });

  it('a delete: one retired, nothing added over it', () => {
    const d = diffTimelines(before, deleteSentence(before, 3));
    expect(d.retired).toEqual([3]);
    expect(d.summary).toEqual({ ...none, unchanged: 3, retired: 1, deletes: 1 });
  });

  it('a moved word changes both sentences (ids kept)', () => {
    const d = diffTimelines(before, moveLastWordToNext(before, 0));
    expect(d.summary).toEqual({ ...none, unchanged: 2, changed: 2, retired: 2 });
  });

  it('a brand-new sentence in an empty place is added', () => {
    const extra = sn([wd('Again', 9.0, 9.5)], { start: 8.9, end: 9.6 });
    const d = diffTimelines(before, [...before, extra]);
    expect(d.after[4]).toEqual({ status: 'added', beforeIndex: null });
    expect(d.summary).toEqual({ ...none, unchanged: 4, added: 1 });
  });

  it('an unknown id is treated as added', () => {
    const d = diffTimelines(before, [{ ...before[0]!, id: 'zzz', end: 3.1 }, ...before.slice(1)]);
    expect(d.after[0]!.status).toBe('added');
    expect(d.retired).toEqual([0]);
  });

  it('keeps the invariants: unchanged + retired = before, unchanged + changed + added = after', () => {
    const after = deleteSentence(merge(split(before, 0, 0), 2), 0);
    const { summary: s } = diffTimelines(before, after);
    expect(s.unchanged + s.retired).toBe(before.length);
    expect(s.unchanged + s.changed + s.added).toBe(after.length);
  });

  it('an empty before list makes everything added', () => {
    expect(diffTimelines([], before).summary).toEqual({ ...none, added: 4 });
  });
});
