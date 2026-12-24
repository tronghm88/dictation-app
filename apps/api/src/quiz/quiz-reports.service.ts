import { Inject, Injectable } from '@nestjs/common';
import { Prisma, type QuizReportReason, type QuizReportStatus } from '@prisma/client';
import { uuidv7 } from 'uuidv7';
import { auditDetail, AuditService } from '../audit/audit.service';
import { reporterLabel } from '../auth/email';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { libraryAccountId, loadViewer, readableVideoWhere } from '../common/db/lesson-access';
import { PrismaService } from '../common/db/prisma.service';
import { userScoped } from '../common/db/user-scoped';
import { ProblemException } from '../common/http/problem';
import { validateBody } from '../common/http/validate';
import { CLOCK, type Clock } from '../common/time/clock';
import { UUID } from '../lesson-editor/editor-data';
import type { EditorActor } from '../lesson-editor/editor-types';
import { type EvidenceSentence, removeQuestion } from './quiz-store';

/** 50 question groups per page (contracts/staff-api.md). */
export const QUIZ_REPORT_PAGE_SIZE = 50;

const STATUSES: readonly QuizReportStatus[] = ['open', 'accepted', 'dismissed'];

/** `QuizReportRequest`. */
const REPORT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['reason'],
  properties: {
    reason: { enum: ['wrong_answer', 'unclear', 'not_in_audio', 'other'] },
    note: { type: 'string', maxLength: 500 },
  },
} as const;

const LIST_QUERY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    status: { enum: STATUSES },
    videoId: { type: 'string', format: 'uuid' },
    page: { type: 'string', pattern: '^[1-9][0-9]{0,5}$' },
  },
} as const;

const STATUS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['status'],
  properties: { status: { enum: STATUSES } },
} as const;

/** `QuizReport`: as moderators see it; never a full email or a user id, answers or scores. */
export interface QuizReportDto {
  id: string;
  reason: QuizReportReason;
  note: string | null;
  createdAt: string;
  status: QuizReportStatus;
  reporterLabel: string;
}

/** `AdminQuizReport`. */
export interface AdminQuizReportDto extends QuizReportDto {
  reporterName: string | null;
  reporterEmail: string;
}

/** `QuizReportGroup` / `AdminQuizReportGroup`: the reports on one version of a question. */
export interface QuizReportGroupDto<R extends QuizReportDto> {
  questionId: string;
  videoId: string;
  videoTitle: string | null;
  text: string;
  options: string[];
  answerIdx: number;
  evidence: EvidenceSentence[];
  count: number;
  latestAt: string;
  /** The reported version is no longer the active question (edited, removed, quiz replaced). */
  changed: boolean;
  reports: R[];
}

export interface QuizReportPageDto<R extends QuizReportDto> {
  items: Array<QuizReportGroupDto<R>>;
  page: number;
  total: number;
}

const REPORT_SELECT = {
  id: true,
  questionId: true,
  reason: true,
  note: true,
  createdAt: true,
  status: true,
  user: { select: { displayName: true, email: true } },
} satisfies Prisma.QuizQuestionReportSelect;

type ReportRow = Prisma.QuizQuestionReportGetPayload<{ select: typeof REPORT_SELECT }>;

const notFound = (): ProblemException => new ProblemException(404, { code: 'not_found', detail: 'Not found' });
const notReportable = (): ProblemException =>
  new ProblemException(409, { code: 'not_reportable', detail: 'This question cannot be reported' });

/**
 * Reports of bad quiz questions on library lessons (spec 007 US5, FR-039 to FR-041).
 *
 * Principle III: listing and resolving them across learners is the second named exception to
 * `user_id` scoping, limited to library lessons (ready, not removed). Nothing here reads a
 * learner's answers or scores (FR-043).
 */
@Injectable()
export class QuizReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /**
   * A learner's report. Needs a submitted try of theirs with the question (else 404) on a lesson
   * they may read; `409 not_reportable` for an own lesson or a removed question. A second report
   * of the same question changes nothing.
   */
  async report(userId: string, questionId: string, body: unknown): Promise<void> {
    const { reason, note } = validateBody<{ reason: QuizReportReason; note?: string }>(REPORT_SCHEMA, body, 400);
    if (!UUID.test(questionId)) throw notFound();
    const tried = (await userScoped(this.prisma.quizTry, userId).findFirst({
      where: { submittedAt: { not: null }, questionIds: { has: questionId } },
      select: { videoId: true },
    })) as { videoId: string } | null;
    if (!tried) throw notFound();
    const viewer = await loadViewer(this.prisma, userId);
    const video = await this.prisma.video.findFirst({
      where: { AND: [{ id: tried.videoId }, readableVideoWhere(viewer, this.config)] },
      select: { userId: true },
    });
    if (!video) throw notFound();
    if (video.userId !== viewer.libraryId) throw notReportable();
    const reports = userScoped(this.prisma.quizQuestionReport, userId);
    if ((await reports.count({ where: { questionId } })) > 0) return;
    const question = await this.prisma.quizQuestion.findUnique({ where: { id: questionId }, select: { removedAt: true } });
    if (!question || question.removedAt) throw notReportable();
    // NUL and lone surrogates cannot be stored
    const clean = note?.replace(/\p{Surrogate}/gu, '').replaceAll(String.fromCharCode(0), '').trim();
    // a parallel second report is skipped by the unique (user_id, question_id)
    await this.prisma.quizQuestionReport.createMany({
      data: [{ id: uuidv7(), userId, videoId: tried.videoId, questionId, reason, note: clean || null }],
      skipDuplicates: true,
    });
  }

  /** Grouped by question, newest first, 50 groups per page; status `open` by default. */
  list(viewer: 'moderator', query: unknown): Promise<QuizReportPageDto<QuizReportDto>>;
  list(viewer: 'admin', query: unknown): Promise<QuizReportPageDto<AdminQuizReportDto>>;
  async list(viewer: EditorActor['kind'], query: unknown): Promise<QuizReportPageDto<QuizReportDto>> {
    const q = validateBody<{ status?: QuizReportStatus; videoId?: string; page?: string }>(
      LIST_QUERY_SCHEMA,
      query ?? {},
      400,
    );
    const status = q.status ?? 'open';
    const page = q.page ? Number(q.page) : 1;
    const libraryId = await libraryAccountId(this.prisma);
    const videoFilter = q.videoId ? Prisma.sql`AND r.video_id = ${q.videoId}::uuid` : Prisma.empty;
    const from = Prisma.sql`
      FROM quiz_question_reports r JOIN videos v ON v.id = r.video_id
      WHERE v.user_id = ${libraryId}::uuid AND v.removed_at IS NULL AND v.status = 'ready'
        AND r.status = ${status}::quiz_report_status ${videoFilter}`;
    const [groups, totals] = await Promise.all([
      this.prisma.$queryRaw<Array<{ questionId: string }>>`
        SELECT r.question_id::text AS "questionId" ${from}
        GROUP BY r.question_id
        ORDER BY max(r.created_at) DESC, r.question_id DESC
        LIMIT ${QUIZ_REPORT_PAGE_SIZE} OFFSET ${(page - 1) * QUIZ_REPORT_PAGE_SIZE}`,
      this.prisma.$queryRaw<Array<{ total: number }>>`SELECT count(DISTINCT r.question_id)::int AS total ${from}`,
    ]);
    const questionIds = groups.map((g) => g.questionId);
    const total = totals[0]?.total ?? 0;
    if (questionIds.length === 0) return { items: [], page, total };

    const [reports, questions] = await Promise.all([
      this.prisma.quizQuestionReport.findMany({
        where: { questionId: { in: questionIds }, status },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: REPORT_SELECT,
      }),
      this.prisma.quizQuestion.findMany({
        where: { id: { in: questionIds } },
        include: { quiz: { select: { retiredAt: true, videoId: true, video: { select: { title: true } } } } },
      }),
    ]);
    const byId = new Map(questions.map((x) => [x.id, x]));
    const items = questionIds.flatMap((id) => {
      const question = byId.get(id);
      const rows = reports.filter((r) => r.questionId === id);
      if (!question || rows.length === 0) return [];
      return [
        {
          questionId: id,
          videoId: question.quiz.videoId,
          videoTitle: question.quiz.video.title,
          text: question.text,
          options: question.options,
          answerIdx: question.answerIdx,
          evidence: question.evidence as unknown as EvidenceSentence[],
          count: rows.length,
          latestAt: rows[0]!.createdAt.toISOString(),
          changed: Boolean(question.supersededAt || question.removedAt || question.quiz.retiredAt),
          reports: rows.map((r) => toReportDto(r, viewer)),
        },
      ];
    });
    return { items, page, total };
  }

  /**
   * Accept, dismiss or reopen. `accepted` removes every version of the question, closes its other
   * open reports as accepted and is final (`409 report_final`). 404 for an unknown report or one
   * on a lesson that is not a library lesson.
   */
  setStatus(actor: EditorActor & { kind: 'moderator' }, reportId: string, body: unknown): Promise<QuizReportDto>;
  setStatus(actor: EditorActor & { kind: 'admin' }, reportId: string, body: unknown): Promise<AdminQuizReportDto>;
  async setStatus(actor: EditorActor, reportId: string, body: unknown): Promise<QuizReportDto> {
    const { status } = validateBody<{ status: QuizReportStatus }>(STATUS_SCHEMA, body, 422);
    if (!UUID.test(reportId)) throw notFound();
    const libraryId = await libraryAccountId(this.prisma);
    return this.prisma.$transaction(async (tx) => {
      const found = await tx.quizQuestionReport.findFirst({
        where: { id: reportId, video: { userId: libraryId, removedAt: null, status: 'ready' } },
        select: { videoId: true },
      });
      if (!found) throw notFound();
      // one decision at a time per lesson, also against an edit of the question
      await tx.$queryRaw`SELECT id::text FROM videos WHERE id = ${found.videoId}::uuid FOR NO KEY UPDATE`;
      const current = await tx.quizQuestionReport.findUniqueOrThrow({
        where: { id: reportId },
        select: { status: true, questionId: true, question: { select: { quizId: true, position: true } } },
      });
      if (current.status === 'accepted') {
        throw new ProblemException(409, { code: 'report_final', detail: 'This report is already accepted' });
      }
      const now = this.clock.now();
      const stamp = {
        statusChangedAt: now,
        statusChangedByAdminId: actor.kind === 'admin' ? actor.adminId : null,
        statusChangedByUserId: actor.kind === 'moderator' ? actor.userId : null,
      };
      const row = await tx.quizQuestionReport.update({
        where: { id: reportId },
        data: { status, ...stamp },
        select: REPORT_SELECT,
      });
      let closed: string[] = [];
      if (status === 'accepted') {
        const { quizId, position } = current.question;
        await removeQuestion(tx, quizId, position, now);
        const others = await tx.quizQuestionReport.findMany({
          where: { id: { not: reportId }, status: 'open', question: { quizId, position } },
          select: { id: true },
        });
        closed = others.map((o) => o.id);
        await tx.quizQuestionReport.updateMany({ where: { id: { in: closed } }, data: { status, ...stamp } });
      }
      await this.audit.record(
        {
          kind: 'quiz_report_status_set',
          outcome: 'success',
          ...(actor.kind === 'admin' ? { adminId: actor.adminId } : { actorUserId: actor.userId }),
          ...(actor.ip ? { ip: actor.ip } : {}),
          detail: auditDetail.quizReportStatusSet(
            reportId,
            found.videoId,
            current.questionId,
            current.status,
            status,
            closed,
          ),
        },
        tx,
      );
      return toReportDto(row, actor.kind);
    });
  }
}

/** One report for `viewer`: moderators never get an email or a user id. */
function toReportDto(r: ReportRow, viewer: EditorActor['kind']): QuizReportDto | AdminQuizReportDto {
  const dto: QuizReportDto = {
    id: r.id,
    reason: r.reason,
    note: r.note,
    createdAt: r.createdAt.toISOString(),
    status: r.status,
    reporterLabel: reporterLabel(r.user.displayName, r.user.email),
  };
  if (viewer === 'moderator') return dto;
  return { ...dto, reporterName: r.user.displayName, reporterEmail: r.user.email };
}
