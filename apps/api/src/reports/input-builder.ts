import type { PrismaClient } from '@prisma/client';
import type { ServerDefaults } from '../common/config/config';
import { requireUserId } from '../common/db/user-scoped';
import { addDays, dayToDate, localDayStart, monthStart } from '../common/time/local-day';
import { studyDayWhere } from '../streak/study-day';
import { type PracticeAggregates, practiceAggregates, type PracticeWindow } from '../stats/aggregates';
import type { ReportInput } from './report-types';

export type ReportSource = Pick<PrismaClient, '$queryRaw' | 'lessonCompletion' | 'dailyActivity'>;

export interface ReportLearner {
  userId: string;
  /** Valid IANA name, see `userTimeZone`. */
  timeZone: string;
}

export type ReportPeriod =
  /** `start` = its Monday, or the first day of the month. */
  | { scope: 'week' | 'month'; start: string }
  /** `day` = local day of the completion. */
  | { scope: 'lesson'; videoId: string; completedAt: Date; day: string };

/**
 * A lesson may take several days, so its report covers all practice of the lesson up to the first
 * completion. The end of a window is not included, hence the extra millisecond.
 */
const lessonWindow = (videoId: string, completedAt: Date): PracticeWindow => ({
  from: new Date(0),
  to: new Date(completedAt.getTime() + 1),
  videoId,
});

/**
 * Everything a report is computed from (FR-065, research R12): only numbers of
 * `practiceAggregates`, repeated word pairs and sentence ids. It never reads a title, a sentence
 * or account data. Returns null when the period has no practice.
 */
export async function buildReportInput(
  db: ReportSource,
  learner: ReportLearner,
  period: ReportPeriod,
  defaults: Pick<ServerDefaults, 'reports' | 'streak'>,
): Promise<ReportInput | null> {
  const userId = requireUserId(learner.userId);
  const days = periodDays(period);
  const dayWindow = (first: string, last: string): PracticeWindow => ({
    from: localDayStart(first, learner.timeZone),
    to: localDayStart(addDays(last, 1), learner.timeZone),
  });

  const window = period.scope === 'lesson' ? lessonWindow(period.videoId, period.completedAt) : dayWindow(days.first, days.last);
  const { errorPairs, hardestSegmentIds, ...current } = await practiceAggregates(db, userId, window, defaults);
  if (current.sentences === 0) return null;

  let before: PracticeWindow | null;
  let qualifiedDays: number | null = null;
  if (period.scope === 'lesson') {
    const last = await db.lessonCompletion.findFirst({
      where: { userId, completedAt: { lt: period.completedAt } },
      orderBy: { completedAt: 'desc' },
      select: { videoId: true, completedAt: true },
    });
    before = last && lessonWindow(last.videoId, last.completedAt);
  } else {
    before = dayWindow(previousStart(period.scope, days.first), addDays(days.first, -1));
    qualifiedDays = await db.dailyActivity.count({
      where: { userId, date: { gte: dayToDate(days.first), lte: dayToDate(days.last) }, ...studyDayWhere(defaults.streak) },
    });
  }

  return {
    version: 1,
    scope: period.scope,
    periodStart: days.first,
    periodEnd: days.last,
    current,
    previous: before && toPrevious(await practiceAggregates(db, userId, before, defaults)),
    qualifiedDays,
    errorPairs: errorPairs.map((pair, i) => ({ ref: i + 1, ...pair })),
    hardestSegmentIds,
  };
}

/** Start of the week or month before the one that starts at `start`. */
export const previousStart = (scope: 'week' | 'month', start: string): string =>
  scope === 'week' ? addDays(start, -7) : monthStart(start, -1);

/** First and last local day of a period. */
function periodDays(period: ReportPeriod): { first: string; last: string } {
  if (period.scope === 'lesson') return { first: period.day, last: period.day };
  const next = period.scope === 'week' ? addDays(period.start, 7) : monthStart(period.start, 1);
  return { first: period.start, last: addDays(next, -1) };
}

function toPrevious(a: PracticeAggregates): ReportInput['previous'] {
  if (a.sentences === 0) return null;
  const { sentences, avgScore, avgFirstSubmitAccuracy, errorTotal } = a;
  return { sentences, avgScore, avgFirstSubmitAccuracy, errorTotal };
}
