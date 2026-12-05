import { Inject, Injectable } from '@nestjs/common';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';

const MAX_KEYS = 10_000;

/**
 * In-memory fixed-window limiter for failed logins per (email, IP). Default: 5 failures per
 * 15 minutes (LOGIN_RATE_LIMIT_MAX, LOGIN_RATE_LIMIT_WINDOW_S). One api instance only (R13);
 * the state is lost on restart, which is acceptable for a single-owner app.
 */
@Injectable()
export class LoginRateLimiter {
  private readonly failures = new Map<string, { count: number; resetAt: number }>();
  private readonly max: number;
  private readonly windowMs: number;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.max = config.auth.loginRateLimit.max;
    this.windowMs = config.auth.loginRateLimit.windowS * 1000;
  }

  static key(email: string, ip: string | undefined): string {
    return `${email.trim().toLowerCase()}|${ip ?? 'unknown'}`;
  }

  /** Returns the seconds to wait when blocked, or 0 when the attempt may go ahead. */
  retryAfterS(key: string, now = Date.now()): number {
    const entry = this.failures.get(key);
    if (!entry) return 0;
    if (entry.resetAt <= now) {
      this.failures.delete(key);
      return 0;
    }
    return entry.count >= this.max ? Math.ceil((entry.resetAt - now) / 1000) : 0;
  }

  recordFailure(key: string, now = Date.now()): void {
    const entry = this.failures.get(key);
    if (entry && entry.resetAt > now) {
      entry.count += 1;
      return;
    }
    if (this.failures.size >= MAX_KEYS) this.prune(now);
    this.failures.set(key, { count: 1, resetAt: now + this.windowMs });
  }

  clear(key: string): void {
    this.failures.delete(key);
  }

  reset(): void {
    this.failures.clear();
  }

  private prune(now: number): void {
    for (const [k, v] of this.failures) if (v.resetAt <= now) this.failures.delete(k);
    // still full: drop the oldest entries (Map keeps insertion order)
    for (const k of this.failures.keys()) {
      if (this.failures.size < MAX_KEYS) break;
      this.failures.delete(k);
    }
  }
}
