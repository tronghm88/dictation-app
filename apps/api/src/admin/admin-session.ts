/** Pure rules for admin sessions (spec 003 FR-024, research R4). */

export const ADMIN_COOKIE = 'admin_session';

/** Browser-session cookie (no Expires); the server enforces idle and maximum age. */
export function adminCookieOptions(secure: boolean) {
  return { httpOnly: true, secure, sameSite: 'strict', path: '/api/admin' } as const;
}

export interface SessionTimes {
  createdAt: Date;
  lastSeenAt: Date;
  revokedAt: Date | null;
}

export interface SessionLimits {
  idleTimeoutMin: number;
  maxSessionH: number;
}

export type SessionState = 'live' | 'idle' | 'too_old' | 'revoked';

export function sessionState(s: SessionTimes, now: number, limits: SessionLimits): SessionState {
  if (s.revokedAt) return 'revoked';
  if (now - s.createdAt.getTime() > limits.maxSessionH * 3_600_000) return 'too_old';
  if (now - s.lastSeenAt.getTime() > limits.idleTimeoutMin * 60_000) return 'idle';
  return 'live';
}

/** `last_seen_at` is written at most once per minute, to keep admin requests cheap. */
export function shouldTouch(lastSeenAt: Date, now: number): boolean {
  return now - lastSeenAt.getTime() >= 60_000;
}
