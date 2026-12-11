import { SERVER_DEFAULTS } from '../../src/common/config/config';
import { leitnerIntervals, newCard, scheduleReview } from '../../src/notebook/leitner';

// T091 (US4): Leitner scheduling (F-26, FR-054, data-model.md §3, Principle IV).
describe('Leitner scheduling', () => {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const intervals = [1, 2, 4, 8, 16] as const;
  const at = new Date('2026-12-10T08:00:00.000Z');
  const plusDays = (d: number) => new Date(at.getTime() + d * DAY_MS);

  it('default intervals are 1, 2, 4, 8, 16 days', () => {
    expect(SERVER_DEFAULTS.leitner.intervalsDays).toEqual([1, 2, 4, 8, 16]);
  });

  it('a new card starts in box 1 and is due at once', () => {
    expect(newCard(at)).toEqual({ box: 1, dueAt: at });
  });

  it.each([
    [1, 2, 2],
    [2, 3, 4],
    [3, 4, 8],
    [4, 5, 16],
  ])('Remember moves box %i to box %i, due after %i days', (box, nextBox, days) => {
    expect(scheduleReview(box, true, at, intervals)).toEqual({ box: nextBox, dueAt: plusDays(days) });
  });

  it('Remember keeps box 5 at 5, due after 16 days', () => {
    expect(scheduleReview(5, true, at, intervals)).toEqual({ box: 5, dueAt: plusDays(16) });
  });

  it.each([1, 2, 3, 4, 5])('Forget sends box %i back to box 1, due after 1 day', (box) => {
    expect(scheduleReview(box, false, at, intervals)).toEqual({ box: 1, dueAt: plusDays(1) });
  });

  it('due = reviewed_at + interval[box] with custom intervals', () => {
    const custom = [1, 3, 7, 14, 30];
    expect(scheduleReview(1, true, at, custom)).toEqual({ box: 2, dueAt: plusDays(3) });
    expect(scheduleReview(4, true, at, custom)).toEqual({ box: 5, dueAt: plusDays(30) });
    expect(scheduleReview(3, false, at, custom)).toEqual({ box: 1, dueAt: plusDays(1) });
  });

  it('refuses a box outside 1–5', () => {
    expect(() => scheduleReview(0, true, at, intervals)).toThrow(RangeError);
    expect(() => scheduleReview(6, false, at, intervals)).toThrow(RangeError);
  });

  describe('leitnerIntervals (users.settings override, Principle VII)', () => {
    it('uses the defaults when there is no valid override', () => {
      expect(leitnerIntervals({}, SERVER_DEFAULTS)).toEqual([1, 2, 4, 8, 16]);
      expect(leitnerIntervals(null, SERVER_DEFAULTS)).toEqual([1, 2, 4, 8, 16]);
      expect(leitnerIntervals({ leitner: { intervalsDays: [1, 2, 3] } }, SERVER_DEFAULTS)).toEqual([1, 2, 4, 8, 16]);
      expect(leitnerIntervals({ leitner: { intervalsDays: [1, 2, 0, 8, 16] } }, SERVER_DEFAULTS)).toEqual([1, 2, 4, 8, 16]);
      expect(leitnerIntervals({ leitner: { intervalsDays: [1, 2, 'x', 8, 16] } }, SERVER_DEFAULTS)).toEqual([1, 2, 4, 8, 16]);
    });

    it('uses five positive whole numbers of days from the settings', () => {
      expect(leitnerIntervals({ leitner: { intervalsDays: [1, 3, 7, 14, 30] } }, SERVER_DEFAULTS)).toEqual([1, 3, 7, 14, 30]);
    });
  });
});
