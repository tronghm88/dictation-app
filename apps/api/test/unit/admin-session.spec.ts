import { sessionState, shouldTouch } from '../../src/admin/admin-session';

const limits = { idleTimeoutMin: 30, maxSessionH: 8 };
const t0 = new Date('2026-12-12T08:00:00Z').getTime();
const at = (ms: number) => new Date(t0 + ms);
const MIN = 60_000;

describe('admin session expiry (spec 003 FR-024)', () => {
  const base = { createdAt: at(0), lastSeenAt: at(0), revokedAt: null };

  it('is live inside both limits', () => {
    expect(sessionState(base, t0 + 29 * MIN, limits)).toBe('live');
  });

  it('ends after 30 minutes without activity', () => {
    expect(sessionState(base, t0 + 30 * MIN + 1, limits)).toBe('idle');
    expect(sessionState({ ...base, lastSeenAt: at(20 * MIN) }, t0 + 45 * MIN, limits)).toBe('live');
  });

  it('ends 8 hours after sign-in even when active', () => {
    const busy = { ...base, lastSeenAt: at(8 * 60 * MIN) };
    expect(sessionState(busy, t0 + 8 * 60 * MIN + 1, limits)).toBe('too_old');
  });

  it('is over when revoked', () => {
    expect(sessionState({ ...base, revokedAt: at(MIN) }, t0 + 2 * MIN, limits)).toBe('revoked');
  });

  it('touches last_seen_at at most once per minute', () => {
    expect(shouldTouch(at(0), t0 + 59_000)).toBe(false);
    expect(shouldTouch(at(0), t0 + 60_000)).toBe(true);
  });
});
