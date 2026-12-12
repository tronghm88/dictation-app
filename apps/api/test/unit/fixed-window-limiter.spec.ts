import { FixedWindowLimiter } from '../../src/common/rate-limit/fixed-window-limiter';

describe('FixedWindowLimiter', () => {
  const t0 = 1_000_000;

  it('blocks after max hits in the window and tells how long to wait', () => {
    const l = new FixedWindowLimiter(3, 60_000);
    expect(l.retryAfterS('k', t0)).toBe(0);
    l.hit('k', t0);
    l.hit('k', t0 + 1000);
    expect(l.retryAfterS('k', t0 + 2000)).toBe(0);
    l.hit('k', t0 + 2000);
    expect(l.retryAfterS('k', t0 + 2000)).toBe(58);
  });

  it('starts a new window when the old one is over', () => {
    const l = new FixedWindowLimiter(1, 60_000);
    l.hit('k', t0);
    expect(l.retryAfterS('k', t0 + 59_999)).toBe(1);
    expect(l.retryAfterS('k', t0 + 60_000)).toBe(0);
    l.hit('k', t0 + 60_000);
    expect(l.retryAfterS('k', t0 + 60_001)).toBe(60);
  });

  it('keeps keys apart, and clear/reset forget them', () => {
    const l = new FixedWindowLimiter(1, 60_000);
    l.hit('a', t0);
    expect(l.retryAfterS('b', t0)).toBe(0);
    l.clear('a');
    expect(l.retryAfterS('a', t0)).toBe(0);
    l.hit('b', t0);
    l.reset();
    expect(l.retryAfterS('b', t0)).toBe(0);
  });

  it('never holds more than maxKeys entries', () => {
    const l = new FixedWindowLimiter(1, 60_000, 3);
    for (const k of ['a', 'b', 'c', 'd']) l.hit(k, t0);
    expect(l.size).toBeLessThanOrEqual(3);
    // the oldest key was dropped, the newest is kept
    expect(l.retryAfterS('a', t0)).toBe(0);
    expect(l.retryAfterS('d', t0)).toBeGreaterThan(0);
  });
});
