import { describe, expect, it } from 'vitest';
import { mapPosition } from '../src';
import { sn, wd } from './helpers';

const old = [
  sn([wd('a', 1.0, 1.5)], { start: 1.0, end: 2.0 }),
  sn([wd('b', 2.5, 3.0)], { start: 2.5, end: 3.5 }),
  sn([wd('c', 4.0, 4.5)], { start: 4.0, end: 5.0 }),
  sn([wd('d', 9.0, 9.5)], { start: 9.0, end: 10.0 }),
];

describe('mapPosition (FR-030)', () => {
  it('moves to the new sentence that contains the old sentence start', () => {
    const now = [
      sn([wd('ab', 1.0, 3.0)], { start: 1.0, end: 3.5 }),
      sn([wd('c', 4.0, 4.5)], { start: 4.0, end: 5.0 }),
    ];
    expect(mapPosition(old, now, 1)).toBe(0); // 2.5 inside the merged sentence
    expect(mapPosition(old, now, 2)).toBe(1);
  });

  it('a start on a touching edge belongs to the sentence that starts there', () => {
    const now = [
      sn([wd('x', 1.0, 2.0)], { start: 1.0, end: 2.5 }),
      sn([wd('y', 2.5, 3.0)], { start: 2.5, end: 3.5 }),
    ];
    expect(mapPosition(old, now, 1)).toBe(1);
  });

  it('an old start in a deleted gap goes to the next sentence', () => {
    const now = [old[0]!, old[3]!]; // b and c deleted
    expect(mapPosition(old, now, 2)).toBe(1);
  });

  it('after the end of the new timeline goes to the last sentence', () => {
    const now = [old[0]!, old[1]!];
    expect(mapPosition(old, now, 3)).toBe(1);
  });

  it('before the first new sentence goes to the first one', () => {
    expect(mapPosition(old, [old[2]!, old[3]!], 0)).toBe(0);
  });

  it('an empty old or new list gives 0', () => {
    expect(mapPosition([], old, 0)).toBe(0);
    expect(mapPosition(old, [], 2)).toBe(0);
  });

  it('an old index outside the old list is clamped to it', () => {
    expect(mapPosition(old, old, 99)).toBe(3);
    expect(mapPosition(old, old, -1)).toBe(0);
  });
});
