import { describe, expect, it } from 'vitest';
import { classifyErrors, type ErrorType } from '../src';

/** Error types in order, with the pair they were found on: `type expected→typed`. */
const kinds = (expected: string, typed: string) =>
  classifyErrors(expected, typed).map((e) => `${e.errorType} ${e.expected}→${e.typed}`);
const types = (expected: string, typed: string): ErrorType[] => classifyErrors(expected, typed).map((e) => e.errorType);

describe('classifyErrors (FR-061, research R10)', () => {
  it('gives nothing for a correct answer, also after normalisation', () => {
    expect(classifyErrors("I'm 20, and I live here.", 'i’m twenty and i live here')).toEqual([]);
  });

  it.each([
    ['I receive it', 'I recieve it', 'spelling receive→recieve'],
    ['I wanted it', 'I want it', 'inflection wanted→want'],
    ['he wants it', 'he wanted it', 'inflection wants→wanted'],
    ['he goes home', 'he go home', 'inflection goes→go'],
    ["the dog's bone", 'the dog bone', "inflection dog's→dog"],
    ['we have a lot here', 'we have alot here', 'word_boundary a lot→alot'],
    ['go into it', 'go in to it', 'word_boundary into→in to'],
    ['after class now', 'after clas now', 'spelling class→clas'],
    ['two classes now', 'two class now', 'inflection classes→class'],
    ['over there now', 'over their now', 'spelling there→their'],
    ['my cat sleeps', 'my house sleeps', 'wrong_word cat→house'],
    ['a red big car', 'a red car', 'missing big→'],
    ['a red car', 'a red big car', 'extra →big'],
  ])('%s / %s', (expected, typed, want) => {
    expect(kinds(expected, typed)).toEqual([want]);
  });

  it('"go store" for "go to the store" gives missing_function_word twice', () => {
    expect(classifyErrors('go to the store', 'go store')).toEqual([
      { wordIndex: 1, expected: 'to', typed: '', errorType: 'missing_function_word' },
      { wordIndex: 2, expected: 'the', typed: '', errorType: 'missing_function_word' },
    ]);
  });

  it('pairs the most similar words of a gap, not simply the first ones', () => {
    expect(kinds('go to the stores', 'go store')).toEqual([
      'missing_function_word to→',
      'missing_function_word the→',
      'inflection stores→store',
    ]);
  });

  it('pairs two forms of one word before words that only look alike', () => {
    expect(kinds('are going to the store', 'are go store')).toEqual([
      'inflection going→go',
      'missing_function_word to→',
      'missing_function_word the→',
    ]);
  });

  it('finds a word boundary error next to another error', () => {
    expect(kinds('we eat a lot of beans', 'we eat alot of jeans')).toEqual(['word_boundary a lot→alot', 'spelling beans→jeans']);
  });

  it('never calls one-letter words a spelling error of each other', () => {
    expect(types('a dog', 'i dog')).toEqual(['wrong_word']);
  });

  it('an empty answer is every word missing; an extra word is placed after the words before it', () => {
    expect(types('the big cat', '')).toEqual(['missing_function_word', 'missing', 'missing']);
    expect(classifyErrors('big cat', 'big fat cat')).toEqual([{ wordIndex: 1, expected: '', typed: 'fat', errorType: 'extra' }]);
  });
});
