import { Inject, Injectable } from '@nestjs/common';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { PrismaService } from '../common/db/prisma.service';
import { requireUserId } from '../common/db/user-scoped';
import { CLOCK, type Clock } from '../common/time/clock';
import { dateToDay, dayToDate, localDay, userTimeZone } from '../common/time/local-day';
import { currentStreak, heatmap, type HeatmapDay, heatmapStart, longestStreak } from './streak';

export interface StreakDto {
  today: string;
  current: number;
  longest: number;
  todayQualified: boolean;
  minActiveMinutes: number;
  minLessons: number;
  heatmap: HeatmapDay[];
}

@Injectable()
export class StreakService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async get(userId: string): Promise<StreakDto> {
    requireUserId(userId);
    const { minActiveMinutes, minLessons, heatmapDays } = this.config.defaults.streak;
    const { timezone } = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { timezone: true } });
    const today = localDay(this.clock.now(), userTimeZone(timezone, this.config.quota.timeZone));

    // One read, so "today counts" and today's minutes never disagree. The longest streak needs
    // every study day, the heatmap only the last year.
    const rows = await this.prisma.dailyActivity.findMany({
      where: { userId, OR: [{ qualified: true }, { date: { gte: dayToDate(heatmapStart(today, heatmapDays)) } }] },
      select: {
        date: true,
        activeSeconds: true,
        lessonsCompleted: true,
        sentencesDone: true,
        cardsReviewed: true,
        qualified: true,
      },
    });
    const studyDays = rows.filter((r) => r.qualified).map((r) => dateToDay(r.date));
    return {
      today,
      current: currentStreak(studyDays, today),
      longest: longestStreak(studyDays),
      todayQualified: studyDays.includes(today),
      minActiveMinutes,
      minLessons,
      heatmap: heatmap(
        rows.map((r) => ({ ...r, date: dateToDay(r.date) })),
        today,
        heatmapDays,
      ),
    };
  }
}
