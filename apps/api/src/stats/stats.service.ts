import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { activeSegmentSql } from '../common/db/active-segments';
import { loadViewer, readableVideoSql } from '../common/db/lesson-access';
import { PrismaService } from '../common/db/prisma.service';
import { requireUserId } from '../common/db/user-scoped';
import { CLOCK, type Clock } from '../common/time/clock';
import { addDays, localDay, localDayStart, userTimeZone, weekStart } from '../common/time/local-day';
import { type ErrorTypeShare, finishedAttemptsSql, practiceAggregates } from './aggregates';
import { parseStatsWindow, type StatsWindow } from './stats-window';

export interface HardSentenceDto {
  segmentId: string;
  videoId: string;
  videoTitle: string | null;
  idx: number;
  text: string;
  avgScore: number;
  attempts: number;
  speechRate: number;
}

export interface WeekDto {
  weekStart: string;
  sentences: number;
  avgFirstSubmitAccuracy: number | null;
}

export interface StatsDto extends StatsWindow {
  sentences: number;
  avgScore: number | null;
  avgFirstSubmitAccuracy: number | null;
  sentencesWithoutErrorDetails: number;
  errorTypeShares: ErrorTypeShare[];
  hardestSentences: HardSentenceDto[];
  weeklyTrend: WeekDto[];
}

/**
 * Statistics page (FR-063). Totals and shares are those of `practiceAggregates`, the lists read
 * the same finished attempts, so a report of the same period shows the same numbers (F-35).
 */
@Injectable()
export class StatsService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async stats(userId: string, query: { from?: unknown; to?: unknown }): Promise<StatsDto> {
    const { defaults, quota } = this.config;
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: requireUserId(userId) }, select: { timezone: true } });
    const timeZone = userTimeZone(user.timezone, quota.timeZone);
    const { from, to } = parseStatsWindow(query, localDay(this.clock.now(), timeZone), defaults.stats.defaultDays);
    const window = { from: localDayStart(from, timeZone), to: localDayStart(addDays(to, 1), timeZone) };
    const attempts = finishedAttemptsSql(userId, window);

    const [totals, hardestSentences, weeks] = await Promise.all([
      practiceAggregates(this.prisma, userId, window, defaults),
      this.hardest(userId, attempts),
      this.prisma.$queryRaw<WeekDto[]>`
        SELECT to_char(date_trunc('week', f.ended_at AT TIME ZONE ${timeZone}), 'YYYY-MM-DD') AS "weekStart",
               count(*)::int AS sentences,
               round(avg(f.first_submit_accuracy)::numeric, 4)::float8 AS "avgFirstSubmitAccuracy"
        FROM ${attempts} f GROUP BY 1`,
    ]);

    return {
      from,
      to,
      sentences: totals.sentences,
      avgScore: totals.avgScore,
      avgFirstSubmitAccuracy: totals.avgFirstSubmitAccuracy,
      sentencesWithoutErrorDetails: totals.unclassified,
      errorTypeShares: totals.errorTypes,
      hardestSentences,
      weeklyTrend: allWeeks({ from, to }, weeks),
    };
  }

  /**
   * Same rule and order as `practiceAggregates`, but only sentences the learner may still read and
   * practise: a sentence retired by the lesson editor is not listed (spec 005 R3).
   */
  private async hardest(userId: string, attempts: Prisma.Sql): Promise<HardSentenceDto[]> {
    const viewer = await loadViewer(this.prisma, userId);
    return this.prisma.$queryRaw<HardSentenceDto[]>`
      SELECT g.id::text AS "segmentId", v.id::text AS "videoId", v.title AS "videoTitle", g.idx,
             coalesce(g.edited_text, g.text) AS text,
             round(avg(f.score), 1)::float8 AS "avgScore", count(*)::int AS attempts,
             g.speech_rate AS "speechRate"
      FROM ${attempts} f
      JOIN segments g ON g.id = f.segment_id
      JOIN videos v ON v.id = g.video_id
      WHERE ${readableVideoSql(viewer, this.config)} AND ${activeSegmentSql('g')}
      GROUP BY g.id, v.id HAVING avg(f.score) < 100
      ORDER BY avg(f.score), g.id LIMIT ${this.config.defaults.stats.hardestSentences}::int`;
  }
}

/** One item per local week of the window; a week without practice has 0 sentences. */
function allWeeks({ from, to }: StatsWindow, practised: WeekDto[]): WeekDto[] {
  const byStart = new Map(practised.map((w) => [w.weekStart, w]));
  const weeks: WeekDto[] = [];
  for (let start = weekStart(from); start <= to; start = addDays(start, 7)) {
    weeks.push(byStart.get(start) ?? { weekStart: start, sentences: 0, avgFirstSubmitAccuracy: null });
  }
  return weeks;
}
