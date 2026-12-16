import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { PrismaService } from '../common/db/prisma.service';
import { CLOCK, type Clock } from '../common/time/clock';
import { localDay, monthStart, userTimeZone, weekStart } from '../common/time/local-day';
import { previousStart } from './input-builder';
import { ReportsService } from './reports.service';

export const REPORTS_INTERVAL = 'reports';

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const EVERY_MIN = 5;
/** Week and month reports are made from 00:30 local time on (research R12). */
const START_AFTER_MIN = 30;
/** Lesson reports older than this are not made later, so old (backfilled) completions stay without one. */
const LESSON_CATCH_UP_MS = DAY_MS;
/** On the last day of a month the month before began up to 62 days ago; plus one for time zones. */
const LOOK_BACK_MS = 63 * DAY_MS;

export interface DueReports {
  lesson: number;
  week: number;
  month: number;
}

/**
 * Makes the reports that are due (spec 001 US6, research R12): the last complete week and month
 * of each learner in their own time zone, and lesson reports whose immediate call failed. Each
 * run looks at what is missing, not at the time, so it catches up after the api was down; the
 * unique index of `reports` makes every run safe to repeat.
 *
 * This is a system task over all active learners; each report is made scoped by its user id.
 */
@Injectable()
export class ReportScheduler implements OnModuleInit {
  private readonly logger = new Logger(ReportScheduler.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly reports: ReportsService,
    private readonly scheduler: SchedulerRegistry,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  onModuleInit(): void {
    const timer = setInterval(() => void this.tick(), EVERY_MIN * MINUTE_MS);
    timer.unref();
    this.scheduler.addInterval(REPORTS_INTERVAL, timer);
  }

  /** One timer run. Never throws; skipped while the run before is not finished. */
  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.createDueReports();
    } catch (err) {
      this.logFailure('Report run', err);
    } finally {
      this.running = false;
    }
  }

  async createDueReports(): Promise<DueReports> {
    const now = this.clock.now();
    const created: DueReports = { lesson: 0, week: 0, month: 0 };
    /** One failing report does not stop the others; the next run tries it again. */
    const attempt = async (scope: keyof DueReports, create: () => Promise<boolean>): Promise<void> => {
      try {
        if (await create()) created[scope] += 1;
      } catch (err) {
        this.logFailure(`A ${scope} report`, err);
      }
    };

    for (const { userId, videoId } of await this.lessonsWithoutReport(now)) {
      await attempt('lesson', () => this.reports.lessonCompleted(userId, videoId));
    }
    for (const user of await this.recentLearners(now)) {
      const timeZone = userTimeZone(user.timezone, this.config.quota.timeZone);
      const day = localDay(new Date(now.getTime() - START_AFTER_MIN * MINUTE_MS), timeZone);
      await attempt('week', () => this.reports.createPeriodReport(user, 'week', previousStart('week', weekStart(day))));
      await attempt('month', () => this.reports.createPeriodReport(user, 'month', previousStart('month', monthStart(day))));
    }
    if (created.lesson + created.week + created.month > 0) {
      this.logger.log(`Reports made: ${created.lesson} lesson, ${created.week} week, ${created.month} month`);
    }
    return created;
  }

  private lessonsWithoutReport(now: Date): Promise<Array<{ userId: string; videoId: string }>> {
    return this.prisma.$queryRaw<Array<{ userId: string; videoId: string }>>`
      SELECT c.user_id::text AS "userId", c.video_id::text AS "videoId"
      FROM lesson_completions c
      JOIN users u ON u.id = c.user_id AND u.kind = 'learner' AND u.status = 'active'
      WHERE c.completed_at > ${new Date(now.getTime() - LESSON_CATCH_UP_MS)} AND c.completed_at <= ${now}
        AND NOT EXISTS (
          SELECT 1 FROM reports r WHERE r.user_id = c.user_id AND r.scope = 'lesson' AND r.ref_id = c.video_id)
      ORDER BY c.completed_at`;
  }

  /** Active learners with any finished sentence that could belong to a due week or month. */
  private recentLearners(now: Date): Promise<Array<{ id: string; timezone: string }>> {
    return this.prisma.user.findMany({
      where: {
        kind: 'learner',
        status: 'active',
        practiceSessions: {
          some: { attempts: { some: { status: { not: 'in_progress' }, endedAt: { gte: new Date(now.getTime() - LOOK_BACK_MS) } } } },
        },
      },
      select: { id: true, timezone: true },
    });
  }

  /** The error name only: a database message may contain practice data. */
  private logFailure(what: string, err: unknown): void {
    this.logger.error(`${what} failed: ${err instanceof Error ? err.name : 'unknown error'}`);
  }
}
