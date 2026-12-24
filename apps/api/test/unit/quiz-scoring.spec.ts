import { scoreTry } from '../../src/quiz/scoring';

/** Spec 007 T035: the two scores (research R4, data-model §5). Code computes, no AI (FR-026). */

const q = (id: string, answerIdx: number, removed = false) => ({ id, answerIdx, removed });
const five = [q('a', 0), q('b', 1), q('c', 2), q('d', 0), q('e', 1)];

describe('scoreTry', () => {
  it('scores the first answers and the final answers separately (3 of 5 → 60, 5 of 5 → 100)', () => {
    const first = { a: 0, b: 1, c: 2, d: 1, e: 0 };
    const final = { a: 0, b: 1, c: 2, d: 0, e: 1 };
    expect(scoreTry(five, first, final)).toEqual({ firstScore: 60, finalScore: 100, total: 5 });
  });

  it('counts a blank as wrong', () => {
    expect(scoreTry(five, {}, { a: 0, b: 1 })).toEqual({ firstScore: 0, finalScore: 40, total: 5 });
  });

  it('rounds to a whole number', () => {
    const three = five.slice(0, 3);
    expect(scoreTry(three, { a: 0 }, { a: 0, b: 1 })).toEqual({ firstScore: 33, finalScore: 67, total: 3 });
  });

  it('leaves removed questions out of both scores (FR-041)', () => {
    const questions = [q('a', 0), q('b', 1, true), q('c', 2), q('d', 0, true)];
    expect(scoreTry(questions, { a: 0, b: 1, d: 0 }, { a: 0, c: 2 })).toEqual({
      firstScore: 50,
      finalScore: 100,
      total: 2,
    });
  });

  it('has no score when no question is left', () => {
    expect(scoreTry([q('a', 0, true)], { a: 0 }, { a: 0 })).toEqual({ firstScore: null, finalScore: null, total: 0 });
    expect(scoreTry([], {}, {})).toEqual({ firstScore: null, finalScore: null, total: 0 });
  });
});
