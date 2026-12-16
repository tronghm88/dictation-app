import { currentStreak, heatmap, longestStreak, type ActivityDay } from '../../src/streak/streak';

describe('current streak (FR-074)', () => {
  it.each([
    ['no data', [], '2026-12-15', 0],
    ['today counts', ['2026-12-13', '2026-12-14', '2026-12-15'], '2026-12-15', 3],
    ['today does not count yet: up to yesterday', ['2026-12-13', '2026-12-14'], '2026-12-15', 2],
    ['yesterday did not count either', ['2026-12-12', '2026-12-13'], '2026-12-15', 0],
    ['a gap ends it', ['2026-12-11', '2026-12-13', '2026-12-14'], '2026-12-14', 2],
    ['only today', ['2026-12-10', '2026-12-15'], '2026-12-15', 1],
    ['month and year borders', ['2026-12-30', '2026-12-31', '2027-01-01'], '2027-01-01', 3],
    ['29 February', ['2028-02-28', '2028-02-29', '2028-03-01'], '2028-03-01', 3],
    ['a day after today (the learner moved west) is ignored', ['2026-12-14', '2026-12-15', '2026-12-16'], '2026-12-15', 2],
  ])('%s', (_name, days, today, expected) => {
    expect(currentStreak(days, today)).toBe(expected);
  });
});

describe('longest streak (FR-074)', () => {
  it.each([
    ['no data', [], 0],
    ['one day', ['2026-12-15'], 1],
    ['in the past, longer than the current one', ['2025-01-30', '2025-01-31', '2025-02-01', '2026-12-14', '2026-12-15'], 3],
    ['over the new year', ['2026-12-31', '2027-01-01', '2027-01-03'], 2],
    ['days in any order', ['2026-12-15', '2026-12-13', '2026-12-14'], 3],
    ['single days with gaps', ['2026-12-11', '2026-12-13', '2026-12-15'], 1],
  ])('%s', (_name, days, expected) => {
    expect(longestStreak(days)).toBe(expected);
  });
});

describe('heatmap (FR-074)', () => {
  const day = (date: string, over: Partial<ActivityDay> = {}): ActivityDay => ({
    date,
    activeSeconds: 0,
    lessonsCompleted: 0,
    sentencesDone: 1,
    cardsReviewed: 0,
    qualified: false,
    ...over,
  });

  it('has the last `days` days including today, oldest first', () => {
    const got = heatmap([day('2026-12-16'), day('2026-12-15'), day('2026-12-13'), day('2026-12-12')], '2026-12-15', 3);
    expect(got.map((d) => d.date)).toEqual(['2026-12-13', '2026-12-15']);
  });

  it('shows whole minutes, never rounded up to a study day', () => {
    expect(heatmap([day('2026-12-15', { activeSeconds: 1799, cardsReviewed: 4 })], '2026-12-15', 365)).toEqual([
      { date: '2026-12-15', activeMinutes: 29, lessonsCompleted: 0, sentencesDone: 1, cardsReviewed: 4, qualified: false },
    ]);
  });

  it('is empty without data', () => {
    expect(heatmap([], '2026-12-15', 365)).toEqual([]);
  });
});
