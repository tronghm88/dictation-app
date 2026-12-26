import { addDays } from '../../src/common/time/local-day';
import { fireValue, missedDays } from '../../src/streak/fire';

/** Spec 010 FR-018, FR-019: the fire. */
const rule = { risePercent: 10, fadeDays: 7, fadePower: 2 };
const START = '2026-10-01';
const inARow = (n: number, from = START) => Array.from({ length: n }, (_, i) => addDays(from, i));
const last = (days: string[]) => days[days.length - 1]!;

describe('fireValue (FR-019 table)', () => {
  it('is 0 without a study day', () => {
    expect(fireValue([], START, rule)).toBe(0);
  });

  it.each([
    [1, 10],
    [7, 52],
    [14, 77],
    [30, 96],
  ])('%i study days in a row give %i', (n, fire) => {
    const days = inARow(n);
    expect(fireValue(days, last(days), rule)).toBe(fire);
  });

  it.each([
    [1, 75],
    [3, 63],
    [5, 38],
    [7, 0],
    [10, 0],
  ])('at 77, %i missed days give %i', (missed, fire) => {
    const days = inARow(14);
    // today is not a missed day until it is over
    expect(fireValue(days, addDays(last(days), missed + 1), rule)).toBe(fire);
  });

  it('does not fade while today is the first day without study', () => {
    const days = inARow(14);
    expect(fireValue(days, addDays(last(days), 1), rule)).toBe(77);
  });

  it('rises from the faded value on the next study day: 38 becomes 44', () => {
    const days = inARow(14);
    const back = addDays(last(days), 6); // 5 missed days
    expect(fireValue(days, back, rule)).toBe(38);
    expect(fireValue([...days, back], back, rule)).toBe(44);
  });

  it('accepts days in any order and counts a day after today (the learner moved west) as today', () => {
    expect(fireValue(['2026-10-02', '2026-10-01'], '2026-10-02', rule)).toBe(19);
    expect(fireValue(['2026-10-01', '2026-10-03'], '2026-10-02', rule)).toBe(19);
  });

  it('follows the configured rise, days and power', () => {
    expect(fireValue([START], START, { risePercent: 50, fadeDays: 7, fadePower: 2 })).toBe(50);
    expect(fireValue([START], addDays(START, 2), { risePercent: 50, fadeDays: 2, fadePower: 1 })).toBe(25);
  });
});

describe('missedDays', () => {
  it.each([
    ['no study day', [], '2026-10-10', 0],
    ['today studied', ['2026-10-10'], '2026-10-10', 0],
    ['yesterday studied', ['2026-10-09'], '2026-10-10', 0],
    ['three days without study before today', ['2026-10-06'], '2026-10-10', 3],
    ['a day after today', ['2026-10-12'], '2026-10-10', 0],
  ])('%s', (_name, days, today, expected) => {
    expect(missedDays(days, today)).toBe(expected);
  });
});
