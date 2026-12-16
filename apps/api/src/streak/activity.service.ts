import { Inject, Injectable } from '@nestjs/common';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { PrismaService } from '../common/db/prisma.service';
import { requireUserId } from '../common/db/user-scoped';
import { CLOCK, type Clock } from '../common/time/clock';
import { userTimeZone } from '../common/time/local-day';
import { ActivityBudget } from './activity-budget';
import { addDailyActivity } from './daily-activity';

@Injectable()
export class ActivityService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly budget: ActivityBudget,
  ) {}

  /** Adds active time to the learner's local day at receipt (FR-073). */
  async add(userId: string, activeSeconds: number): Promise<void> {
    const { timezone } = await this.prisma.user.findUniqueOrThrow({
      where: { id: requireUserId(userId) },
      select: { timezone: true },
    });
    const now = this.clock.now();
    const seconds = this.budget.take(userId, activeSeconds, now.getTime());
    if (seconds === 0) return;
    try {
      await addDailyActivity(
        this.prisma,
        userId,
        { activeSeconds: seconds },
        { now, timeZone: userTimeZone(timezone, this.config.quota.timeZone), streak: this.config.defaults.streak },
      );
    } catch (err) {
      this.budget.giveBack(userId, seconds);
      throw err;
    }
  }
}
