import { Inject, Injectable } from '@nestjs/common';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { PrismaService } from '../common/db/prisma.service';
import { requireUserId } from '../common/db/user-scoped';
import { CLOCK, type Clock } from '../common/time/clock';
import { addDays, dateToDay, dayToDate, localDay, userTimeZone, weekStart } from '../common/time/local-day';
import { dailyGoalOf } from './daily-goal';
import { fireValue, missedDays } from './fire';
import { heatmap, type HeatmapDay, heatmapStart } from './streak';
import { isStudyDay, studyDayWhere } from './study-day';

export interface StreakDto {
  today: string;
  dayCount: number;
  fire: number;
  todayQualified: boolean;
  missedDays: number;
  todayActiveMinutes: number;
  minActiveMinutes: number;
  minLessons: number;
  welcomeAfterMissedDays: number;
  goalMinutes: number;
  goalChoices: number[];
  /** Monday to Sunday of the learner's current week. */
  week: Array<{ date: string; qualified: boolean }>;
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
    const rule = this.config.defaults.streak;
    const { minActiveMinutes, minLessons, heatmapDays } = rule;
    const { timezone, settings } = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { timezone: true, settings: true },
    });
    const today = localDay(this.clock.now(), userTimeZone(timezone, this.config.quota.timeZone));

    // One read, so "today counts" and today's minutes never disagree. The day count and the fire
    // need every study day, the heatmap only the last year.
    const rows = await this.prisma.dailyActivity.findMany({
      where: { userId, OR: [...studyDayWhere(rule).OR, { date: { gte: dayToDate(heatmapStart(today, heatmapDays)) } }] },
      select: {
        date: true,
        activeSeconds: true,
        lessonsCompleted: true,
        sentencesDone: true,
        cardsReviewed: true,
        qualified: true,
      },
    });
    const days = rows.map((r) => ({ ...r, date: dateToDay(r.date), qualified: isStudyDay(r, rule) }));
    const studyDays = days.filter((d) => d.qualified).map((d) => d.date);
    const studied = new Set(studyDays);
    const monday = weekStart(today);
    return {
      today,
      dayCount: studyDays.length,
      fire: fireValue(studyDays, today, {
        risePercent: rule.fireRisePercent,
        fadeDays: rule.fireFadeDays,
        fadePower: rule.fireFadePower,
      }),
      todayQualified: studied.has(today),
      missedDays: missedDays(studyDays, today),
      todayActiveMinutes: Math.floor((days.find((d) => d.date === today)?.activeSeconds ?? 0) / 60),
      minActiveMinutes,
      minLessons,
      welcomeAfterMissedDays: rule.welcomeAfterMissedDays,
      goalMinutes: dailyGoalOf(settings, rule),
      goalChoices: [...rule.goalMinutes],
      week: Array.from({ length: 7 }, (_, i) => addDays(monday, i)).map((date) => ({ date, qualified: studied.has(date) })),
      heatmap: heatmap(days, today, heatmapDays),
    };
  }
}
