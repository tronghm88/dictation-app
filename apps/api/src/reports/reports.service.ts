import { Inject, Injectable } from '@nestjs/common';
import type { Prisma, Report, ReportAiStatus, ReportScope, User } from '@prisma/client';
import { uuidv7 } from 'uuidv7';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { loadViewer, readableVideoWhere } from '../common/db/lesson-access';
import { PrismaService } from '../common/db/prisma.service';
import { requireUserId, userScoped } from '../common/db/user-scoped';
import { CLOCK, type Clock } from '../common/time/clock';
import { dateToDay, dayToDate, userTimeZone } from '../common/time/local-day';
import { buildReportInput, type ReportPeriod } from './input-builder';
import { ruleInsights } from './insights/rules';
import { type Locale, localeOf } from '../settings/locale';
import { type RenderedInsight, renderInsights } from './render';
import type { AiInsight, ReportInput, RuleInsight } from './report-types';

/** Most reports one request returns; older ones stay stored. */
const LIST_LIMIT = 50;

export interface PracticeSentenceDto {
  segmentId: string;
  videoId: string;
  idx: number;
  text: string;
}

export interface ReportDto {
  id: string;
  scope: ReportScope;
  periodStart: string;
  periodEnd: string;
  videoId: string | null;
  videoTitle: string | null;
  locale: Locale;
  aiStatus: ReportAiStatus;
  insights: RenderedInsight[];
  practiceSentences: PracticeSentenceDto[];
  input: ReportInput;
  provider: string | null;
  model: string | null;
  promptVersion: string | null;
  createdAt: string;
}

/**
 * Creates and shows reports (spec 001 US6). A report is stored once with its input and rule
 * insights and is ready at once; the AI step (ai-step.module.ts) adds its insights later. The
 * text is rendered on every read (FR-066c).
 */
@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /**
   * Creates the lesson report of a first completion. Called after the practice is committed, and
   * again by the scheduler when that call failed; a second call changes nothing.
   */
  async lessonCompleted(userId: string, videoId: string): Promise<boolean> {
    const id = requireUserId(userId);
    const completion = await this.prisma.lessonCompletion.findUnique({
      where: { userId_videoId: { userId: id, videoId } },
      select: { completedAt: true, localDate: true, user: { select: { id: true, timezone: true } } },
    });
    if (!completion) return false;
    const { completedAt, localDate, user } = completion;
    return this.create(user, { scope: 'lesson', videoId, completedAt, day: dateToDay(localDate) });
  }

  /** Creates the report of the week or month that starts on `start`; nothing when it exists or had no practice. */
  createPeriodReport(user: Pick<User, 'id' | 'timezone'>, scope: 'week' | 'month', start: string): Promise<boolean> {
    return this.create(user, { scope, start });
  }

  /** True when a report was created. */
  private async create(user: Pick<User, 'id' | 'timezone'>, period: ReportPeriod): Promise<boolean> {
    const userId = requireUserId(user.id);
    const key = period.scope === 'lesson' ? { refId: period.videoId } : { refId: null, periodStart: dayToDate(period.start) };
    if ((await userScoped(this.prisma.report, userId).count({ where: { scope: period.scope, ...key } })) > 0) return false;

    const timeZone = userTimeZone(user.timezone, this.config.quota.timeZone);
    const input = await buildReportInput(this.prisma, { userId, timeZone }, period, this.config.defaults);
    if (!input) return false;

    const now = this.clock.now();
    // a parallel call may have stored it in the meantime: the unique index keeps the first one
    const { count } = await this.prisma.report.createMany({
      data: {
        id: uuidv7(),
        userId,
        scope: period.scope,
        refId: key.refId,
        periodStart: dayToDate(input.periodStart),
        periodEnd: dayToDate(input.periodEnd),
        input: input as unknown as Prisma.InputJsonValue,
        ruleInsights: ruleInsights(input, this.config.defaults) as unknown as Prisma.InputJsonValue,
        aiStatus: this.config.ai.enabled ? 'pending' : 'disabled',
        aiNextAttemptAt: this.config.ai.enabled ? now : null,
        createdAt: now,
      },
      skipDuplicates: true,
    });
    return count > 0;
  }

  /** The learner's reports, newest first, in the language of the settings (default Vietnamese). */
  async list(userId: string, scope?: ReportScope): Promise<ReportDto[]> {
    const id = requireUserId(userId);
    const [user, reports] = await Promise.all([
      this.prisma.user.findUniqueOrThrow({ where: { id }, select: { settings: true } }),
      userScoped(this.prisma.report, id).findMany({
        where: scope ? { scope } : {},
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: LIST_LIMIT,
      }) as Promise<Report[]>,
    ]);
    const locale = localeOf(user.settings);
    const inputs = new Map(reports.map((r) => [r.id, r.input as unknown as ReportInput]));
    const { titles, sentences } = await this.readableLessons(
      id,
      reports.flatMap((r) => r.refId ?? []),
      [...inputs.values()].flatMap((i) => i.hardestSegmentIds),
    );

    return reports.map((r) => {
      const input = inputs.get(r.id)!;
      const videoId = r.refId !== null && titles.has(r.refId) ? r.refId : null;
      return {
        id: r.id,
        scope: r.scope,
        periodStart: dateToDay(r.periodStart),
        periodEnd: dateToDay(r.periodEnd),
        videoId,
        videoTitle: videoId === null ? null : (titles.get(videoId) ?? null),
        locale,
        aiStatus: r.aiStatus,
        insights: renderInsights(
          {
            input,
            ruleInsights: r.ruleInsights as unknown as RuleInsight[],
            aiInsights: r.aiInsights as unknown as AiInsight[] | null,
          },
          locale,
        ),
        practiceSentences: input.hardestSegmentIds.flatMap((s) => sentences.get(s) ?? []),
        input,
        provider: r.provider,
        model: r.model,
        promptVersion: r.promptVersion,
        createdAt: r.createdAt.toISOString(),
      };
    });
  }

  /**
   * Titles and sentences are not stored in a report: they are read now, and only of lessons the
   * learner may still read (a deleted or closed lesson is simply missing here).
   */
  private async readableLessons(
    userId: string,
    videoIds: string[],
    segmentIds: string[],
  ): Promise<{ titles: Map<string, string | null>; sentences: Map<string, PracticeSentenceDto> }> {
    const readable = readableVideoWhere(await loadViewer(this.prisma, userId), this.config);
    const [videos, segments] = await Promise.all([
      this.prisma.video.findMany({ where: { AND: [{ id: { in: videoIds } }, readable] }, select: { id: true, title: true } }),
      this.prisma.segment.findMany({
        where: { id: { in: segmentIds }, video: readable },
        select: { id: true, videoId: true, idx: true, text: true, editedText: true },
      }),
    ]);
    return {
      titles: new Map(videos.map((v) => [v.id, v.title])),
      sentences: new Map(
        segments.map((s) => [s.id, { segmentId: s.id, videoId: s.videoId, idx: s.idx, text: s.editedText ?? s.text }]),
      ),
    };
  }
}
