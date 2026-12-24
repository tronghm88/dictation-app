import { Inject, Injectable } from '@nestjs/common';
import { Prisma, type SegmentReportKind, type SegmentReportStatus } from '@prisma/client';
import { auditDetail, AuditService } from '../audit/audit.service';
import { reporterLabel } from '../auth/email';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { libraryAccountId, loadViewer } from '../common/db/lesson-access';
import { PrismaService } from '../common/db/prisma.service';
import { ProblemException } from '../common/http/problem';
import { validateBody } from '../common/http/validate';
import { UUID } from './editor-data';
import type { EditorActor } from './editor-types';

/** 50 sentence groups per page (research R9). */
export const REPORT_PAGE_SIZE = 50;

const STATUSES: readonly SegmentReportStatus[] = ['open', 'resolved', 'dismissed'];

/** `GET {reports}` query (strings, as Express gives them); `400 validation_error` otherwise. */
const LIST_QUERY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    status: { enum: STATUSES },
    videoId: { type: 'string', format: 'uuid' },
    page: { type: 'string', pattern: '^[1-9][0-9]{0,5}$' },
  },
} as const;

/** `ReportStatusRequest` of packages/contracts/openapi.yaml. */
const STATUS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['status', 'note'],
  properties: {
    status: { enum: STATUSES },
    note: { type: ['string', 'null'], maxLength: 500 },
  },
} as const;

/** Who reads the reports: moderators get `reporterLabel` only, the admin also name and email (FR-034). */
export type ReportViewer = EditorActor['kind'];

/** `SegmentReport`: a report as moderators see it — never a full email or a user id. */
export interface SegmentReportDto {
  id: string;
  kind: SegmentReportKind;
  note: string | null;
  createdAt: string;
  status: SegmentReportStatus;
  reporterLabel: string;
  statusNote: string | null;
  statusChangedAt: string | null;
}

/** `AdminSegmentReport`. */
export interface AdminSegmentReportDto extends SegmentReportDto {
  reporterName: string | null;
  reporterEmail: string;
}

/** `SegmentReportGroup` / `AdminSegmentReportGroup`: the reports on one sentence. */
export interface SegmentReportGroupDto<R extends SegmentReportDto> {
  segmentId: string;
  videoId: string;
  videoTitle: string | null;
  /** The reported sentence's number (its own row, also when retired). */
  idx: number;
  retired: boolean;
  /** Of the newest report in the group. */
  snapshotText: string;
  /** Of the newest report; the editor selects the active sentence covering it (FR-035). */
  snapshotStart: number;
  count: number;
  latestAt: string;
  reports: R[];
}

/** `SegmentReportPage` / `AdminSegmentReportPage`. */
export interface SegmentReportPageDto<R extends SegmentReportDto> {
  items: Array<SegmentReportGroupDto<R>>;
  page: number;
  /** Number of groups. */
  total: number;
}

/** `SegmentReportCount`. */
export interface SegmentReportCountDto {
  open: number;
  /** Library lessons with at least one open report only. */
  byVideo: Record<string, number>;
}

/** Raw `GET {reports}` query. */
export interface ReportListQuery {
  status?: SegmentReportStatus;
  videoId?: string;
  page?: string;
}

const REPORT_SELECT = {
  id: true,
  kind: true,
  note: true,
  createdAt: true,
  status: true,
  statusNote: true,
  statusChangedAt: true,
  segmentId: true,
  videoId: true,
  snapshotText: true,
  snapshotStart: true,
  user: { select: { displayName: true, email: true } },
} satisfies Prisma.SegmentReportSelect;

type ReportRow = Prisma.SegmentReportGetPayload<{ select: typeof REPORT_SELECT }>;

function reportNotFound(): ProblemException {
  return new ProblemException(404, { code: 'not_found', detail: 'This report does not exist.' });
}

/**
 * Wrong-answer reports on library lessons (spec 005 US4, FR-033–FR-037, research R9).
 *
 * Principle III: this is the ONE named exception to `user_id` scoping — reports of all learners
 * are read here, and only on library lessons (`videos.user_id` = the library account, not
 * removed, ready) AND only reports made while the lesson was a library lesson
 * (`segment_reports.on_library`). Learners' own lessons are never listed, also not after the
 * admin moves one to the library (FR-037, security review M1).
 *
 * Actor-agnostic (research R2): the moderator routes and the admin routes (US5) call the same
 * methods. A moderator answer carries `reporterLabel` only (name, else masked email); the admin
 * answer adds `reporterName` and `reporterEmail` (FR-034).
 */
@Injectable()
export class SegmentReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** `GET {reports}`: grouped by sentence, newest first, 50 groups per page; status `open` by default. */
  list(viewer: 'moderator', query: unknown): Promise<SegmentReportPageDto<SegmentReportDto>>;
  list(viewer: 'admin', query: unknown): Promise<SegmentReportPageDto<AdminSegmentReportDto>>;
  async list(viewer: ReportViewer, query: unknown): Promise<SegmentReportPageDto<SegmentReportDto>> {
    const q = validateBody<ReportListQuery>(LIST_QUERY_SCHEMA, query ?? {}, 400);
    const status = q.status ?? 'open';
    const page = q.page ? Number(q.page) : 1;
    const libraryId = await libraryAccountId(this.prisma);
    const videoFilter = q.videoId ? Prisma.sql`AND r.video_id = ${q.videoId}::uuid` : Prisma.empty;
    const from = Prisma.sql`
      FROM segment_reports r JOIN videos v ON v.id = r.video_id
      WHERE v.user_id = ${libraryId}::uuid AND v.removed_at IS NULL AND v.status = 'ready'
        AND r.on_library AND r.status = ${status}::segment_report_status ${videoFilter}`;
    const [groups, totals] = await Promise.all([
      this.prisma.$queryRaw<Array<{ segmentId: string }>>`
        SELECT r.segment_id::text AS "segmentId" ${from}
        GROUP BY r.segment_id
        ORDER BY max(r.created_at) DESC, r.segment_id DESC
        LIMIT ${REPORT_PAGE_SIZE} OFFSET ${(page - 1) * REPORT_PAGE_SIZE}`,
      this.prisma.$queryRaw<
        Array<{ total: number }>
      >`SELECT count(DISTINCT r.segment_id)::int AS total ${from}`,
    ]);
    const segmentIds = groups.map((g) => g.segmentId);
    if (segmentIds.length === 0) return { items: [], page, total: totals[0]?.total ?? 0 };

    const [reports, segments] = await Promise.all([
      this.prisma.segmentReport.findMany({
        where: {
          segmentId: { in: segmentIds },
          status,
          onLibrary: true,
          ...(q.videoId ? { videoId: q.videoId } : {}),
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: REPORT_SELECT,
      }),
      this.prisma.segment.findMany({
        where: { id: { in: segmentIds } },
        select: { id: true, idx: true, retiredAt: true, video: { select: { title: true } } },
      }),
    ]);
    const segmentById = new Map(segments.map((s) => [s.id, s]));
    const bySegment = new Map<string, ReportRow[]>();
    for (const r of reports) {
      const list = bySegment.get(r.segmentId) ?? [];
      list.push(r);
      bySegment.set(r.segmentId, list);
    }
    const items: Array<SegmentReportGroupDto<SegmentReportDto>> = [];
    for (const id of segmentIds) {
      const rows = bySegment.get(id);
      const segment = segmentById.get(id);
      if (!rows?.length || !segment) continue;
      const newest = rows[0]!;
      items.push({
        segmentId: id,
        videoId: newest.videoId,
        videoTitle: segment.video.title,
        idx: segment.idx,
        retired: segment.retiredAt !== null,
        snapshotText: newest.snapshotText,
        snapshotStart: newest.snapshotStart,
        count: rows.length,
        latestAt: newest.createdAt.toISOString(),
        reports: rows.map((r) => toReportDto(r, viewer)),
      });
    }
    return { items, page, total: totals[0]?.total ?? 0 };
  }

  /**
   * `GET {reports}/count`: open reports on library lessons, wrong-answer and quiz question ones
   * (spec 007), in total and per lesson (FR-009).
   */
  async count(): Promise<SegmentReportCountDto> {
    const byVideo = await this.openByVideo();
    let open = 0;
    for (const n of byVideo.values()) open += n;
    return { open, byVideo: Object.fromEntries(byVideo) };
  }

  /**
   * `openReports` of the public `Video` list items (FR-009): for a moderator (library switched
   * on), the open report count of every library lesson in `videos` (0 when none); `null` for
   * everyone else, who must not get the field.
   */
  async openReportsForModerator(
    userId: string,
    videos: ReadonlyArray<{ id: string; userId: string }>,
  ): Promise<Map<string, number> | null> {
    if (!this.config.library.enabled) return null;
    const viewer = await loadViewer(this.prisma, userId);
    if (!viewer.isModerator) return null;
    const ids = videos.filter((v) => v.userId === viewer.libraryId).map((v) => v.id);
    if (ids.length === 0) return new Map();
    const open = await this.openByVideo(ids);
    return new Map(ids.map((id) => [id, open.get(id) ?? 0]));
  }

  /**
   * `PUT {reports}/{reportId}/status` (FR-036): any status to any status (reopen allowed), with an
   * optional note ≤ 500; saves who and when and writes a `report_status_set` audit row.
   * `404 not_found` for an unknown report, one on a lesson that is not a library lesson, or one
   * made before the lesson became a library lesson (`on_library = false`).
   */
  setStatus(
    actor: EditorActor & { kind: 'moderator' },
    reportId: string,
    body: unknown,
  ): Promise<SegmentReportDto>;
  setStatus(
    actor: EditorActor & { kind: 'admin' },
    reportId: string,
    body: unknown,
  ): Promise<AdminSegmentReportDto>;
  setStatus(actor: EditorActor, reportId: string, body: unknown): Promise<SegmentReportDto>;
  async setStatus(actor: EditorActor, reportId: string, body: unknown): Promise<SegmentReportDto> {
    const input = validateBody<{ status: SegmentReportStatus; note: string | null }>(
      STATUS_SCHEMA,
      body,
      422,
    );
    if (!UUID.test(reportId)) throw reportNotFound();
    const note = input.note?.trim() ? input.note.trim() : null;
    const libraryId = await libraryAccountId(this.prisma);
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.segmentReport.findFirst({
        where: {
          id: reportId,
          onLibrary: true,
          video: { userId: libraryId, removedAt: null, status: 'ready' },
        },
        select: { id: true, status: true, videoId: true },
      });
      if (!current) throw reportNotFound();
      const row = await tx.segmentReport.update({
        where: { id: current.id },
        data: {
          status: input.status,
          statusNote: note,
          statusChangedAt: new Date(),
          statusChangedByAdminId: actor.kind === 'admin' ? actor.adminId : null,
          statusChangedByUserId: actor.kind === 'moderator' ? actor.userId : null,
        },
        select: REPORT_SELECT,
      });
      await this.audit.record(
        {
          kind: 'report_status_set',
          outcome: 'success',
          ...(actor.kind === 'admin' ? { adminId: actor.adminId } : { actorUserId: actor.userId }),
          ip: actor.ip,
          detail: auditDetail.reportStatusSet(current.id, current.videoId, current.status, input.status),
        },
        tx,
      );
      return toReportDto(row, actor.kind);
    });
  }

  /**
   * Open reports per library lesson (ready, not removed): wrong-answer reports made on the library
   * (`on_library`) and quiz question reports (spec 007). Lessons without one are absent.
   */
  private async openByVideo(videoIds?: readonly string[]): Promise<Map<string, number>> {
    const libraryId = await libraryAccountId(this.prisma);
    const lessons = {
      ...(videoIds ? { videoId: { in: [...videoIds] } } : {}),
      video: { userId: libraryId, removedAt: null, status: 'ready' as const },
    };
    const groups = await Promise.all([
      this.prisma.segmentReport.groupBy({
        by: ['videoId'],
        where: { status: 'open', onLibrary: true, ...lessons },
        _count: { _all: true },
      }),
      this.prisma.quizQuestionReport.groupBy({
        by: ['videoId'],
        where: { status: 'open', ...lessons },
        _count: { _all: true },
      }),
    ]);
    const open = new Map<string, number>();
    for (const r of groups.flat()) open.set(r.videoId, (open.get(r.videoId) ?? 0) + r._count._all);
    return open;
  }
}

/** One report for `viewer`: moderators never get an email or a user id (FR-034). */
function toReportDto(r: ReportRow, viewer: ReportViewer): SegmentReportDto | AdminSegmentReportDto {
  const dto: SegmentReportDto = {
    id: r.id,
    kind: r.kind,
    note: r.note,
    createdAt: r.createdAt.toISOString(),
    status: r.status,
    reporterLabel: reporterLabel(r.user.displayName, r.user.email),
    statusNote: r.statusNote,
    statusChangedAt: r.statusChangedAt?.toISOString() ?? null,
  };
  if (viewer === 'moderator') return dto;
  return { ...dto, reporterName: r.user.displayName, reporterEmail: r.user.email };
}
