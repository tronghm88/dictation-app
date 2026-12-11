import { describe, expect, it } from 'vitest';
import { checkAnswer, defaultGradingConfig } from '../src';
import type { CheckInput, WordDiff } from '../src';

const check = (expected: string, typed: string, extra: Partial<CheckInput> = {}) =>
  checkAnswer({ expected, typed, hintLevel: 0, revealedWordIdx: [], config: defaultGradingConfig, ...extra });

const states = (words: WordDiff[]) => words.map((w) => w.state);

describe('checkAnswer at level 0 (F-12, F-13, FR-027, FR-028)', () => {
  describe('exact match only', () => {
    it('accepts "I\'m twenty" for "I\'m 20"', () => {
      const r = check("I'm 20", "I'm twenty");
      expect(r.isExactMatch).toBe(true);
      expect(r.accuracy).toBe(1);
    });

    it('does not accept "I\'m twenty" for "I am 20", nor "I am twenty" for "I\'m 20" (contractions are kept)', () => {
      expect(check('I am 20', "I'm twenty").isExactMatch).toBe(false);
      expect(check("I'm 20", 'I am twenty').isExactMatch).toBe(false);
    });

    it.each([
      ["I don't know", 'I do not know'],
      ["I won't go", 'I will not go'],
      ["I can't swim", 'I can not swim'],
      ["it's late", 'it is late'],
      ["we'll see", 'we will see'],
    ])('does not accept the full form for "%s", and the reverse', (contracted, full) => {
      expect(check(contracted, full).isExactMatch).toBe(false);
      expect(check(full, contracted).isExactMatch).toBe(false);
      expect(check(contracted, contracted.toUpperCase()).isExactMatch).toBe(true);
    });

    it('accepts a curly apostrophe for a straight one, both ways', () => {
      expect(check("I'm here", 'I’m here').isExactMatch).toBe(true);
      expect(check('I’m here', "i'm here").isExactMatch).toBe(true);
    });

    it('ignores case, punctuation and British spelling', () => {
      const r = check('What colour is it?', 'what COLOR is it');
      expect(r.isExactMatch).toBe(true);
    });

    it('is not exact when one word is wrong', () => {
      expect(check('the cat sat', 'the dog sat').isExactMatch).toBe(false);
    });

    it('is not exact when a word is missing', () => {
      expect(check('go to the store', 'go to store').isExactMatch).toBe(false);
    });

    it('is not exact when there is an extra word, even with accuracy 1', () => {
      const r = check('I like tea', 'I really like tea');
      expect(r.isExactMatch).toBe(false);
      expect(r.accuracy).toBe(1);
    });

    it('is not exact when the words are in a different order', () => {
      expect(check('the cat sat', 'sat the cat').isExactMatch).toBe(false);
    });

    it('is not exact for an empty answer', () => {
      const r = check('hello there', '   ');
      expect(r.isExactMatch).toBe(false);
      expect(r.accuracy).toBe(0);
    });

    it('does not count revealed words as typed', () => {
      const r = check('hello there', 'hello', { hintLevel: 1, revealedWordIdx: [1] });
      expect(r.isExactMatch).toBe(false);
    });
  });

  describe('accuracy = matched tokens / expected tokens', () => {
    it.each([
      ['the cat sat', 'the dog sat', 2 / 3],
      ['go to the store', 'go store', 2 / 4],
      ['the cat sat', 'sat the cat', 2 / 3],
      ['one two three four', 'one two three four', 1],
      ['one two three four', 'five six', 0],
    ])('"%s" typed as "%s" gives %d', (expected, typed, accuracy) => {
      expect(check(expected, typed).accuracy).toBeCloseTo(accuracy, 10);
    });

    it('uses normalised tokens (a number in words counts as several tokens, a contraction as one)', () => {
      // "21" -> "twenty one": 3 expected tokens, "twenty" and "here" matched.
      expect(check('21 here', 'twenty here').accuracy).toBeCloseTo(2 / 3, 10);
      // "I'm" stays one token: "I" does not match it.
      expect(check("I'm here", 'I here').accuracy).toBeCloseTo(1 / 2, 10);
    });

    it('is 1 when both the expected text and the answer have no tokens', () => {
      const r = check('…', '');
      expect(r.accuracy).toBe(1);
      expect(r.isExactMatch).toBe(true);
    });
  });

  describe('word states correct / wrong / missing / extra', () => {
    it('marks every word correct for an exact answer', () => {
      expect(states(check("I'm 20", "I'm twenty").words)).toEqual(['correct', 'correct']);
    });

    it('marks a substituted word as wrong with both sides', () => {
      const { words } = check('the cat sat', 'the dog sat');
      expect(words).toEqual([
        { state: 'correct', expected: 'the', typed: 'the', expectedIndex: 0, typedIndex: 0 },
        { state: 'wrong', expected: 'cat', typed: 'dog', expectedIndex: 1, typedIndex: 1 },
        { state: 'correct', expected: 'sat', typed: 'sat', expectedIndex: 2, typedIndex: 2 },
      ]);
    });

    it('marks words that were not typed as missing', () => {
      const { words } = check('go to the store', 'go store');
      expect(words).toEqual([
        { state: 'correct', expected: 'go', typed: 'go', expectedIndex: 0, typedIndex: 0 },
        { state: 'missing', expected: 'to', expectedIndex: 1 },
        { state: 'missing', expected: 'the', expectedIndex: 2 },
        { state: 'correct', expected: 'store', typed: 'store', expectedIndex: 3, typedIndex: 1 },
      ]);
    });

    it('marks words that are not in the sentence as extra', () => {
      const { words } = check('I like tea', 'I really like tea');
      expect(words).toEqual([
        { state: 'correct', expected: 'i', typed: 'i', expectedIndex: 0, typedIndex: 0 },
        { state: 'extra', typed: 'really', typedIndex: 1 },
        { state: 'correct', expected: 'like', typed: 'like', expectedIndex: 1, typedIndex: 2 },
        { state: 'correct', expected: 'tea', typed: 'tea', expectedIndex: 2, typedIndex: 3 },
      ]);
    });

    it('pairs words in the same gap as wrong, then reports the rest as missing', () => {
      const { words } = check('I want to go', 'I wanted go');
      expect(states(words)).toEqual(['correct', 'wrong', 'missing', 'correct']);
      expect(words[1]).toMatchObject({ expected: 'want', typed: 'wanted' });
      expect(words[2]).toMatchObject({ expected: 'to' });
    });

    it('pairs words in the same gap as wrong, then reports the rest as extra', () => {
      const { words } = check('a big dog', 'a very small dog');
      expect(states(words)).toEqual(['correct', 'wrong', 'extra', 'correct']);
      expect(words[1]).toMatchObject({ expected: 'big', typed: 'very' });
      expect(words[2]).toMatchObject({ typed: 'small' });
    });

    it('marks everything missing for an empty answer', () => {
      expect(states(check('hello there', '').words)).toEqual(['missing', 'missing']);
    });

    it('keeps the longest in-order match with repeated words', () => {
      const { words, accuracy } = check('the cat and the dog', 'the dog');
      expect(accuracy).toBeCloseTo(2 / 5, 10);
      expect(words.filter((w) => w.state === 'correct')).toHaveLength(2);
      expect(words.filter((w) => w.state === 'missing')).toHaveLength(3);
      expect(words.at(-1)).toMatchObject({ state: 'correct', expected: 'dog' });
    });

    it('lists each expected and each typed token exactly once, in order', () => {
      const { words } = check('one two three four five', 'zero two four six seven eight');
      const expectedIdx = words.flatMap((w) => ('expectedIndex' in w ? [w.expectedIndex] : []));
      const typedIdx = words.flatMap((w) => ('typedIndex' in w ? [w.typedIndex] : []));
      expect(expectedIdx).toEqual([0, 1, 2, 3, 4]);
      expect(typedIdx).toEqual([0, 1, 2, 3, 4, 5]);
    });
  });

  describe('slots', () => {
    it('returns one slot per original word, not per token', () => {
      expect(check("I'm here now", 'x').slots).toHaveLength(3);
      expect(check('I was 21 then', 'x').slots).toHaveLength(4);
    });

    it('does not depend on the hint level for the level-0 result', () => {
      const a = check('the cat sat', 'the dog sat');
      const b = check('the cat sat', 'the dog sat', { hintLevel: 2 });
      expect(b.isExactMatch).toBe(a.isExactMatch);
      expect(b.accuracy).toBe(a.accuracy);
      expect(b.words).toEqual(a.words);
    });
  });
});
