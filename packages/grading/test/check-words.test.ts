import { describe, expect, it } from 'vitest';
import { checkAnswer, defaultGradingConfig } from '../src';
import type { CheckInput } from '../src';

// Owner decision 2026-12-10: the hint word frame shows the ORIGINAL words of the sentence.
// Grading (isExactMatch, accuracy, words) stays token-based.
const DOUG = "Hi, I'm Doug. I'm 20 and I live in Zambia.";

const check = (expected: string, typed: string, extra: Partial<CheckInput> = {}) =>
  checkAnswer({ expected, typed, hintLevel: 1, revealedWordIdx: [], config: defaultGradingConfig, ...extra });

describe('checkAnswer slots: one per original word', () => {
  it('has 10 empty slots for the example sentence, sized by the original word, with punctuation outside', () => {
    const { slots } = check(DOUG, '');
    expect(slots).toEqual([
      { kind: 'empty', before: '', after: ',', length: 2 },
      { kind: 'empty', before: '', after: '', length: 3 },
      { kind: 'empty', before: '', after: '.', length: 4 },
      { kind: 'empty', before: '', after: '', length: 3 },
      { kind: 'empty', before: '', after: '', length: 2 },
      { kind: 'empty', before: '', after: '', length: 3 },
      { kind: 'empty', before: '', after: '', length: 1 },
      { kind: 'empty', before: '', after: '', length: 4 },
      { kind: 'empty', before: '', after: '', length: 2 },
      { kind: 'empty', before: '', after: '.', length: 6 },
    ]);
  });

  it('shows correct words as written (capitals, apostrophes, digits)', () => {
    const r = check(DOUG, "hi i'm doug i'm twenty and i live in zambia");
    expect(r.isExactMatch).toBe(true);
    expect(r.slots.map((s) => (s.kind === 'correct' ? s.word : s.kind))).toEqual([
      'Hi', "I'm", 'Doug', "I'm", '20', 'and', 'I', 'live', 'in', 'Zambia',
    ]); // prettier-ignore
    expect(r.slots[2]).toEqual({
      kind: 'correct',
      word: 'Doug',
      ordered: true,
      before: '',
      after: '.',
      length: 4,
    });
  });

  it('keeps grading token-based: "I\'m 20" typed as "I’m twenty" is exact, accuracy and words use tokens', () => {
    const r = check(DOUG, "Hi I’m Doug, I'm twenty and I live in Zambia");
    expect(r.isExactMatch).toBe(true);
    expect(r.accuracy).toBe(1);
    expect(r.words).toHaveLength(10);
    const multi = check('a well-known man', 'a well man');
    expect(multi.accuracy).toBeCloseTo(3 / 4, 10);
    expect(multi.words.map((w) => w.state)).toEqual(['correct', 'correct', 'missing', 'correct']);
  });

  it('marks a word of several tokens correct only when all its tokens are matched in order', () => {
    expect(check('a well-known man', 'a well known man').slots[1]).toEqual({
      kind: 'correct',
      word: 'well-known',
      ordered: true,
      before: '',
      after: '',
      length: 10,
    });
    expect(check('I was 21 then', 'I was twenty one then').slots[2]).toMatchObject({
      kind: 'correct',
      word: '21',
    });
  });

  it('leaves a word with only some tokens matched empty, without any of its content', () => {
    const a = check('a well-known man', 'a well man', { hintLevel: 2 });
    expect(a.slots[1]).toEqual({ kind: 'empty', before: '', after: '', length: 10 });
    const b = check('I was 21 then', 'I was twenty then', { hintLevel: 2 });
    expect(b.slots[2]).toEqual({ kind: 'empty', before: '', after: '', length: 2 });
    expect(b.slots.map((s) => s.kind)).toEqual(['correct', 'correct', 'empty', 'correct']);
  });

  it('is anyPosition when all tokens are matched and one only by any-position (level 2)', () => {
    // tokens: twenty one x — "one x" are in order, "twenty" only out of order.
    const { slots } = check('21 x', 'one x twenty', { hintLevel: 2 });
    expect(slots[0]).toEqual({ kind: 'anyPosition', word: '21', before: '', after: '', length: 2 });
    expect(slots[1]).toMatchObject({ kind: 'correct', word: 'x' });
    // level 1 shows no any-position words, so the partly matched word stays empty
    expect(check('21 x', 'one x twenty').slots[0]?.kind).toBe('empty');
  });

  it('shows a near-miss only for a word of one token, compared with its token', () => {
    expect(check('the colour red', 'the colr red').slots[1]).toEqual({
      kind: 'nearMiss',
      typed: 'colr',
      marks: [{ kind: 'ok' }, { kind: 'ok' }, { kind: 'ok' }, { kind: 'missing' }, { kind: 'ok' }],
      before: '',
      after: '',
      length: 6,
    });
    // "wel" is a near-miss of the token "well", but "well-known" has two tokens: no near-miss.
    expect(check('a well-known man', 'a wel known man').slots[1]?.kind).toBe('empty');
  });

  it('reveals original words by original word index', () => {
    const { slots } = check(DOUG, 'hi', { revealedWordIdx: [0, 1, 4, 9] });
    expect(slots[0]).toMatchObject({ kind: 'correct', word: 'Hi' });
    expect(slots[1]).toEqual({ kind: 'revealed', word: "I'm", before: '', after: '', length: 3 });
    expect(slots[4]).toEqual({ kind: 'revealed', word: '20', before: '', after: '', length: 2 });
    expect(slots[9]).toEqual({ kind: 'revealed', word: 'Zambia', before: '', after: '.', length: 6 });
  });

  it('reveals a partly typed word of several tokens', () => {
    expect(check('a well-known man', 'a well man', { revealedWordIdx: [1] }).slots[1]).toMatchObject({
      kind: 'revealed',
      word: 'well-known',
    });
  });

  it('ignores revealed indexes outside the original words (e.g. old token indexes)', () => {
    const { slots } = check(DOUG, '', { revealedWordIdx: [10, 11, -1, 2.5] });
    expect(slots).toHaveLength(10);
    expect(slots.every((s) => s.kind === 'empty')).toBe(true);
  });

  it('gives the first character of each original word, without leading punctuation (level 3)', () => {
    expect(check(DOUG, '', { hintLevel: 3 }).firstLetters).toEqual([
      'H',
      'I',
      'D',
      'I',
      '2',
      'a',
      'I',
      'l',
      'i',
      'Z',
    ]);
    expect(check('"Yes," \'tis (well-known)', '', { hintLevel: 3 }).firstLetters).toEqual(['Y', 't', 'w']);
  });

  it('shows a punctuation-only word next to the slot before it', () => {
    expect(check('I came — I saw', '').slots.map((s) => [s.before, s.length, s.after])).toEqual([
      ['', 1, ''],
      ['', 4, ' —'],
      ['', 1, ''],
      ['', 3, ''],
    ]);
  });

  it('marks a word correct at level 0 only when all its tokens are in order', () => {
    const r = check('I was 21 then', 'I was twenty then', { hintLevel: 0 });
    expect(r.slots.map((s) => s.kind)).toEqual(['correct', 'correct', 'empty', 'correct']);
  });
});
