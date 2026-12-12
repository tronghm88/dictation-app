import { Inject, Injectable } from '@nestjs/common';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { FixedWindowLimiter } from '../common/rate-limit/fixed-window-limiter';

/**
 * In-memory fixed-window limiter for failed logins per (email, IP). Default: 5 failures per
 * 15 minutes (LOGIN_RATE_LIMIT_MAX, LOGIN_RATE_LIMIT_WINDOW_S). One api instance only (R13);
 * the state is lost on restart, which is acceptable for a single-owner app.
 */
@Injectable()
export class LoginRateLimiter {
  private readonly failures: FixedWindowLimiter;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    const { max, windowS } = config.auth.loginRateLimit;
    this.failures = new FixedWindowLimiter(max, windowS * 1000);
  }

  static key(email: string, ip: string | undefined): string {
    return `${email.trim().toLowerCase()}|${ip ?? 'unknown'}`;
  }

  /** Returns the seconds to wait when blocked, or 0 when the attempt may go ahead. */
  retryAfterS(key: string, now = Date.now()): number {
    return this.failures.retryAfterS(key, now);
  }

  recordFailure(key: string, now = Date.now()): void {
    this.failures.hit(key, now);
  }

  clear(key: string): void {
    this.failures.clear(key);
  }

  reset(): void {
    this.failures.reset();
  }
}
