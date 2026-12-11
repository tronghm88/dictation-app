// Wrong and extra typed words in the hint frame (#20261211-090000, spec US3 scenario 3 changed).
import { describe, expect, it } from 'vitest';
import { checkAnswer, defaultGradingConfig } from '../src';
import type { CheckInput, WordSlot } from '../src';

const check = (expected: string, typed: string, extra: Partial<CheckInput> = {}) =>
  checkAnswer({ expected, typed, hintLevel: 1, revealedWordIdx: [], config: defaultGradingConfig, ...extra });

/** Compact view: correct words as text, wrong as `~typed~`, empty as `_`. */
const view = (slots: WordSlot[]) =>
  slots.map((s) =>
    s.kind === 'correct' || s.kind === 'anyPosition' || s.kind === 'revealed'
      ? s.word
      : s.kind === 'wrong'
        ? `~${s.typed}~`
        : s.kind === 'nearMiss'
          ? `{${s.typed}}`
          : '_',
  );

describe('checkAnswer: wrong words in their slot (level ≥ 1)', () => {
  it('shows a wrong word in the middle of a sentence in its slot', () => {
    const r = check(
      'The weather in Hanoi is usually very hot during the summer months.',
      'the weather in hanoi is usually really hot during the summer months',
    );
    expect(r.slots[6]).toMatchObject({ kind: 'wrong', typed: 'really', length: 4 });
    expect(r.slots.filter((s) => s.kind === 'correct')).toHaveLength(11);
    expect(r.extras).toEqual([]);
  });

  it('puts the most similar typed word in the slot and the other one is extra ("big dogs" for "cats")', () => {
    const r = check('I like cats.', 'i like big dogs');
    expect(view(r.slots)).toEqual(['I', 'like', '~dogs~']);
    expect(r.extras).toEqual([{ afterWord: 1, typed: 'big' }]);
  });

  it('"professor whit": "whit" is wrong in the next slot; later slots stay empty (spec US3 scenario 3)', () => {
    const r = check(
      'Professor Whitmore had promised to finish the report before the conference in Lisbon.',
      'professor whit',
    );
    expect(r.slots[1]).toMatchObject({ kind: 'wrong', typed: 'whit' });
    expect(r.slots.slice(2).every((s) => s.kind === 'empty')).toBe(true);
    expect(r.extras).toEqual([]);
  });

  it('after the last match, typed words fill the next free slots in order, never a slot further on', () => {
    const r = check('where do you think we are', 'where thong');
    expect(view(r.slots)).toEqual(['where', '~thong~', '_', '_', '_', '_']);
  });

  it('between two matches, a typed word takes the most similar free slot', () => {
    const r = check('where do you think we are', 'where thong we are');
    expect(view(r.slots)).toEqual(['where', '_', '_', '~thong~', 'we', 'are']);
  });

  it('keeps several wrong and extra words in order with near-misses', () => {
    const r = check(
      'Most people think that learning a new language is difficult, but it can be fun.',
      'most people thinks that learn new languages is difficult but it could be very fun',
    );
    expect(view(r.slots)).toEqual([
      'Most',
      'people',
      '{thinks}',
      'that',
      '~learn~',
      '_',
      'new',
      '{languages}',
      'is',
      'difficult',
      'but',
      'it',
      '~could~',
      'be',
      'fun',
    ]);
    expect(r.extras).toEqual([{ afterWord: 13, typed: 'very' }]);
  });

  it('does not jump ahead to a later equal word: "hi i am doug" keeps "Doug" in place (LCS tie)', () => {
    const r = check("Hi, I'm Doug. I'm 20 and I live in Zambia.", 'hi i am doug');
    expect(view(r.slots)).toEqual(['Hi', '~i~', 'Doug', '_', '_', '_', '_', '_', '_', '_']);
    expect(r.extras).toEqual([{ afterWord: 1, typed: 'am' }]);
  });

  it('shows the typed word of a slot as a revealed word when it is revealed', () => {
    const r = check('I like cats.', 'i like dogs', { revealedWordIdx: [2] });
    expect(r.slots[2]).toMatchObject({ kind: 'revealed', word: 'cats' });
  });

  it('keeps the placeholder of a word of several tokens; its typed words are extra', () => {
    const r = check('a well-known man', 'a good man');
    expect(view(r.slots)).toEqual(['a', '_', 'man']);
    expect(r.extras).toEqual([{ afterWord: 1, typed: 'good' }]);
  });
});

describe('checkAnswer: extra typed words (level ≥ 1)', () => {
  it('shows an extra word in the middle between its neighbours', () => {
    const r = check(
      'She has been working at this company for almost ten years.',
      'she has been working at this big company for almost ten years',
    );
    expect(r.slots.every((s) => s.kind === 'correct')).toBe(true);
    expect(r.extras).toEqual([{ afterWord: 5, typed: 'big' }]);
    expect(r.isExactMatch).toBe(false);
  });

  it('shows a repeated word as extra after the first one', () => {
    const r = check(
      'He told me that he would call me back later.',
      'he told me that that he would call me back later',
    );
    expect(r.extras).toEqual([{ afterWord: 3, typed: 'that' }]);
  });

  it('shows an extra word before the first slot with afterWord -1', () => {
    expect(check('I went to school.', 'so i went to school').extras).toEqual([
      { afterWord: -1, typed: 'so' },
    ]);
  });

  it('shows extra words at the end of the sentence', () => {
    expect(check('I went to school.', 'i went to school today').extras).toEqual([
      { afterWord: 3, typed: 'today' },
    ]);
  });

  it('does not show a word that is an any-position match at level 2 as extra', () => {
    const r = check(
      'Can you tell me where the nearest station is?',
      'can you tell me where is the nearest station',
      { hintLevel: 2 },
    );
    expect(r.extras).toEqual([]);
    expect(r.slots[8]).toMatchObject({ kind: 'anyPosition', word: 'is' });
  });

  it('shows the same word as extra at level 1 (no any-position hints yet)', () => {
    const r = check(
      'Can you tell me where the nearest station is?',
      'can you tell me where is the nearest station',
    );
    expect(r.extras).toEqual([{ afterWord: 4, typed: 'is' }]);
    expect(r.slots[8]).toMatchObject({ kind: 'empty' });
  });

  it('gives no wrong slots and no extras at level 0, and keeps accuracy the same', () => {
    const a = check('I like cats.', 'i like big dogs', { hintLevel: 0 });
    const b = check('I like cats.', 'i like big dogs');
    expect(a.extras).toEqual([]);
    expect(a.slots.some((s) => s.kind === 'wrong')).toBe(false);
    expect(b.accuracy).toBe(a.accuracy);
    expect(b.isExactMatch).toBe(a.isExactMatch);
  });
});
