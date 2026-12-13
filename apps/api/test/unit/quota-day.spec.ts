import { nextQuotaReset, quotaDay, quotaDayDate, quotaDaySql } from '../../src/common/time/quota-day';

const VN = 'Asia/Ho_Chi_Minh'; // UTC+7, no DST

describe('quotaDay / nextQuotaReset (spec 004 T006, research R6)', () => {
  const originalTz = process.env.TZ;
  afterEach(() => {
    process.env.TZ = originalTz;
  });

  it('16:59:59Z and 17:00:00Z are different quota days in Asia/Ho_Chi_Minh', () => {
    expect(quotaDay(new Date('2026-12-13T16:59:59Z'), VN)).toBe('2026-12-13');
    expect(quotaDay(new Date('2026-12-13T17:00:00Z'), VN)).toBe('2026-12-14');
  });

  it('the next reset is the next 00:00 +07:00', () => {
    expect(nextQuotaReset(new Date('2026-12-13T16:59:59Z'), VN).toISOString()).toBe('2026-12-13T17:00:00.000Z');
    expect(nextQuotaReset(new Date('2026-12-13T17:00:00Z'), VN).toISOString()).toBe('2026-12-14T17:00:00.000Z');
    expect(nextQuotaReset(new Date('2026-12-13T03:00:00Z'), VN).toISOString()).toBe('2026-12-13T17:00:00.000Z');
  });

  it('handles month and year ends', () => {
    expect(quotaDay(new Date('2026-12-31T17:00:00Z'), VN)).toBe('2027-01-01');
    expect(nextQuotaReset(new Date('2026-12-31T10:00:00Z'), VN).toISOString()).toBe('2026-12-31T17:00:00.000Z');
  });

  it('does not depend on process.env.TZ', () => {
    const at = new Date('2026-12-13T16:59:59Z');
    const results = ['UTC', 'America/Los_Angeles', 'Asia/Tokyo'].map((tz) => {
      process.env.TZ = tz;
      return [quotaDay(at, VN), nextQuotaReset(at, VN).toISOString(), quotaDayDate(at, VN).toISOString()];
    });
    for (const r of results) expect(r).toEqual(['2026-12-13', '2026-12-13T17:00:00.000Z', '2026-12-13T00:00:00.000Z']);
  });

  it('follows DST changes in zones that have them', () => {
    // Europe/Berlin: clocks go forward on 2027-03-28 (UTC+1 → UTC+2)
    expect(nextQuotaReset(new Date('2027-03-27T12:00:00Z'), 'Europe/Berlin').toISOString()).toBe('2027-03-27T23:00:00.000Z');
    expect(nextQuotaReset(new Date('2027-03-28T12:00:00Z'), 'Europe/Berlin').toISOString()).toBe('2027-03-28T22:00:00.000Z');
  });

  it('builds the SQL day expression with the zone as a parameter', () => {
    const sql = quotaDaySql(VN);
    expect(sql.sql).toBe('(now() AT TIME ZONE ?)::date');
    expect(sql.values).toEqual([VN]);
  });
});
