import { describe, expect, it } from 'vitest';
import { validateTimeline } from '../src';
import type { Sentence } from '../src';
import { sn, wd } from './helpers';

const ok = (): Sentence[] => [
  sn([wd('Hello', 1.1, 1.5), wd('there', 1.6, 2.0)], { start: 1.0, end: 2.5 }),
  sn([wd('How', 2.6, 2.9), wd('are', 3.0, 3.3)], { start: 2.5, end: 3.5 }), // touches the previous one
];
const codes = (s: Sentence[], durationS = 10) => validateTimeline(s, durationS).map((p) => [p.code, p.index]);

describe('validateTimeline (FR-023)', () => {
  it('accepts a valid timeline; touching sentences are allowed', () => {
    expect(validateTimeline(ok(), 10)).toEqual([]);
  });

  it('refuses an empty timeline', () => {
    expect(validateTimeline([], 10)).toEqual([
      { index: null, code: 'no_sentences', detail: expect.any(String) },
    ]);
  });

  it('refuses a sentence that ends before or at its start', () => {
    const s = ok();
    s[1] = { ...s[1]!, end: 2.5 };
    expect(codes(s)).toContainEqual(['end_before_start', 1]);
    s[1] = { ...s[1]!, end: 2.4 };
    expect(codes(s)).toContainEqual(['end_before_start', 1]);
  });

  it('refuses overlapping sentences and points to the later one', () => {
    const s = ok();
    s[1] = { ...s[1]!, start: 2.4 };
    expect(codes(s)).toEqual([['overlap', 1]]);
  });

  it('refuses a sentence outside the media', () => {
    const s = ok();
    s[0] = { ...s[0]!, start: -0.1 };
    expect(codes(s)).toEqual([['outside_media', 0]]);
    expect(codes(ok(), 3.4)).toEqual([['outside_media', 1]]);
    expect(codes(ok(), 3.5)).toEqual([]);
  });

  it('refuses a sentence with no words', () => {
    const s = ok();
    s[0] = { ...s[0]!, words: [] };
    expect(codes(s)).toEqual([['no_words', 0]]);
  });

  it('refuses a word longer than 50 characters and names the word', () => {
    const s = ok();
    s[1] = { ...s[1]!, words: [wd('x'.repeat(51), 2.6, 2.9)] };
    const p = validateTimeline(s, 10);
    expect(p).toEqual([{ index: 1, code: 'word_too_long', wordIndex: 0, detail: expect.any(String) }]);
    s[1] = { ...s[1]!, words: [wd('x'.repeat(50), 2.6, 2.9)] };
    expect(validateTimeline(s, 10)).toEqual([]);
  });

  it('refuses words out of time order', () => {
    const s = ok();
    s[0] = { ...s[0]!, words: [wd('there', 1.6, 2.0), wd('Hello', 1.1, 1.5)] };
    expect(validateTimeline(s, 10)).toEqual([
      { index: 0, code: 'words_out_of_order', wordIndex: 1, detail: expect.any(String) },
    ]);
    s[0] = { ...s[0]!, words: [wd('Hello', 1.5, 1.1)] }; // a word that ends before its start
    expect(codes(s)).toEqual([['words_out_of_order', 0]]);
  });

  it('does NOT refuse a cut word or a word outside [start, end] (clarification U1: warning only)', () => {
    const s = ok();
    s[0] = { ...s[0]!, start: 1.3, end: 1.8 }; // "Hello" cut by the start, "there" cut by the end
    s[1] = { ...s[1]!, words: [...s[1]!.words, wd('you', 3.6, 3.9)] }; // "you" after the end
    expect(validateTimeline(s, 10)).toEqual([]);
  });

  it('lists every problem, in sentence order', () => {
    const s = ok();
    s[0] = { ...s[0]!, words: [] };
    s[1] = { ...s[1]!, start: 2.0, end: 11 };
    expect(codes(s)).toEqual([
      ['no_words', 0],
      ['overlap', 1],
      ['outside_media', 1],
    ]);
  });

  it('compares to the millisecond (no float noise)', () => {
    const s = ok();
    s[0] = { ...s[0]!, end: 2.2 + 0.1 }; // 2.3000000000000003
    s[1] = { ...s[1]!, start: 2.3 }; // touching, not overlapping
    expect(validateTimeline(s, 10)).toEqual([]);
  });
});
