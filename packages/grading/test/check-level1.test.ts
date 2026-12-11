import { describe, expect, it } from 'vitest';
import { checkAnswer, defaultGradingConfig } from '../src';
import type { CheckInput, SlotState, WordSlot } from '../src';

const PROFESSOR = 'Professor Whitmore had promised to finish the report before the conference in Lisbon.';

const check = (expected: string, typed: string, extra: Partial<CheckInput> = {}) =>
  checkAnswer({ expected, typed, hintLevel: 1, revealedWordIdx: [], config: defaultGradingConfig, ...extra });

/** The slot state without its word frame (before / after / length). */
const stateOf = (slot: WordSlot | undefined) => {
  if (!slot) return slot;
  const { before: _b, after: _a, length: _l, ...state } = slot;
  return state;
};

const kinds = (slots: SlotState[]) => slots.map((s) => s.kind);

describe('checkAnswer at level 1: ordered matching (H-05, H-08)', () => {
  it('"professor whit" fills slot 0 and shows "whit" wrong in slot 1; later slots are empty, not wrong (spec US3 scenario 3, changed #20261211-090000)', () => {
    const { slots } = check(PROFESSOR, 'professor whit');
    expect(slots).toHaveLength(13);
    expect(stateOf(slots[0])).toEqual({ kind: 'correct', word: 'Professor', ordered: true });
    expect(stateOf(slots[1])).toEqual({ kind: 'wrong', typed: 'whit' });
    expect(slots.slice(2).every((s) => s.kind === 'empty')).toBe(true);
  });

  it('fills scattered words that are typed in the right order', () => {
    const { slots } = check(PROFESSOR, 'professor promised report lisbon');
    const filled = slots.flatMap((s, i) => (s.kind === 'correct' ? [i] : []));
    expect(filled).toEqual([0, 3, 7, 12]);
    expect(kinds(slots).filter((k) => k !== 'correct').every((k) => k === 'empty')).toBe(true);
  });

  it('does not show correct words typed out of order', () => {
    const { slots } = check('the cat sat on the mat', 'mat cat');
    // LCS keeps one of them in order; the other is not shown at level 1.
    expect(slots.filter((s) => s.kind === 'correct')).toHaveLength(1);
    expect(slots.some((s) => s.kind === 'anyPosition')).toBe(false);
  });

  it('only looks up to the last typed position: later slots stay empty', () => {
    const { slots } = check('where do you think we are', 'where do');
    expect(kinds(slots)).toEqual(['correct', 'correct', 'empty', 'empty', 'empty', 'empty']);
  });

  it('gives no first letters below level 3', () => {
    expect(check(PROFESSOR, 'professor').firstLetters).toBeUndefined();
  });

  it('shows revealed words, but a typed correct word wins over a reveal', () => {
    const { slots } = check('where do you think we are', 'where', { revealedWordIdx: [0, 2] });
    expect(stateOf(slots[0])).toEqual({ kind: 'correct', word: 'where', ordered: true });
    expect(stateOf(slots[2])).toEqual({ kind: 'revealed', word: 'you' });
    expect(stateOf(slots[1])).toEqual({ kind: 'empty' });
  });

  it('shows revealed words at every level, using the original word', () => {
    for (const hintLevel of [0, 1, 2, 3, 4] as const) {
      const { slots } = check("I'm here at 20.", '', { hintLevel, revealedWordIdx: [0, 3] });
      expect(stateOf(slots[0])).toEqual({ kind: 'revealed', word: "I'm" });
      expect(stateOf(slots[3])).toEqual({ kind: 'revealed', word: '20' });
    }
  });

  it('ignores revealed indexes outside the sentence', () => {
    const { slots } = check('hello there', '', { revealedWordIdx: [-1, 2, 99, 1.5] });
    expect(kinds(slots)).toEqual(['empty', 'empty']);
  });

  it('a revealed word must still be typed to pass', () => {
    const r = check('hello there', 'hello', { revealedWordIdx: [1] });
    expect(r.isExactMatch).toBe(false);
    expect(r.accuracy).toBe(0.5);
  });

  it('keeps isExactMatch, accuracy and words the same as at level 0', () => {
    for (const typed of ['professor whit', 'professor had whitmore', '', PROFESSOR]) {
      const a = check(PROFESSOR, typed, { hintLevel: 0 });
      const b = check(PROFESSOR, typed);
      expect(b.isExactMatch).toBe(a.isExactMatch);
      expect(b.accuracy).toBe(a.accuracy);
      expect(b.words).toEqual(a.words);
    }
  });

  it('marks every slot correct for an exact answer', () => {
    const r = check(PROFESSOR, PROFESSOR.toLowerCase());
    expect(r.isExactMatch).toBe(true);
    expect(r.slots.every((s) => s.kind === 'correct')).toBe(true);
  });
});
