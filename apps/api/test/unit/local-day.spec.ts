import { addDays, localDay, localDayStart, monthStart, userTimeZone, weekStart } from '../../src/common/time/local-day';

describe('local days (FR-073)', () => {
  it('finds the local day and its start in the time zone, also across a DST change', () => {
    expect(localDay(new Date('2026-12-15T16:50:00Z'), 'Asia/Ho_Chi_Minh')).toBe('2026-12-15');
    expect(localDay(new Date('2026-12-15T17:00:00Z'), 'Asia/Ho_Chi_Minh')).toBe('2026-12-16');
    expect(localDayStart('2026-12-16', 'Asia/Ho_Chi_Minh').toISOString()).toBe('2026-12-15T17:00:00.000Z');
    expect(localDayStart('2026-03-29', 'Europe/Paris').toISOString()).toBe('2026-03-28T23:00:00.000Z');
    expect(localDayStart('2026-03-30', 'Europe/Paris').toISOString()).toBe('2026-03-29T22:00:00.000Z');
  });

  it('moves by days, weeks (Monday) and months', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(weekStart('2026-12-14')).toBe('2026-12-14');
    expect(weekStart('2026-12-20')).toBe('2026-12-14');
    expect(monthStart('2026-01-31')).toBe('2026-01-01');
    expect(monthStart('2026-01-31', -1)).toBe('2025-12-01');
  });

  it('falls back for an unknown time zone name', () => {
    expect(userTimeZone('Asia/Tokyo', 'Asia/Ho_Chi_Minh')).toBe('Asia/Tokyo');
    expect(userTimeZone('Nowhere/City', 'Asia/Ho_Chi_Minh')).toBe('Asia/Ho_Chi_Minh');
  });
});
