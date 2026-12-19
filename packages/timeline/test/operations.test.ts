import { describe, expect, it } from 'vitest';
import {
  TimelineOperationError,
  deleteSentence,
  editWords,
  insertWord,
  merge,
  moveFirstWordToPrevious,
  moveLastWordToNext,
  removeWord,
  replaceWord,
  setEnd,
  setStart,
  split,
  wordProblem,
} from '../src';
import { clone, sn, wd } from './helpers';

const cfg = { minWordS: 0.05 };

// "Hello there friend" [1.0–3.0] and "How are you" [3.5–5.5]
const a = sn([wd('Hello', 1.1, 1.5), wd('there', 1.6, 2.0), wd('friend', 2.2, 2.8)], {
  id: 'a',
  start: 1.0,
  end: 3.0,
});
const b = sn([wd('How', 3.6, 3.9), wd('are', 4.0, 4.3), wd('you', 4.5, 5.2)], {
  id: 'b',
  start: 3.5,
  end: 5.5,
});
const list = [a, b];

const codeOf = (fn: () => unknown): string | undefined => {
  try {
    fn();
  } catch (e) {
    if (e instanceof TimelineOperationError) return e.code;
    throw e;
  }
  return undefined;
};

describe('split (FR-018)', () => {
  it('splits between word i and i+1: part 1 ends at word i end, part 2 starts at word i+1 start', () => {
    const out = split(list, 0, 0);
    expect(out).toHaveLength(3);
    expect(out[0]).toEqual({ start: 1.0, end: 1.5, words: [a.words[0]] });
    expect(out[1]).toEqual({ start: 1.6, end: 3.0, words: [a.words[1], a.words[2]] });
    expect(out[2]).toBe(b);
  });

  it('drops the id on both parts (both are new sentences)', () => {
    const out = split(list, 0, 1);
    expect(out[0]!.id).toBeUndefined();
    expect(out[1]!.id).toBeUndefined();
  });

  it('is only possible between two words', () => {
    expect(codeOf(() => split(list, 0, 2))).toBe('bad_split');
    expect(codeOf(() => split(list, 0, -1))).toBe('bad_split');
    expect(codeOf(() => split([sn([wd('One', 0, 1)])], 0, 0))).toBe('bad_split');
    expect(codeOf(() => split(list, 5, 0))).toBe('no_sentence');
  });

  it('does not change its input', () => {
    const before = clone(list);
    split(list, 0, 0);
    expect(list).toEqual(before);
  });
});

describe('merge (FR-019)', () => {
  it('joins a sentence with the next one: words concatenated, start of the first, end of the second', () => {
    const out = merge(list, 0);
    expect(out).toHaveLength(1);
    expect(out[0]).toEqual({ start: 1.0, end: 5.5, words: [...a.words, ...b.words] });
    expect(out[0]!.id).toBeUndefined();
  });

  it('needs a next sentence', () => {
    expect(codeOf(() => merge(list, 1))).toBe('no_next');
  });

  it('does not change its input', () => {
    const before = clone(list);
    merge(list, 0);
    expect(list).toEqual(before);
  });
});

describe('moveFirstWordToPrevious / moveLastWordToNext (FR-020)', () => {
  it('moves the first word to the end of the previous sentence; both times follow the word', () => {
    const late = sn([wd('friend', 2.2, 3.3), wd('How', 3.6, 3.9), wd('are', 4.0, 4.3)], {
      id: 'b',
      start: 3.1,
      end: 4.5,
    });
    const out = moveFirstWordToPrevious([a, late], 1);
    expect(out[0]!.words.map((w) => w.w)).toEqual(['Hello', 'there', 'friend', 'friend']);
    expect(out[0]!.end).toBe(3.3); // extended to cover the moved word
    expect(out[0]!.start).toBe(1.0);
    expect(out[1]!.words.map((w) => w.w)).toEqual(['How', 'are']);
    expect(out[1]!.start).toBe(3.6); // shrinks to its new first word
    expect(out[1]!.end).toBe(4.5);
    expect(out[0]!.id).toBe('a');
    expect(out[1]!.id).toBe('b');
  });

  it('does not shrink the previous sentence when it already covers the word', () => {
    const out = moveFirstWordToPrevious([sn(a.words, { start: 1.0, end: 4.0 }), b], 1);
    expect(out[0]!.end).toBe(4.0);
  });

  it('moves the last word to the start of the next sentence; both times follow the word', () => {
    const out = moveLastWordToNext(list, 0);
    expect(out[0]!.words.map((w) => w.w)).toEqual(['Hello', 'there']);
    expect(out[0]!.end).toBe(2.0); // shrinks to its new last word
    expect(out[0]!.start).toBe(1.0);
    expect(out[1]!.words.map((w) => w.w)).toEqual(['friend', 'How', 'are', 'you']);
    expect(out[1]!.start).toBe(2.2); // extended to cover the moved word
    expect(out[1]!.end).toBe(5.5);
  });

  it('needs a neighbour and keeps at least one word in the source', () => {
    expect(codeOf(() => moveFirstWordToPrevious(list, 0))).toBe('no_previous');
    expect(codeOf(() => moveLastWordToNext(list, 1))).toBe('no_next');
    const one = [a, sn([wd('Hi', 3.6, 3.9)], { start: 3.5, end: 4.0 })];
    expect(codeOf(() => moveFirstWordToPrevious(one, 1))).toBe('last_word');
  });

  it('does not change its input', () => {
    const before = clone(list);
    moveLastWordToNext(list, 0);
    moveFirstWordToPrevious(list, 1);
    expect(list).toEqual(before);
  });
});

describe('setStart / setEnd (FR-017, U1)', () => {
  it('sets the time and never moves a word', () => {
    const out = setStart(list, 0, 1.3, 600);
    expect(out[0]!.start).toBe(1.3);
    expect(out[0]!.words).toEqual(a.words); // the word "Hello" is now cut: a warning only
    expect(out[0]!.id).toBe('a');
    const out2 = setEnd(list, 0, 2.5, 600);
    expect(out2[0]!.end).toBe(2.5);
    expect(out2[0]!.words).toEqual(a.words);
  });

  it('clamps to the media: not before 0, not after the media length', () => {
    expect(setStart(list, 0, -4, 600)[0]!.start).toBe(0);
    expect(setEnd(list, 1, 900, 600)[1]!.end).toBe(600);
  });

  it('keeps start < end', () => {
    const s = setStart(list, 0, 3.5, 600)[0]!;
    expect(s.start).toBeLessThan(s.end);
    const e = setEnd(list, 0, 0.2, 600)[0]!;
    expect(e.end).toBeGreaterThan(e.start);
  });

  it('rounds to the millisecond (no float noise from ±0.1 s steps)', () => {
    expect(setStart(list, 0, 2.2 + 0.1, 600)[0]!.start).toBe(2.3); // 2.3000000000000003
  });

  it('may create an overlap with a neighbour (validation reports it, the edge is not blocked)', () => {
    expect(setEnd(list, 0, 3.8, 600)[0]!.end).toBe(3.8);
  });
});

describe('deleteSentence (FR-021)', () => {
  it('removes the sentence and returns a new array', () => {
    const out = deleteSentence(list, 0);
    expect(out).toEqual([b]);
    expect(list).toHaveLength(2);
    expect(codeOf(() => deleteSentence(list, 2))).toBe('no_sentence');
  });
});

describe('editWords (FR-024, clarification Q1)', () => {
  it('a changed word keeps its times and gets score null', () => {
    const out = editWords(
      list,
      0,
      [
        { w: 'Hello', source: 0 },
        { w: 'their', source: 1 },
        { w: 'friend', source: 2 },
      ],
      cfg,
    );
    expect(out[0]!.words[1]).toEqual({ w: 'their', start: 1.6, end: 2.0, score: null });
    expect(out[0]!.words[0]).toEqual(a.words[0]); // unchanged word keeps its score
    expect(out[0]!.id).toBe('a');
  });

  it('does not change the sentence start and end', () => {
    const out = editWords(list, 0, [{ w: 'Hello', source: 0 }], cfg);
    expect(out[0]!.start).toBe(1.0);
    expect(out[0]!.end).toBe(3.0);
    expect(out[0]!.words).toEqual([a.words[0]]); // removed words are gone
  });

  it('an added word gets a time inside the gap between its neighbours', () => {
    const out = editWords(
      list,
      0,
      [{ w: 'Hello', source: 0 }, { w: 'my' }, { w: 'there', source: 1 }, { w: 'friend', source: 2 }],
      cfg,
    );
    expect(out[0]!.words[1]).toEqual({ w: 'my', start: 1.5, end: 1.6, score: null });
  });

  it('several added words share the gap equally', () => {
    const out = editWords(
      list,
      0,
      [
        { w: 'Hello', source: 0 },
        { w: 'there', source: 1 },
        { w: 'my' },
        { w: 'dear' },
        { w: 'friend', source: 2 },
      ],
      cfg,
    );
    expect(out[0]!.words[2]).toEqual({ w: 'my', start: 2.0, end: 2.1, score: null });
    expect(out[0]!.words[3]).toEqual({ w: 'dear', start: 2.1, end: 2.2, score: null });
  });

  it('an added first or last word uses the sentence edge as its neighbour', () => {
    const out = editWords(
      list,
      0,
      [
        { w: 'Oh' },
        { w: 'Hello', source: 0 },
        { w: 'there', source: 1 },
        { w: 'friend', source: 2 },
        { w: 'now' },
      ],
      cfg,
    );
    expect(out[0]!.words[0]).toEqual({ w: 'Oh', start: 1.0, end: 1.1, score: null });
    expect(out[0]!.words[4]).toEqual({ w: 'now', start: 2.8, end: 3.0, score: null });
  });

  it('without a gap, an added word takes a share of a neighbour, at least minWordS long and inside the sentence', () => {
    const tight = sn([wd('one', 1.0, 1.4), wd('two', 1.4, 1.8)], { start: 1.0, end: 1.8 });
    const out = editWords(
      [tight],
      0,
      [{ w: 'one', source: 0 }, { w: 'and' }, { w: 'two', source: 1 }],
      cfg,
    )[0]!;
    const added = out.words[1]!;
    expect(added.end - added.start).toBeGreaterThanOrEqual(0.05 - 1e-9);
    expect(added.start).toBeGreaterThanOrEqual(out.words[0]!.start);
    expect(added.start).toBeLessThanOrEqual(out.words[2]!.start);
    expect(added.start).toBeGreaterThanOrEqual(1.0);
    expect(added.end).toBeLessThanOrEqual(1.8);
    expect(out.words[0]).toEqual(tight.words[0]); // neighbours keep their times
    expect(out.words[2]).toEqual(tight.words[1]);
  });

  it('keeps words in time order (by start)', () => {
    const tight = sn([wd('one', 1.0, 1.4), wd('two', 1.4, 1.8)], { start: 1.0, end: 1.8 });
    const out = editWords(
      [tight],
      0,
      [{ w: 'one', source: 0 }, { w: 'x' }, { w: 'y' }, { w: 'z' }, { w: 'two', source: 1 }],
      cfg,
    )[0]!;
    for (let i = 1; i < out.words.length; i++)
      expect(out.words[i]!.start).toBeGreaterThanOrEqual(out.words[i - 1]!.start);
    for (const w of out.words) expect(w.end).toBeGreaterThan(w.start);
  });

  it('refuses an edit that leaves no word (delete the sentence instead)', () => {
    expect(codeOf(() => editWords(list, 0, [], cfg))).toBe('no_words');
  });

  it('refuses words that are empty, longer than 50 characters, with whitespace, or punctuation only', () => {
    for (const w of ['', 'x'.repeat(51), 'two words', 'tab\there', '...', '?!', '—']) {
      expect(
        codeOf(() => editWords(list, 0, [{ w }], cfg)),
        w,
      ).toBe('invalid_word');
    }
    expect(codeOf(() => editWords(list, 0, [{ w: 'x'.repeat(50) }], cfg))).toBeUndefined();
    expect(codeOf(() => editWords(list, 0, [{ w: "don't," }], cfg))).toBeUndefined();
  });

  it('refuses sources out of order, repeated, or outside the sentence', () => {
    expect(
      codeOf(() =>
        editWords(
          list,
          0,
          [
            { w: 'there', source: 1 },
            { w: 'Hello', source: 0 },
          ],
          cfg,
        ),
      ),
    ).toBe('bad_edit');
    expect(
      codeOf(() =>
        editWords(
          list,
          0,
          [
            { w: 'a', source: 0 },
            { w: 'b', source: 0 },
          ],
          cfg,
        ),
      ),
    ).toBe('bad_edit');
    expect(codeOf(() => editWords(list, 0, [{ w: 'a', source: 3 }], cfg))).toBe('bad_edit');
  });

  it('does not change its input', () => {
    const before = clone(list);
    editWords(list, 0, [{ w: 'Hi', source: 0 }, { w: 'you' }], cfg);
    expect(list).toEqual(before);
  });
});

describe('replaceWord / insertWord / removeWord (helpers over editWords)', () => {
  it('replaceWord changes one word: same times, score null', () => {
    expect(replaceWord(list, 1, 2, 'u', cfg)[1]!.words[2]).toEqual({
      w: 'u',
      start: 4.5,
      end: 5.2,
      score: null,
    });
  });

  it('replaceWord with the same text changes nothing', () => {
    expect(replaceWord(list, 1, 2, 'you', cfg)[1]).toEqual(b);
  });

  it('insertWord adds a word at a position', () => {
    const out = insertWord(list, 1, 1, 'old', cfg)[1]!;
    expect(out.words.map((w) => w.w)).toEqual(['How', 'old', 'are', 'you']);
    expect(out.words[1]).toEqual({ w: 'old', start: 3.9, end: 4.0, score: null });
  });

  it('removeWord removes one word but never the last one', () => {
    expect(removeWord(list, 1, 1, cfg)[1]!.words.map((w) => w.w)).toEqual(['How', 'you']);
    expect(codeOf(() => removeWord([sn([wd('Hi', 0, 1)])], 0, 0, cfg))).toBe('no_words');
  });
});

describe('wordProblem', () => {
  it('names why a typed word is not accepted', () => {
    expect(wordProblem('hello')).toBeNull();
    expect(wordProblem('')).toBe('empty');
    expect(wordProblem('a b')).toBe('whitespace');
    expect(wordProblem('x'.repeat(51))).toBe('too_long');
    expect(wordProblem('!!')).toBe('punctuation_only');
    expect(wordProblem('9')).toBeNull();
    expect(wordProblem('café')).toBeNull();
  });
});
