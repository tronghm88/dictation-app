import { shortParts } from '../../src/quiz/short-parts';

/** Spec 007 T035: short parts of 20–40 s cut at sentence boundaries (research R7, FR-018). */

/** Back-to-back sentences with these lengths in seconds, starting at 0. */
function sentences(...lengths: number[]) {
  let at = 0;
  return lengths.map((length) => ({ start: at, end: (at += length) }));
}
const parts = (...lengths: number[]) => shortParts(sentences(...lengths), 20, 40).map((p) => [p.startS, p.endS]);

describe('shortParts', () => {
  it('groups consecutive sentences until a part reaches the minimum length', () => {
    expect(parts(8, 8, 8, 8, 8, 8)).toEqual([
      [0, 24],
      [24, 48],
    ]);
  });

  it('keeps the pauses between sentences inside a part', () => {
    const spaced = [
      { start: 1, end: 9 },
      { start: 12, end: 22 },
      { start: 25, end: 50 },
    ];
    expect(shortParts(spaced, 20, 40)).toEqual([
      { startS: 1, endS: 22 },
      { startS: 25, endS: 50 },
    ]);
  });

  it('closes a part before a sentence that would push it over the maximum', () => {
    expect(parts(15, 30, 25)).toEqual([
      [0, 15],
      [15, 45],
      [45, 70],
    ]);
  });

  it('makes a sentence longer than the maximum a part of its own', () => {
    expect(parts(25, 55, 25)).toEqual([
      [0, 25],
      [25, 80],
      [80, 105],
    ]);
  });

  it('joins a short last part to the one before', () => {
    expect(parts(25, 25, 6)).toEqual([
      [0, 25],
      [25, 56],
    ]);
  });

  it('gives one part for a short lesson and none without sentences', () => {
    expect(parts(4, 5)).toEqual([[0, 9]]);
    expect(shortParts([], 20, 40)).toEqual([]);
  });
});
