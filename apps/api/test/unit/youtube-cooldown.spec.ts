import { nextCooldown } from '../../src/ingest/youtube-cooldown';

/** Spec 006 research R6: per-device cool-down, doubled for each start in the last 7 days, capped. */
describe('nextCooldown', () => {
  const now = new Date('2026-12-23T10:00:00.000Z');
  const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);
  const hoursLater = (h: number) => new Date(now.getTime() + h * 3_600_000).toISOString();

  it('first start: YOUTUBE_COOLDOWN_HOURS', () => {
    const c = nextCooldown(now, [], 24, 7);
    expect(c.until.toISOString()).toBe(hoursLater(24));
    expect(c.starts).toEqual([now]);
  });

  it('doubles for each start in the last 7 days', () => {
    expect(nextCooldown(now, [hoursAgo(30)], 24, 7).until.toISOString()).toBe(hoursLater(48));
    expect(nextCooldown(now, [hoursAgo(100), hoursAgo(30)], 24, 7).until.toISOString()).toBe(hoursLater(96));
  });

  it('is capped at YOUTUBE_COOLDOWN_MAX_DAYS', () => {
    const starts = [hoursAgo(150), hoursAgo(120), hoursAgo(90), hoursAgo(60)];
    expect(nextCooldown(now, starts, 24, 7).until.toISOString()).toBe(hoursLater(7 * 24));
    expect(nextCooldown(now, [hoursAgo(30)], 24, 1).until.toISOString()).toBe(hoursLater(24));
  });

  it('drops starts older than 7 days', () => {
    const c = nextCooldown(now, [hoursAgo(7 * 24 + 1), hoursAgo(30)], 24, 7);
    expect(c.until.toISOString()).toBe(hoursLater(48));
    expect(c.starts).toEqual([hoursAgo(30), now]);
  });
});
