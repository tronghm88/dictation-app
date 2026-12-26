import { Inject, Injectable } from '@nestjs/common';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { PrismaService } from '../common/db/prisma.service';
import { ProblemException } from '../common/http/problem';
import { FixedWindowLimiter } from '../common/rate-limit/fixed-window-limiter';
import { CLOCK, type Clock } from '../common/time/clock';
import { localDay } from '../common/time/local-day';

export type HomeEvent = 'visit' | 'exercise';

const MAX_PER_HOUR = 120;
const HOUR_MS = 3_600_000;

/**
 * Daily totals of home page visits (spec 010 FR-031). The account is used only for the in-memory
 * rate limit, which keeps a number out of reason; it is neither stored nor logged.
 */
@Injectable()
export class TotalsService {
  private readonly limiter = new FixedWindowLimiter(MAX_PER_HOUR, HOUR_MS);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async add(userId: string, event: HomeEvent): Promise<void> {
    const now = this.clock.now();
    const wait = this.limiter.retryAfterS(userId, now.getTime());
    if (wait > 0) {
      throw new ProblemException(429, {
        code: 'too_many_events',
        detail: 'Too many events. Try again later.',
        retryAfterS: wait,
        headers: { 'Retry-After': String(wait) },
      });
    }
    this.limiter.hit(userId, now.getTime());
    const day = localDay(now, this.config.quota.timeZone);
    const visits = event === 'visit' ? 1 : 0;
    const led = event === 'exercise' ? 1 : 0;
    await this.prisma.$executeRaw`
      INSERT INTO home_daily_totals AS t (date, visits, led_to_exercise)
      VALUES (${day}::date, ${visits}::int, ${led}::int)
      ON CONFLICT (date) DO UPDATE SET
        visits = t.visits + excluded.visits,
        led_to_exercise = t.led_to_exercise + excluded.led_to_exercise`;
  }
}
