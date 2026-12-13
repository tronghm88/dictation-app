import { Injectable } from '@nestjs/common';
import { type Cefr, type LessonOrigin, type LessonSource, Prisma, type VideoStatus } from '@prisma/client';
import { uuidv7 } from 'uuidv7';
import { auditDetail, AuditService } from '../audit/audit.service';
import { maskEmail } from '../auth/email';
import { SERVER_DEFAULTS } from '../common/config/config';
import { libraryAccountId } from '../common/db/lesson-access';
import { PrismaService } from '../common/db/prisma.service';
import { userScoped } from '../common/db/user-scoped';
import { ProblemException } from '../common/http/problem';
import { normaliseTag, normaliseTags } from '../library/tags';

/** `AdminLibraryItem` of the admin contract (spec 004 contracts/admin-api-delta.md). */
export interface AdminLibraryItemDto {
  id: string;
  title: string | null;
  source: LessonSource;
  durationS: number | null;
  status: VideoStatus;
  /** Never `learner` on a library row. */
  origin: LessonOrigin;
  /** Masked email of the learner a moved lesson came from. */
  movedFrom: string | null;
  category: { id: string; name: string } | null;
  cefrLevel: Cefr | null;
  tags: string[];
  /** Latest full estimate as stored (`videos.level_estimate`), or null. */
  levelEstimate: Prisma.JsonValue | null;
  /** Distinct learners with a practice session on this lesson: a number only (FR-008). */
  learnersStarted: number;
  createdAt: string;
  removedAt: string | null;
}

export interface AdminLibraryDetailDto extends AdminLibraryItemDto {
  sentences: Array<{ idx: number; text: string; translationVi: string | null }>;
}

export interface AdminLibraryPageDto {
  items: AdminLibraryItemDto[];
  page: number;
  pageSize: number;
  total: number;
}

export interface LibraryListFilter {
  q?: string;
  categoryId?: string;
  level?: Cefr;
  tag?: string;
  status?: VideoStatus;
  removed: boolean;
  page: number;
}

interface Actor {
  adminId: string;
  ip?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ITEM_SELECT = {
  id: true,
  title: true,
  source: true,
  durationS: true,
  status: true,
  origin: true,
  cefrLevel: true,
  tags: true,
  levelEstimate: true,
  createdAt: true,
  removedAt: true,
  movedFrom: { select: { email: true } },
  category: { select: { id: true, name: true } },
} satisfies Prisma.VideoSelect;

type ItemRow = Prisma.VideoGetPayload<{ select: typeof ITEM_SELECT }>;

/**
 * Library lessons for the admin (spec 004 US1, research R1, R11). Library lessons are `videos`
 * rows owned by the system library account; every query here is scoped to that account. These
 * routes work whether `LIBRARY_ENABLED` is on or off, so the admin can build the library first
 * (FR-010). Admins see lesson content of library lessons, never learners' practice data: only
 * the count of learners who started (amended Principle III).
 */
@Injectable()
export class AdminLibraryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(filter: LibraryListFilter): Promise<AdminLibraryPageDto> {
    const libraryId = await libraryAccountId(this.prisma);
    const pageSize = SERVER_DEFAULTS.admin.pageSize;
    const where: Prisma.VideoWhereInput = {
      userId: libraryId,
      removedAt: filter.removed ? { not: null } : null,
      ...(filter.q ? { title: { contains: filter.q, mode: 'insensitive' } } : {}),
      ...(filter.categoryId ? { categoryId: filter.categoryId } : {}),
      ...(filter.level ? { cefrLevel: filter.level } : {}),
      ...(filter.tag ? { tags: { has: filter.tag.trim().toLowerCase() } } : {}),
      ...(filter.status ? { status: filter.status } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.video.findMany({
        where,
        select: ITEM_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (filter.page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.video.count({ where }),
    ]);
    const started = await this.learnersStarted(rows.map((r) => r.id));
    return { items: rows.map((r) => toItem(r, started.get(r.id) ?? 0)), page: filter.page, pageSize, total };
  }

  /** One library lesson (also a removed one) with its sentences for review; 404 otherwise. */
  async get(id: string): Promise<AdminLibraryDetailDto> {
    const libraryId = await libraryAccountId(this.prisma);
    const row = UUID.test(id)
      ? await this.prisma.video.findFirst({ where: { id, userId: libraryId }, select: ITEM_SELECT })
      : null;
    if (!row) throw new ProblemException(404, { code: 'not_found', detail: 'Library lesson not found' });
    const [segments, started] = await Promise.all([
      this.prisma.segment.findMany({
        where: { videoId: row.id },
        orderBy: { idx: 'asc' },
        select: { idx: true, text: true, translationVi: true },
      }),
      this.learnersStarted([row.id]),
    ]);
    return { ...toItem(row, started.get(row.id) ?? 0), sentences: segments };
  }

  /**
   * Adds a YouTube video to the library: one transaction creates the library `videos` row
   * (`origin = admin_link`, `queued`) and its `transcribe` job. No quota use (FR-006). A video the
   * library already has (also a removed one: `UNIQUE (user_id, youtube_id)`) → `409
   * already_in_library` with its id.
   */
  async addYoutube(youtubeId: string, actor: Actor): Promise<AdminLibraryItemDto> {
    const libraryId = await libraryAccountId(this.prisma);
    const alreadyInLibrary = (videoId: string) =>
      new ProblemException(409, {
        code: 'already_in_library',
        detail: 'The library already has this video',
        videoId,
      });

    const findByYoutubeId = () =>
      this.prisma.video.findFirst({ where: { userId: libraryId, youtubeId }, select: { id: true } });
    const existing = await findByYoutubeId();
    if (existing) throw alreadyInLibrary(existing.id);

    let videoId: string;
    try {
      videoId = await this.prisma.$transaction(async (tx) => {
        const id = uuidv7();
        await userScoped(tx.video, libraryId).create({
          data: { id, youtubeId, status: 'queued', origin: 'admin_link' },
        });
        await userScoped(tx.job, libraryId).create({ data: { id: uuidv7(), type: 'transcribe', refId: id } });
        return id;
      });
    } catch (err) {
      // a parallel add of the same video: the unique (user_id, youtube_id) keeps one
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const row = await findByYoutubeId();
        if (row) throw alreadyInLibrary(row.id);
      }
      throw err;
    }

    await this.audit.record({
      kind: 'library_add_link',
      outcome: 'success',
      adminId: actor.adminId,
      ip: actor.ip,
      detail: auditDetail.libraryAddLink(videoId, youtubeId),
    });
    const row = await this.prisma.video.findFirstOrThrow({
      where: { id: videoId, userId: libraryId },
      select: ITEM_SELECT,
    });
    return toItem(row, 0);
  }

  /** Distinct learners with at least one practice session, per lesson (a count only). */
  private async learnersStarted(videoIds: string[]): Promise<Map<string, number>> {
    if (videoIds.length === 0) return new Map();
    const rows = await this.prisma.$queryRaw<Array<{ videoId: string; n: number }>>`
      SELECT video_id::text AS "videoId", count(DISTINCT user_id)::int AS n
      FROM practice_sessions
      WHERE video_id = ANY(${videoIds}::uuid[])
      GROUP BY video_id`;
    return new Map(rows.map((r) => [r.videoId, r.n]));
  }

  // --- spec 004 US6 (T061): category, confirmed level and tags of a library lesson ---

  /**
   * `PUT /admin/library/{id}/meta` (FR-033, FR-034). Sets category, confirmed level and tags of a
   * library lesson; tags are normalised (`normaliseTags`, `422 invalid_tags`). Learners' own
   * lessons are not library lessons → 404 (FR-038). Unknown category → `404 category_not_found`.
   * One `library_meta_set` audit row with the changed fields only; none when nothing changed.
   */
  async setMeta(id: string, meta: LibraryMetaInput, actor: Actor): Promise<AdminLibraryItemDto> {
    const libraryId = await libraryAccountId(this.prisma);
    const tags = normaliseTags(meta.tags);
    const current = UUID.test(id)
      ? await this.prisma.video.findFirst({
          where: { id, userId: libraryId },
          select: { categoryId: true, cefrLevel: true, tags: true },
        })
      : null;
    if (!current) throw new ProblemException(404, { code: 'not_found', detail: 'Library lesson not found' });
    if (meta.categoryId !== null && !(await categoryExists(this.prisma, meta.categoryId))) throw categoryNotFound();

    const changes: { categoryId?: string | null; cefrLevel?: Cefr | null; tags?: string[] } = {};
    if (current.categoryId !== meta.categoryId) changes.categoryId = meta.categoryId;
    if (current.cefrLevel !== meta.cefrLevel) changes.cefrLevel = meta.cefrLevel;
    if (current.tags.join('\n') !== tags.join('\n')) changes.tags = tags;

    if (Object.keys(changes).length > 0) {
      try {
        await userScoped(this.prisma.video, libraryId).updateMany({ where: { id }, data: changes });
      } catch (err) {
        // the category was deleted meanwhile (foreign key)
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2003') throw categoryNotFound();
        throw err;
      }
      await this.audit.record({
        kind: 'library_meta_set',
        outcome: 'success',
        adminId: actor.adminId,
        ip: actor.ip,
        detail: auditDetail.libraryMetaSet(id, changes),
      });
    }
    const [row, started] = await Promise.all([
      this.prisma.video.findFirstOrThrow({ where: { id, userId: libraryId }, select: ITEM_SELECT }),
      this.learnersStarted([id]),
    ]);
    return toItem(row, started.get(id) ?? 0);
  }

  /**
   * `GET /admin/tags?prefix=` (FR-034): tags of library lessons (not removed) that start with the
   * normalised prefix, alphabetical, at most 20 (research R13: `DISTINCT unnest(tags)`).
   */
  async tags(prefix: string | undefined): Promise<string[]> {
    const libraryId = await libraryAccountId(this.prisma);
    const p = normaliseTag(prefix ?? '');
    const rows = await this.prisma.$queryRaw<Array<{ tag: string }>>`
      SELECT DISTINCT t AS tag
      FROM videos v, unnest(v.tags) AS t
      WHERE v.user_id = ${libraryId}::uuid AND v.removed_at IS NULL AND starts_with(t, ${p})
      ORDER BY t
      LIMIT ${MAX_TAG_SUGGESTIONS}`;
    return rows.map((r) => r.tag);
  }
}

/** Body of `PUT /admin/library/{id}/meta` and of a suggestion approval (`LibraryMetaRequest`). */
export interface LibraryMetaInput {
  categoryId: string | null;
  cefrLevel: Cefr | null;
  tags: string[];
}

const MAX_TAG_SUGGESTIONS = 20;

export const categoryNotFound = (): ProblemException =>
  new ProblemException(404, { code: 'category_not_found', detail: 'Category not found' });

/** Whether a library category exists (meta and suggestion approval). */
export async function categoryExists(prisma: Pick<PrismaService, 'libraryCategory'>, id: string): Promise<boolean> {
  if (!UUID.test(id)) return false;
  return (await prisma.libraryCategory.count({ where: { id } })) > 0;
}

function toItem(r: ItemRow, learnersStarted: number): AdminLibraryItemDto {
  return {
    id: r.id,
    title: r.title,
    source: r.source,
    durationS: r.durationS,
    status: r.status,
    origin: r.origin,
    movedFrom: r.movedFrom ? maskEmail(r.movedFrom.email) : null,
    category: r.category ? { id: r.category.id, name: r.category.name } : null,
    cefrLevel: r.cefrLevel,
    tags: r.tags,
    levelEstimate: r.levelEstimate ?? null,
    learnersStarted,
    createdAt: r.createdAt.toISOString(),
    removedAt: r.removedAt ? r.removedAt.toISOString() : null,
  };
}
