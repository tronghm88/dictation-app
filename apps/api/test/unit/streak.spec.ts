import { heatmap, type ActivityDay } from '../../src/streak/streak';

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
