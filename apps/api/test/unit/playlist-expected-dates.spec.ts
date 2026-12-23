import { addDays, expectedDays, queueInfo } from '../../src/playlist-imports/expected-dates';

/**
 * Spec 006 T052 (research R7): expected start and end dates of an import from the waiting items
 * of the imports ahead in the queue, its own waiting items, `PLAYLIST_DAILY_BUDGET` and the part
 * of today's budget already used. Day 0 = today.
 */
describe('expectedDays', () => {
  it('starts today while today has budget left', () => {
    // budget 10, 3 used today → 7 slots today, then 10 per day
    expect(expectedDays(0, 5, 10, 3)).toEqual({ startDay: 0, endDay: 0 });
    expect(expectedDays(0, 7, 10, 3)).toEqual({ startDay: 0, endDay: 0 });
    expect(expectedDays(0, 8, 10, 3)).toEqual({ startDay: 0, endDay: 1 });
    expect(expectedDays(0, 17, 10, 3)).toEqual({ startDay: 0, endDay: 1 });
    expect(expectedDays(0, 18, 10, 3)).toEqual({ startDay: 0, endDay: 2 });
  });

  it('starts tomorrow when today\'s budget is used up', () => {
    expect(expectedDays(0, 1, 10, 10)).toEqual({ startDay: 1, endDay: 1 });
    expect(expectedDays(0, 10, 10, 10)).toEqual({ startDay: 1, endDay: 1 });
    expect(expectedDays(0, 11, 10, 12)).toEqual({ startDay: 1, endDay: 2 });
  });

  it('counts the items of the imports ahead first', () => {
    // 7 slots today: 7 ahead fill today, own items start tomorrow
    expect(expectedDays(7, 3, 10, 3)).toEqual({ startDay: 1, endDay: 1 });
    expect(expectedDays(6, 3, 10, 3)).toEqual({ startDay: 0, endDay: 1 });
    expect(expectedDays(25, 20, 10, 0)).toEqual({ startDay: 2, endDay: 4 });
  });

  it('has no dates without own waiting items or without a budget', () => {
    expect(expectedDays(5, 0, 10, 0)).toBeNull();
    expect(expectedDays(0, 5, 0, 0)).toBeNull();
  });
});

describe('addDays', () => {
  it('adds calendar days to a YYYY-MM-DD day', () => {
    expect(addDays('2026-12-23', 0)).toBe('2026-12-23');
    expect(addDays('2026-12-23', 9)).toBe('2027-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
  });
});

describe('queueInfo', () => {
  const today = '2026-12-23';

  it('gives queue positions (1 = next after the running one) and dates in queue order', () => {
    const info = queueInfo(
      [
        { id: 'b', state: 'queued', waiting: 10 },
        { id: 'a', state: 'running', waiting: 4 },
        { id: 'c', state: 'queued', waiting: 3 },
      ],
      10,
      2,
      today,
    );
    // running first: a takes 4 of today's 8 slots; b 4 today + 6 tomorrow; c tomorrow
    expect(info.get('a')).toEqual({ queuePosition: null, expectedStart: today, expectedEnd: today });
    expect(info.get('b')).toEqual({ queuePosition: 1, expectedStart: today, expectedEnd: '2026-12-24' });
    expect(info.get('c')).toEqual({ queuePosition: 2, expectedStart: '2026-12-24', expectedEnd: '2026-12-24' });
  });

  it('a paused import has no dates and blocks the dates of every import after it', () => {
    const info = queueInfo(
      [
        { id: 'a', state: 'running', waiting: 2 },
        { id: 'p', state: 'paused', waiting: 5 },
        { id: 'c', state: 'queued', waiting: 3 },
      ],
      10,
      0,
      today,
    );
    expect(info.get('a')).toEqual({ queuePosition: null, expectedStart: today, expectedEnd: today });
    expect(info.get('p')).toEqual({ queuePosition: null, expectedStart: null, expectedEnd: null });
    expect(info.get('c')).toEqual({ queuePosition: 2, expectedStart: null, expectedEnd: null });
  });

  it('without a running import the oldest queued one is position 1', () => {
    const info = queueInfo([{ id: 'q', state: 'queued', waiting: 1 }], 10, 10, today);
    expect(info.get('q')).toEqual({ queuePosition: 1, expectedStart: '2026-12-24', expectedEnd: '2026-12-24' });
  });
});
