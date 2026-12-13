import { ProblemException } from '../../src/common/http/problem';
import { normaliseTag, normaliseTags } from '../../src/library/tags';

// Spec 004 FR-034, research R13: tags compared without letter case and extra spaces.
describe('normaliseTag', () => {
  it.each([
    ['Job Interview', 'job interview'],
    ['  job   interview ', 'job interview'],
    ['JOB\tINTERVIEW\n', 'job interview'],
    ['   ', ''],
  ])('%j → %j', (raw, expected) => {
    expect(normaliseTag(raw)).toBe(expected);
  });
});

describe('normaliseTags', () => {
  const code = (fn: () => unknown): unknown => {
    try {
      fn();
    } catch (err) {
      return err instanceof ProblemException ? err.problem.code : err;
    }
    return undefined;
  };

  it('removes duplicates after normalising, keeping the first order', () => {
    expect(normaliseTags(['Travel', ' job interview', 'travel ', 'Job  Interview'])).toEqual(['travel', 'job interview']);
  });

  it('allows 10 tags of 40 characters', () => {
    const tags = Array.from({ length: 10 }, (_, i) => `${i}`.padEnd(40, 'x'));
    expect(normaliseTags(tags)).toHaveLength(10);
  });

  it('refuses more than 10 different tags, an empty tag, a tag over 40 characters or with control characters', () => {
    expect(code(() => normaliseTags(Array.from({ length: 11 }, (_, i) => `t${i}`)))).toBe('invalid_tags');
    expect(code(() => normaliseTags(['  ']))).toBe('invalid_tags');
    expect(code(() => normaliseTags(['x'.repeat(41)]))).toBe('invalid_tags');
    expect(code(() => normaliseTags(['bad\u0007tag']))).toBe('invalid_tags');
  });
});
