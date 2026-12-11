import { describe, expect, it } from 'vitest';
import { normalizeTokens } from '../src';

describe('normalizeTokens (F-11, FR-026)', () => {
  it('treats "I\'m twenty!" the same as "I\'m 20", but not as "I am 20" (spec US2 scenario 3)', () => {
    expect(normalizeTokens("I'm twenty!")).toEqual(["i'm", 'twenty']);
    expect(normalizeTokens("I'm 20")).toEqual(["i'm", 'twenty']);
    expect(normalizeTokens('I am 20')).toEqual(['i', 'am', 'twenty']);
  });

  describe('case and punctuation', () => {
    it('lower-cases every token', () => {
      expect(normalizeTokens('Hello World')).toEqual(['hello', 'world']);
    });

    it('removes punctuation and quotes around words', () => {
      expect(normalizeTokens('"Yes," she said. "Really?!"')).toEqual(['yes', 'she', 'said', 'really']);
      expect(normalizeTokens("'Hello' (world) [again]; ok: done…")).toEqual([
        'hello',
        'world',
        'again',
        'ok',
        'done',
      ]);
    });

    it('keeps in-word apostrophes, including curly ones', () => {
      expect(normalizeTokens("John's dog")).toEqual(["john's", 'dog']);
      expect(normalizeTokens('John’s dog')).toEqual(["john's", 'dog']);
    });

    it('splits on hyphens and dashes', () => {
      expect(normalizeTokens('a well-known man')).toEqual(['a', 'well', 'known', 'man']);
      expect(normalizeTokens('yes—no – maybe')).toEqual(['yes', 'no', 'maybe']);
    });

    it('returns no tokens for empty or punctuation-only text', () => {
      expect(normalizeTokens('')).toEqual([]);
      expect(normalizeTokens('   \n\t ')).toEqual([]);
      expect(normalizeTokens('... ?! —')).toEqual([]);
    });

    it('collapses any whitespace, including new lines', () => {
      expect(normalizeTokens('  one\n two\t\tthree ')).toEqual(['one', 'two', 'three']);
    });
  });

  describe('contractions are kept as one token (owner decision 2026-12-10)', () => {
    it.each([
      ["I'm", ["i'm"]],
      ["won't", ["won't"]],
      ["can't", ["can't"]],
      ["don't", ["don't"]],
      ["it's", ["it's"]],
      ["we'll", ["we'll"]],
      ["They're", ["they're"]],
      ["I'd", ["i'd"]],
      ['cannot', ['cannot']],
    ])('keeps %s', (input, expected) => {
      expect(normalizeTokens(input)).toEqual(expected);
    });

    it('turns curly and modifier apostrophes into a straight one', () => {
      expect(normalizeTokens('I’ve')).toEqual(["i've"]);
      expect(normalizeTokens('don‘t')).toEqual(["don't"]);
      expect(normalizeTokens('itʼs')).toEqual(["it's"]);
      expect(normalizeTokens('I’m here')).toEqual(normalizeTokens("I'm here"));
    });

    it('does not match the contracted and the full form, in either direction', () => {
      expect(normalizeTokens("We don't know")).not.toEqual(normalizeTokens('we do not know'));
      expect(normalizeTokens('I will not go')).not.toEqual(normalizeTokens("I won't go"));
    });
  });

  describe('numbers 0–999 999', () => {
    it.each([
      ['0', 'zero'],
      ['7', 'seven'],
      ['13', 'thirteen'],
      ['20', 'twenty'],
      ['21', 'twenty one'],
      ['99', 'ninety nine'],
      ['100', 'one hundred'],
      ['105', 'one hundred five'],
      ['999', 'nine hundred ninety nine'],
      ['1000', 'one thousand'],
      ['1,234', 'one thousand two hundred thirty four'],
      ['20,000', 'twenty thousand'],
      ['100001', 'one hundred thousand one'],
      ['999999', 'nine hundred ninety nine thousand nine hundred ninety nine'],
    ])('writes %s as "%s"', (digits, words) => {
      expect(normalizeTokens(digits)).toEqual(words.split(' '));
    });

    it('matches a hyphenated number in words', () => {
      expect(normalizeTokens('twenty-one')).toEqual(normalizeTokens('21'));
    });

    it('writes simple decimals with "point"', () => {
      expect(normalizeTokens('3.5')).toEqual(['three', 'point', 'five']);
      expect(normalizeTokens('0.25')).toEqual(['zero', 'point', 'two', 'five']);
    });

    it('converts numbers inside a sentence and ignores a final full stop', () => {
      expect(normalizeTokens('I have 3 cats.')).toEqual(['i', 'have', 'three', 'cats']);
    });

    it('keeps numbers above 999 999 as digits without separators', () => {
      expect(normalizeTokens('1000000')).toEqual(['1000000']);
      expect(normalizeTokens('1,000,000')).toEqual(['1000000']);
    });
  });

  describe('ordinals', () => {
    it.each([
      ['1st', 'first'],
      ['2nd', 'second'],
      ['3rd', 'third'],
      ['4th', 'fourth'],
      ['5th', 'fifth'],
      ['8th', 'eighth'],
      ['9th', 'ninth'],
      ['12th', 'twelfth'],
      ['20th', 'twentieth'],
      ['21st', 'twenty first'],
      ['100th', 'one hundredth'],
      ['1000th', 'one thousandth'],
      ['1,001st', 'one thousand first'],
    ])('writes %s as "%s"', (digits, words) => {
      expect(normalizeTokens(digits)).toEqual(words.split(' '));
    });

    it('accepts upper-case suffixes', () => {
      expect(normalizeTokens('the 2ND time')).toEqual(['the', 'second', 'time']);
    });

    it('matches the ordinal in words', () => {
      expect(normalizeTokens('my twenty-first birthday')).toEqual(normalizeTokens('my 21st birthday'));
    });
  });

  describe('British to American spelling', () => {
    it('maps British spellings from the bundled list', () => {
      expect(normalizeTokens('The colour of her Behaviour')).toEqual(['the', 'color', 'of', 'her', 'behavior']);
    });

    it('leaves words that are not in the list unchanged', () => {
      expect(normalizeTokens('color behavior')).toEqual(['color', 'behavior']);
    });
  });

  it('does not treat object property names as list entries', () => {
    expect(normalizeTokens('constructor toString hasOwnProperty')).toEqual([
      'constructor',
      'tostring',
      'hasownproperty',
    ]);
  });
});
