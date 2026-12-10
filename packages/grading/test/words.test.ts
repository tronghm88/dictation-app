import { describe, expect, it } from 'vitest';
import { displayWords, normalizeTokens } from '../src';
import { groupWords } from '../src/words';

/** Sentences of the other test files and of the fixture lesson, plus hard cases. */
const FIXTURES = [
  "Hi, I'm Doug. I'm 20 and I live in Zambia.",
  'Professor Whitmore had promised to finish the report before the conference in Lisbon.',
  "Maria was the only person who believed the strange story about the captain's ship.",
  "They couldn't afford to ignore the warnings any longer.",
  'Every morning, Daniel walks his dog along the river near Oxford.',
  'I am 20.',
  "He couldn't believe it was already 7 o'clock.",
  "Let's take a break and grab a coffee.",
  'See you next week, everyone.',
  '"Yes," she said. "Really?!"',
  "'Hello' (world) [again]; ok: done…",
  'John’s dog and rock’n’roll',
  'a well-known man, yes—no – maybe',
  "We don't know; I won't, can't, cannot.",
  'I have 3 cats, 1,234 dogs, 20,000 fish and 1,000,000 ants.',
  'It costs 3.5 or 0.25 or $20 (20%).',
  'my twenty-first birthday on the 21st, the 2ND time, the 1,001st guest',
  'The colour of her Behaviour',
  'I came — I saw … I left',
  '— Hello there !',
  "the dogs' bones and 'tis fine",
  'constructor toString hasOwnProperty',
  '  one\n two\t\tthree ',
  'café naïve',
  '... ?! —',
  '',
];

describe('displayWords: original words of the sentence and their tokens', () => {
  it('splits the example sentence into 10 original words with their tokens', () => {
    expect(displayWords("Hi, I'm Doug. I'm 20 and I live in Zambia.")).toEqual([
      { text: 'Hi', before: '', after: ',', tokenIdx: [0] },
      { text: "I'm", before: '', after: '', tokenIdx: [1] },
      { text: 'Doug', before: '', after: '.', tokenIdx: [2] },
      { text: "I'm", before: '', after: '', tokenIdx: [3] },
      { text: '20', before: '', after: '', tokenIdx: [4] },
      { text: 'and', before: '', after: '', tokenIdx: [5] },
      { text: 'I', before: '', after: '', tokenIdx: [6] },
      { text: 'live', before: '', after: '', tokenIdx: [7] },
      { text: 'in', before: '', after: '', tokenIdx: [8] },
      { text: 'Zambia', before: '', after: '.', tokenIdx: [9] },
    ]);
  });

  it.each(FIXTURES)(
    'keeps the invariant: the tokens of all words, in order, are normalizeTokens(text) — %j',
    (text) => {
      const words = displayWords(text);
      const all = normalizeTokens(text);
      expect(words.flatMap((w) => w.tokenIdx)).toEqual(all.map((_, i) => i));
      for (const w of words) expect(w.tokenIdx.length).toBeGreaterThan(0);
      if (words.length === 0) return;
      // Every word keeps its own text: words with tokens are never merged in the normal path.
      expect(
        words
          .map((w) => w.before + w.text + w.after)
          .join(' ')
          .replace(/\s+/g, ' '),
      ).toBe(text.trim().replace(/\s+/g, ' '));
    },
  );

  it('keeps hyphenated words, contractions, numbers and ordinals as one word', () => {
    const words = displayWords('a well-known man won’t pay 1,234 on the 21st or 3.5');
    expect(words.map((w) => w.text)).toEqual([
      'a',
      'well-known',
      'man',
      'won’t',
      'pay',
      '1,234',
      'on',
      'the',
      '21st',
      'or',
      '3.5',
    ]);
    expect(words.map((w) => w.tokenIdx.length)).toEqual([1, 2, 1, 1, 1, 6, 1, 1, 2, 1, 3]);
  });

  it('keeps the original spelling and case (British spelling, capitals, digits)', () => {
    expect(displayWords('The colour is 20').map((w) => w.text)).toEqual(['The', 'colour', 'is', '20']);
  });

  it('puts punctuation around a word in before / after, not in the word', () => {
    expect(displayWords('"Yes," she said. (Really?!)')).toEqual([
      { text: 'Yes', before: '"', after: ',"', tokenIdx: [0] },
      { text: 'she', before: '', after: '', tokenIdx: [1] },
      { text: 'said', before: '', after: '.', tokenIdx: [2] },
      { text: 'Really', before: '(', after: '?!)', tokenIdx: [3] },
    ]);
    expect(displayWords("the dogs' bones, 'tis $20 (20%)").map((w) => [w.before, w.text, w.after])).toEqual([
      ['', 'the', ''],
      ['', 'dogs', "'"],
      ['', 'bones', ','],
      ["'", 'tis', ''],
      ['$', '20', ''],
      ['(', '20', '%)'],
    ]);
  });

  it('keeps combining marks inside the word', () => {
    expect(displayWords('café.').map((w) => [w.text, w.after])).toEqual([['café', '.']]);
  });

  it('attaches a punctuation-only word to the word before it, or to the next word at the start', () => {
    expect(displayWords('I came — I saw …').map((w) => [w.before, w.text, w.after])).toEqual([
      ['', 'I', ''],
      ['', 'came', ' —'],
      ['', 'I', ''],
      ['', 'saw', ' …'],
    ]);
    expect(displayWords('— " Hello there !').map((w) => [w.before, w.text, w.after])).toEqual([
      ['— " ', 'Hello', ''],
      ['', 'there', ' !'],
    ]);
  });

  it('returns no words for empty or punctuation-only text', () => {
    expect(displayWords('')).toEqual([]);
    expect(displayWords('  ... ?! —  ')).toEqual([]);
  });
});

describe('groupWords fallback when the invariant breaks', () => {
  it('falls back to one word per normalised token, shown as the token', () => {
    // A tokenizer that is not word-by-word: the whole text gives one token per letter pair.
    const odd = (s: string) => (s.replace(/\s+/g, '').match(/.{1,2}/g) ?? []).map((t) => t.toLowerCase());
    expect(groupWords('abc de', odd)).toEqual([
      { text: 'ab', before: '', after: '', tokenIdx: [0] },
      { text: 'cd', before: '', after: '', tokenIdx: [1] },
      { text: 'e', before: '', after: '', tokenIdx: [2] },
    ]);
  });

  it('uses the normal path when the tokenizer works word by word', () => {
    const lower = (s: string) =>
      s
        .split(/\s+/)
        .filter(Boolean)
        .map((t) => t.toLowerCase());
    expect(groupWords('Ab Cd', lower).map((w) => w.text)).toEqual(['Ab', 'Cd']);
  });
});
