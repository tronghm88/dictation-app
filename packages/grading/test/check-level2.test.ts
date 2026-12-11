import { describe, expect, it } from 'vitest';
import { checkAnswer, defaultGradingConfig, normalizeTokens } from '../src';
import type { CheckInput, SlotState, WordSlot } from '../src';

// Three "the" (token indexes 2, 7 and 11).
const MARIA = "Maria was the only person who believed the strange story about the captain's ship.";

const check = (expected: string, typed: string, extra: Partial<CheckInput> = {}) =>
  checkAnswer({ expected, typed, hintLevel: 2, revealedWordIdx: [], config: defaultGradingConfig, ...extra });

/** The slot state without its word frame (before / after / length). */
const stateOf = (slot: WordSlot | undefined) => {
  if (!slot) return slot;
  const { before: _b, after: _a, length: _l, ...state } = slot;
  return state;
};

const shown = (slots: SlotState[]) =>
  slots.flatMap((s, i) => (s.kind === 'correct' || s.kind === 'anyPosition' ? [{ i, word: s.word }] : []));

describe('checkAnswer at level 2: any-position matching (H-07)', () => {
  it('has three "the" in the test sentence', () => {
    expect(normalizeTokens(MARIA).filter((t) => t === 'the')).toHaveLength(3);
  });

  it('"story ship person the" shows all 4 words at their positions (spec US3 scenario 4)', () => {
    const { slots } = check(MARIA, 'story ship person the');
    const words = shown(slots);
    expect(words).toHaveLength(4);
    expect(words.map((w) => w.word).sort()).toEqual(['person', 'ship', 'story', 'the']);
    expect(words.find((w) => w.word === 'person')?.i).toBe(4);
    expect(words.find((w) => w.word === 'story')?.i).toBe(9);
    expect(words.find((w) => w.word === 'ship')?.i).toBe(13);
  });

  it('one more "the" shows exactly 2 "the"; the third stays a placeholder', () => {
    const { slots } = check(MARIA, 'story ship person the the');
    const the = [2, 7, 11].map((i) => slots[i]?.kind);
    expect(the.filter((k) => k === 'correct' || k === 'anyPosition')).toHaveLength(2);
    expect(the.filter((k) => k === 'empty')).toHaveLength(1);
    expect(shown(slots)).toHaveLength(5);
  });

  it('marks words outside the in-order match as anyPosition, the others as ordered correct', () => {
    const { slots } = check('the cat sat on the mat', 'mat cat');
    const correct = slots.filter((s) => s.kind === 'correct');
    const any = slots.filter((s) => s.kind === 'anyPosition');
    expect(correct).toHaveLength(1);
    expect(any).toHaveLength(1);
    expect(slots[1]?.kind).not.toBe('empty');
    expect(slots[5]?.kind).not.toBe('empty');
  });

  it('puts a repeated leftover word at its earliest free position', () => {
    // "cat sat on the mat" is the in-order match; the last "the" is left over and goes to index 0.
    const { slots } = check('the cat sat on the mat', 'cat sat on the mat the');
    expect(stateOf(slots[4])).toEqual({ kind: 'correct', word: 'the', ordered: true });
    expect(stateOf(slots[0])).toEqual({ kind: 'anyPosition', word: 'the' });
  });

  it('on a tie, the in-order match takes the earlier word of the sentence (#20261211-090000)', () => {
    // "mat the": "the" (index 0) and "mat" (index 5) are both an in-order match of length 1.
    const { slots } = check('the cat sat on the mat', 'mat the');
    expect(stateOf(slots[0])).toEqual({ kind: 'correct', word: 'the', ordered: true });
    expect(stateOf(slots[5])).toEqual({ kind: 'anyPosition', word: 'mat' });
    expect(stateOf(slots[4])).toEqual({ kind: 'empty' });
  });

  it('never shows a word more times than it was typed', () => {
    const { slots } = check('a b a b a', 'b a');
    expect(shown(slots).filter((w) => w.word === 'a')).toHaveLength(1);
    expect(shown(slots).filter((w) => w.word === 'b')).toHaveLength(1);
  });

  it('ignores typed words that are not in the sentence', () => {
    const { slots } = check('the cat sat', 'dog bird the');
    expect(shown(slots)).toEqual([{ i: 0, word: 'the' }]);
  });

  it('level 1 does not show any-position words for the same answer', () => {
    const { slots } = check(MARIA, 'story ship person the', { hintLevel: 1 });
    expect(slots.some((s) => s.kind === 'anyPosition')).toBe(false);
    expect(shown(slots)).toHaveLength(2);
  });
});
