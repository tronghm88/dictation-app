import { describe, expect, it } from 'vitest';
import { checkAnswer, defaultGradingConfig, mergeGradingConfig } from '../src';
import type { CharMark, CheckInput, SlotState, WordSlot } from '../src';

const check = (expected: string, typed: string, extra: Partial<CheckInput> = {}) =>
  checkAnswer({ expected, typed, hintLevel: 1, revealedWordIdx: [], config: defaultGradingConfig, ...extra });

/** The slot state without its word frame (before / after / length). */
const stateOf = (slot: WordSlot | undefined) => {
  if (!slot) return slot;
  const { before: _b, after: _a, length: _l, ...state } = slot;
  return state;
};

const ok: CharMark = { kind: 'ok' };
const wrong: CharMark = { kind: 'wrong' };
const missing: CharMark = { kind: 'missing' };

/** Renders marks over the typed word the way the web does: ok = letter, wrong = [letter], missing = ‸. */
function render(slot: SlotState | undefined): string {
  if (slot?.kind !== 'nearMiss') return `<${slot?.kind ?? 'none'}>`;
  const letters = [...slot.typed];
  let k = 0;
  return slot.marks
    .map((m) => {
      if (m.kind === 'missing') return '‸';
      const ch = letters[k++] ?? '?';
      return m.kind === 'ok' ? ch : `[${ch}]`;
    })
    .join('');
}

describe('near-miss marks (H-06)', () => {
  it('marks a wrong letter in a short word (distance 1, ≤ 5 letters)', () => {
    const { slots } = check('the cat sat', 'the cot sat');
    expect(stateOf(slots[1])).toEqual({ kind: 'nearMiss', typed: 'cot', marks: [ok, wrong, ok] });
  });

  it('marks a missing letter with ‸ and never reveals it', () => {
    const { slots } = check('I will receive it', 'I will recive it');
    expect(stateOf(slots[2])).toEqual({ kind: 'nearMiss', typed: 'recive', marks: [ok, ok, ok, missing, ok, ok, ok] });
    expect(render(slots[2])).toBe('rec‸ive');
  });

  it('marks an extra typed letter as wrong', () => {
    const slot = check('hello there', 'helllo there').slots[0];
    expect(slot?.kind).toBe('nearMiss');
    if (slot?.kind !== 'nearMiss') return;
    expect(slot.marks.filter((m) => m.kind === 'wrong')).toHaveLength(1);
    expect(slot.marks.filter((m) => m.kind === 'missing')).toHaveLength(0);
    expect(render(slot).replace(/[[\]]/g, '')).toBe('helllo');
  });

  it('never shows a correct letter the learner did not type', () => {
    const { slots } = check('Professor Whitmore', 'professor whtmre');
    const slot = slots[1];
    expect(slot?.kind).toBe('nearMiss');
    if (slot?.kind !== 'nearMiss') return;
    // ok + wrong marks match the typed letters one for one; nothing else carries letters.
    expect(slot.marks.filter((m) => m.kind !== 'missing')).toHaveLength(slot.typed.length);
    expect(render(slot)).not.toContain('i');
    expect(render(slot)).not.toContain('o');
    expect(JSON.stringify(slot)).not.toContain('whitmore');
  });

  it('allows distance 1 for words of ≤ 5 letters, not 2', () => {
    expect(check('the house', 'the hause').slots[1]?.kind).toBe('nearMiss');
    expect(check('the house', 'the haase').slots[1]?.kind).toBe('wrong'); // not a near-miss: a wrong word (#20261211-090000)
  });

  it('allows distance 2 for words longer than 5 letters, not 3', () => {
    expect(check('a strange story', 'a strenje story').slots[1]?.kind).toBe('nearMiss');
    expect(check('a strange story', 'a strxnjx story').slots[1]?.kind).toBe('wrong'); // not a near-miss: a wrong word (#20261211-090000)
  });

  it('does not mark a word with no letter in common (one-letter words)', () => {
    expect(check('a cat', 'i cat').slots[0]?.kind).toBe('wrong'); // not a near-miss: a wrong word (#20261211-090000)
  });

  it('never marks words of 1-2 letters as near-miss: a different short word is a listening error (minWordLen 3)', () => {
    expect(check('I left it on the table', 'I left it in the table').slots[3]?.kind).toBe('wrong'); // not a near-miss: a wrong word (#20261211-090000)
    expect(check('look at it', 'look it it').slots[1]?.kind).not.toBe('nearMiss'); // 'at' stays empty, the 2nd 'it' is extra
    expect(check('it is red', 'it as red').slots[1]?.kind).toBe('wrong'); // not a near-miss: a wrong word (#20261211-090000)
    expect(check('an apple', 'a apple').slots[0]?.kind).toBe('wrong'); // not a near-miss: a wrong word (#20261211-090000)
    // 3 letters is still checked
    expect(check('turn it off now', 'turn it of now').slots[2]?.kind).toBe('nearMiss');
  });

  it('takes the minimum word length from the config', () => {
    const config = mergeGradingConfig({ nearMiss: { minWordLen: 2 } });
    expect(check('I left it on the table', 'I left it in the table', { config }).slots[3]?.kind).toBe('nearMiss');
  });

  it('uses the thresholds from the config', () => {
    const config = mergeGradingConfig({ nearMiss: { shortWordMaxLen: 3, shortMaxDistance: 0, longMaxDistance: 1 } });
    expect(check('the cat sat', 'the cot sat', { config }).slots[1]?.kind).toBe('wrong'); // not a near-miss: a wrong word (#20261211-090000)
    expect(check('the house', 'the hause', { config }).slots[1]?.kind).toBe('nearMiss');
  });

  it('pairs a near-miss with the right word in its gap, not just the next one', () => {
    const { slots } = check('go to the store now', 'go stor now');
    expect(slots[3]?.kind).toBe('nearMiss');
    expect([slots[1], slots[2]].map((s) => s?.kind)).toEqual(['empty', 'empty']);
  });

  it('has no near-miss marks at level 0', () => {
    expect(check('the cat sat', 'the cot sat', { hintLevel: 0 }).slots[1]?.kind).toBe('empty');
  });

  it('a revealed word is shown as revealed, not as a near-miss', () => {
    expect(stateOf(check('the cat sat', 'the cot sat', { revealedWordIdx: [1] }).slots[1])).toEqual({
      kind: 'revealed',
      word: 'cat',
    });
  });

  it('prefers an exact any-position match over a near-miss at level 2', () => {
    // "the" typed after "sat" is not in order; at level 2 it fills slot 0 and is not a near-miss of "then".
    const { slots } = check('the cat sat then', 'cat sat the', { hintLevel: 2 });
    expect(stateOf(slots[0])).toEqual({ kind: 'anyPosition', word: 'the' });
    expect(stateOf(slots[3])).toEqual({ kind: 'empty' });
  });

  it('is still a near-miss at level 1 when the exact word is not allowed out of order', () => {
    const { slots } = check('the cat sat then', 'cat sat the');
    expect(stateOf(slots[0])).toEqual({ kind: 'empty' });
    expect(render(slots[3])).toBe('the‸');
  });
});

describe('first letters (level 3 and 4)', () => {
  it('gives the first character of every original word at level 3', () => {
    const r = check("Daniel's dog isn't 20", 'x', { hintLevel: 3 });
    expect(r.firstLetters).toEqual(['D', 'd', 'i', '2']);
    expect(r.firstLetters).toHaveLength(r.slots.length);
  });

  it('gives first letters at level 4 too, and the same slots as level 3', () => {
    const a = check('the cat sat', 'the cot', { hintLevel: 3 });
    const b = check('the cat sat', 'the cot', { hintLevel: 4 });
    expect(b.firstLetters).toEqual(['t', 'c', 's']);
    expect(b.slots).toEqual(a.slots);
  });

  it('gives no first letters below level 3', () => {
    expect(check('the cat', '', { hintLevel: 2 }).firstLetters).toBeUndefined();
    expect(check('the cat', '', { hintLevel: 0 }).firstLetters).toBeUndefined();
  });
});
