import { firstCheckErrors } from '../../src/practice/first-check-errors';

describe('firstCheckErrors (security review M1, L2)', () => {
  it('classifies a normal answer', () => {
    expect(firstCheckErrors('over there now', 'over their now')).toEqual([
      { wordIndex: 1, expected: 'there', typed: 'their', errorType: 'spelling' },
    ]);
  });

  it('stores no part of an email typed by mistake', () => {
    expect(firstCheckErrors('please call him at home now', 'please jane.doe@example.com now')).toEqual([]);
  });

  it('skips texts that are too long for a sentence, and keeps a long real sentence', () => {
    const words = (n: number, w: string) => Array(n).fill(w).join(' ');
    expect(firstCheckErrors(words(101, 'a'), 'b')).toEqual([]);
    expect(firstCheckErrors('a', words(101, 'b'))).toEqual([]);
    expect(firstCheckErrors(words(100, 'big'), words(100, 'cat'))).toHaveLength(100);
  });
});
