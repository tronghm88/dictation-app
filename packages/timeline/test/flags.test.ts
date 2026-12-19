import { describe, expect, it } from 'vitest';
import { defaultTimelineConfig, flags, timelineFlags } from '../src';
import { clone, sn, wd } from './helpers';

const cfg = defaultTimelineConfig; // silence 2 s, long 15 s / 25 words, gap 3 s
const clean = sn([wd('Hello', 1.0, 1.4), wd('there', 1.5, 2.0)], { start: 0.9, end: 2.1 });

describe('flags (FR-015, clarification U1)', () => {
  it('no flag for a clean sentence followed by a close one', () => {
    expect(flags(clean, sn([wd('Hi', 2.3, 2.6)]), cfg)).toEqual([]);
    expect(flags(clean, undefined, cfg)).toEqual([]);
  });

  it('empty: no words', () => {
    expect(flags(sn([], { start: 1, end: 2 }), undefined, cfg)).toEqual(['empty']);
  });

  it('silence: more than silenceS without a word inside the sentence', () => {
    const s = sn([wd('one', 1.0, 1.3), wd('two', 3.4, 3.7)]); // 2.1 s between the words
    expect(flags(s, undefined, cfg)).toContain('silence');
    const t = sn([wd('one', 1.0, 1.3), wd('two', 3.3, 3.7)]); // exactly 2 s: not more
    expect(flags(t, undefined, cfg)).not.toContain('silence');
  });

  it('silence: also at the start or the end edge', () => {
    expect(flags(sn([wd('one', 3.2, 3.5)], { start: 1.0, end: 3.6 }), undefined, cfg)).toContain('silence');
    expect(flags(sn([wd('one', 1.0, 1.3)], { start: 1.0, end: 3.5 }), undefined, cfg)).toContain('silence');
  });

  it('silence: overlapping words still cover the time', () => {
    const s = sn([wd('long', 1.0, 4.0), wd('short', 1.5, 1.8), wd('end', 4.0, 4.2)]);
    expect(flags(s, undefined, cfg)).not.toContain('silence');
  });

  it('too_long: by seconds or by words', () => {
    expect(
      flags(sn([wd('a', 0, 1), wd('b', 15.0, 15.2)], { start: 0, end: 15.2 }), undefined, {
        ...cfg,
        silenceS: 99,
      }),
    ).toEqual(['too_long']);
    const many = Array.from({ length: 26 }, (_, i) => wd(`w${i}`, i * 0.3, i * 0.3 + 0.25));
    expect(flags(sn(many), undefined, cfg)).toEqual(['too_long']);
    expect(flags(sn(many.slice(0, 25)), undefined, cfg)).toEqual([]);
  });

  it('overlap: the next sentence starts before this one ends; touching is fine', () => {
    expect(flags(clean, sn([wd('Hi', 2.3, 2.6)], { start: 2.0 }), cfg)).toEqual(['overlap']);
    expect(flags(clean, sn([wd('Hi', 2.3, 2.6)], { start: 2.1 }), cfg)).toEqual([]);
  });

  it('gap: more than gapS to the next sentence', () => {
    expect(flags(clean, sn([wd('Hi', 5.2, 5.5)]), cfg)).toEqual(['gap']);
    expect(flags(clean, sn([wd('Hi', 5.1, 5.5)]), cfg)).toEqual([]);
  });

  it('cut_word: an edge inside a word', () => {
    expect(flags({ ...clean, start: 1.2 }, undefined, cfg)).toEqual(['cut_word']);
    expect(flags({ ...clean, end: 1.8 }, undefined, cfg)).toEqual(['cut_word']);
    expect(flags({ ...clean, start: 1.0, end: 2.0 }, undefined, cfg)).toEqual([]); // at the word edge: not cut
  });

  it('word_outside: a word whose middle point is outside the sentence', () => {
    const s = { ...clean, end: 1.7 }; // "there" 1.5–2.0, middle 1.75 > 1.7; also cut
    expect(flags(s, undefined, cfg)).toEqual(['cut_word', 'word_outside']);
    const after = sn([wd('Hello', 1.0, 1.4), wd('there', 2.5, 2.8)], { start: 0.9, end: 2.1 });
    expect(flags(after, undefined, cfg)).toEqual(['word_outside']);
  });

  it('never moves a word or changes the sentence', () => {
    const s = { ...clean, start: 1.2, end: 1.7 };
    const before = clone(s);
    flags(s, undefined, cfg);
    expect(s).toEqual(before);
  });
});

describe('timelineFlags', () => {
  it('flags every row; an overlap marks both neighbours', () => {
    const list = [clean, sn([wd('Hi', 2.3, 2.6)], { start: 2.0 }), sn([wd('Bye', 9.0, 9.4)])];
    expect(timelineFlags(list, cfg)).toEqual([['overlap'], ['overlap', 'gap'], []]);
  });
});
