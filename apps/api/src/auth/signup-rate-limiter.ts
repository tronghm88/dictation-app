import { Inject, Injectable } from '@nestjs/common';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { FixedWindowLimiter } from '../common/rate-limit/fixed-window-limiter';

/**
 * Sign-up attempts per client address (spec 003 FR-011). Every attempt counts, successful or
 * not. Default: 5 per 15 minutes (SIGNUP_RATE_LIMIT_MAX, SIGNUP_RATE_LIMIT_WINDOW_S).
 */
@Injectable()
export class SignupRateLimiter {
  private readonly attempts: FixedWindowLimiter;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    const { max, windowS } = config.signup.rateLimit;
    this.attempts = new FixedWindowLimiter(max, windowS * 1000);
  }

  static key(ip: string | undefined): string {
    return ip ?? 'unknown';
  }

  retryAfterS(key: string, now = Date.now()): number {
    return this.attempts.retryAfterS(key, now);
  }

  hit(key: string, now = Date.now()): void {
    this.attempts.hit(key, now);
  }

  reset(): void {
    this.attempts.reset();
  }
}
