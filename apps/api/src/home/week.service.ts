import { Inject, Injectable } from '@nestjs/common';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { PrismaService } from '../common/db/prisma.service';
import { requireUserId } from '../common/db/user-scoped';
import { CLOCK, type Clock } from '../common/time/clock';
import { addDays, dayToDate, localDay, localDayStart, userTimeZone, weekStart } from '../common/time/local-day';
import { finishedAttemptsSql } from '../stats/aggregates';

export interface WeekNumbers {
  sentencesDone: number;
  accuracy: number | null;
  cardsReviewed: number;
}

export interface HomeWeekDto {
  thisWeek: WeekNumbers;
  lastWeek: WeekNumbers;
}

@Injectable()
export class WeekService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** Monday up to today, and the same weekdays of the week before (FR-027). */
  async get(userId: string): Promise<HomeWeekDto> {
    const id = requireUserId(userId);
    const { timezone } = await this.prisma.user.findUniqueOrThrow({ where: { id }, select: { timezone: true } });
    const timeZone = userTimeZone(timezone, this.config.quota.timeZone);
    const today = localDay(this.clock.now(), timeZone);
    const monday = weekStart(today);
    const [thisWeek, lastWeek] = await Promise.all([
      this.numbers(id, timeZone, monday, today),
      this.numbers(id, timeZone, addDays(monday, -7), addDays(today, -7)),
    ]);
    return { thisWeek, lastWeek };
  }

  private async numbers(userId: string, timeZone: string, first: string, last: string): Promise<WeekNumbers> {
    const window = { from: localDayStart(first, timeZone), to: localDayStart(addDays(last, 1), timeZone) };
    const [days, [checked]] = await Promise.all([
      this.prisma.dailyActivity.aggregate({
        where: { userId, date: { gte: dayToDate(first), lte: dayToDate(last) } },
        _sum: { sentencesDone: true, cardsReviewed: true },
      }),
      // the figure of the Statistics page: the average accuracy at the first check
      this.prisma.$queryRaw<Array<{ accuracy: number | null }>>`
        SELECT avg(f.first_submit_accuracy)::float8 AS accuracy FROM ${finishedAttemptsSql(userId, window)} f`,
    ]);
    const accuracy = checked?.accuracy ?? null;
    return {
      sentencesDone: days._sum.sentencesDone ?? 0,
      accuracy: accuracy === null ? null : Math.round(accuracy * 10_000) / 10_000,
      cardsReviewed: days._sum.cardsReviewed ?? 0,
    };
  }
}
