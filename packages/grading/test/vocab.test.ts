import { describe, expect, it } from 'vitest';
import { vocabStillMatches } from '../src';

describe('vocabStillMatches (FR-030a)', () => {
  it('keeps an item whose words are still in the corrected sentence', () => {
    expect(vocabStillMatches('give up', 'I will never give up on you')).toBe(true);
  });

  it('hides an item whose word was changed by the correction', () => {
    expect(vocabStillMatches('give up', 'I will never give in')).toBe(false);
    expect(vocabStillMatches('stubborn', 'He is very stable')).toBe(false);
  });

  it('compares normalised tokens (case, punctuation, contractions, spelling, numbers)', () => {
    expect(vocabStillMatches('Colour', 'What a color!')).toBe(true);
    expect(vocabStillMatches("I'm", 'Yes, I’m here.')).toBe(true);
    expect(vocabStillMatches('I am', "Yes, I'm here.")).toBe(false);
    expect(vocabStillMatches('twenty one', 'She is 21.')).toBe(true);
  });

  it('needs the tokens in the same order', () => {
    expect(vocabStillMatches('up give', 'never give up')).toBe(false);
  });

  it('accepts tokens in order with other words between them', () => {
    // research R10: "its normalised tokens appear in order" (separable phrasal verbs).
    expect(vocabStillMatches('pick up', 'please pick it up')).toBe(true);
  });

  it('matches whole tokens only', () => {
    expect(vocabStillMatches('cat', 'the category')).toBe(false);
  });

  it('counts a repeated word once per occurrence', () => {
    expect(vocabStillMatches('so so', 'it was so good')).toBe(false);
    expect(vocabStillMatches('so so', 'so it was so')).toBe(true);
  });

  it('never matches an item with no tokens', () => {
    expect(vocabStillMatches('', 'anything')).toBe(false);
    expect(vocabStillMatches('…', 'anything')).toBe(false);
  });

  it('does not match against an empty sentence', () => {
    expect(vocabStillMatches('hello', '')).toBe(false);
  });
});
