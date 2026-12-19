import { Inject, Injectable } from '@nestjs/common';
import { type Cefr, type LessonOrigin, type LessonSource, Prisma, type VideoStatus } from '@prisma/client';
import { uuidv7 } from 'uuidv7';
import { AUDIO_STORE, type AudioStore, AudioStoreUnavailable } from '../audio/audio-store';
import { auditDetail, AuditService } from '../audit/audit.service';
import { maskEmail } from '../auth/email';
import { SERVER_DEFAULTS } from '../common/config/config';
import { activeSegmentWhere } from '../common/db/active-segments';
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
    @Inject(AUDIO_STORE) private readonly store: AudioStore,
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

  /** One library lesson (also a removed one) with its active sentences for review; 404 otherwise. */
  async get(id: string): Promise<AdminLibraryDetailDto> {
    const libraryId = await libraryAccountId(this.prisma);
    const row = UUID.test(id)
      ? await this.prisma.video.findFirst({ where: { id, userId: libraryId }, select: ITEM_SELECT })
      : null;
    if (!row) throw new ProblemException(404, { code: 'not_found', detail: 'Library lesson not found' });
    const [segments, started] = await Promise.all([
      this.prisma.segment.findMany({
        where: { videoId: row.id, ...activeSegmentWhere },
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

  // ---- spec 004 US5: remove / return / move (research R3, R4; FR-009, FR-009a, FR-009b) ----

  /**
   * `POST /admin/library/{id}/remove`.
   * - `delete` ("Delete completely", FR-009): the stored audio is deleted first (store down →
   *   `502 audio_store_unavailable`, nothing changed), then one transaction sets `removed_at`,
   *   deletes every learner's `lesson_progress` row of the lesson and its queued jobs. Sessions,
   *   attempts, word errors and notebook entries stay (research R3).
   * - `return` (FR-009b): only a moved lesson whose learner still exists (`409 cannot_return`
   *   otherwise). The lesson is that learner's own again (library-only fields cleared, FR-038),
   *   other learners' progress rows are deleted, the audio is kept.
   * 404 for an unknown, removed or non-library lesson.
   */
  async remove(id: string, mode: 'return' | 'delete', actor: Actor): Promise<{ mode: 'return' | 'delete' }> {
    const libraryId = await libraryAccountId(this.prisma);
    const notFound = () => new ProblemException(404, { code: 'not_found', detail: 'Library lesson not found' });
    const video = UUID.test(id)
      ? await this.prisma.video.findFirst({
          where: { id, userId: libraryId, removedAt: null },
          select: { id: true, origin: true, movedFromUserId: true, audioKey: true, uploadKey: true },
        })
      : null;
    if (!video) throw notFound();

    if (mode === 'return') {
      const learnerId = video.movedFromUserId;
      if (video.origin !== 'moved' || learnerId === null) throw cannotReturn();
      try {
        await this.prisma.$transaction(async (tx) => {
          const changed = await userScoped(tx.video, libraryId).updateMany({
            where: { id: video.id, removedAt: null, origin: 'moved', movedFromUserId: learnerId },
            data: { userId: learnerId, movedFromUserId: null, origin: 'learner', categoryId: null, cefrLevel: null, tags: [] },
          });
          if (changed.count !== 1) throw notFound();
          await tx.lessonProgress.deleteMany({ where: { videoId: video.id, userId: { not: learnerId } } });
          await userScoped(tx.job, libraryId).deleteMany({ where: { refId: video.id, status: 'queued' } });
        });
      } catch (err) {
        // the learner added the same video or audio again as their own lesson meanwhile
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          throw cannotReturn('The learner already has this video or audio as their own lesson.');
        }
        throw err;
      }
      await this.audit.record({
        kind: 'library_return',
        outcome: 'success',
        adminId: actor.adminId,
        targetUserId: learnerId,
        ip: actor.ip,
        detail: auditDetail.libraryReturn(video.id, learnerId),
      });
      return { mode };
    }

    await this.deleteStoredAudio([video.audioKey, video.uploadKey]);
    await this.prisma.$transaction(async (tx) => {
      const changed = await userScoped(tx.video, libraryId).updateMany({
        where: { id: video.id, removedAt: null },
        // `audio_key` stays (check constraint of audio rows); the object itself is deleted above
        // and a removed lesson is never readable, so no link to it is ever made
        data: { removedAt: new Date(), uploadKey: null },
      });
      if (changed.count !== 1) throw notFound();
      await tx.lessonProgress.deleteMany({ where: { videoId: video.id } });
      await userScoped(tx.job, libraryId).deleteMany({ where: { refId: video.id, status: 'queued' } });
    });
    await this.audit.record({
      kind: 'library_remove',
      outcome: 'success',
      adminId: actor.adminId,
      ip: actor.ip,
      detail: auditDetail.libraryRemove(video.id, 'delete'),
    });
    return { mode };
  }

  /**
   * `POST /admin/library/move` (FR-009a, research R4): the chosen `ready` own lessons of a learner
   * become library lessons (`origin = moved`, `moved_from_user_id`), no content copy; the learner
   * keeps their progress. All or nothing: `404` when an id is not that learner's lesson, `409
   * not_ready`, `409 already_in_library` when the library has the YouTube id or audio content.
   */
  async move(userId: string, videoIds: readonly string[], actor: Actor): Promise<{ moved: number }> {
    const libraryId = await libraryAccountId(this.prisma);
    const learner = UUID.test(userId)
      ? await this.prisma.user.findFirst({ where: { id: userId, kind: 'learner' }, select: { id: true, email: true } })
      : null;
    if (!learner) throw new ProblemException(404, { code: 'user_not_found', detail: 'User not found' });
    const ids = [...new Set(videoIds)];

    let moved: number;
    try {
      moved = await this.prisma.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<
          Array<{ id: string; status: string; youtubeId: string | null; audioSha256: string | null }>
        >`
          SELECT id::text, status::text, youtube_id AS "youtubeId", audio_sha256 AS "audioSha256"
          FROM videos
          WHERE id = ANY(${ids}::uuid[]) AND user_id = ${learner.id}::uuid
          FOR UPDATE`;
        if (rows.length !== ids.length) {
          throw new ProblemException(404, { code: 'not_found', detail: 'Some lessons are not lessons of this learner' });
        }
        const notReady = rows.filter((r) => r.status !== 'ready').map((r) => r.id);
        if (notReady.length) {
          throw new ProblemException(409, {
            code: 'not_ready',
            detail: 'Only ready lessons can be moved to the library',
            videoIds: notReady,
          });
        }
        const youtubeIds = rows.map((r) => r.youtubeId).filter((x): x is string => x !== null);
        const shas = rows.map((r) => r.audioSha256).filter((x): x is string => x !== null);
        const clash = await tx.video.findFirst({
          where: { userId: libraryId, OR: [{ youtubeId: { in: youtubeIds } }, { audioSha256: { in: shas } }] },
          select: { id: true },
        });
        if (clash) throw alreadyInLibrary(clash.id);
        const changed = await userScoped(tx.video, learner.id).updateMany({
          where: { id: { in: ids }, status: 'ready' },
          data: { userId: libraryId, movedFromUserId: learner.id, origin: 'moved' },
        });
        return changed.count;
      });
    } catch (err) {
      // a parallel add of the same video or audio to the library: nothing was moved
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw alreadyInLibrary();
      throw err;
    }

    await this.audit.record({
      kind: 'library_move',
      outcome: 'success',
      adminId: actor.adminId,
      targetUserId: learner.id,
      targetEmail: learner.email,
      ip: actor.ip,
      detail: auditDetail.libraryMove(learner.id, ids),
    });
    return { moved };
  }

  /**
   * `GET /admin/users/{id}/lessons` (FR-009a): a learner's own lessons, newest first, for "move to
   * library". Titles and metadata only; no sentences, no progress (Principle III as amended).
   * 404 for an unknown id and for the library account.
   */
  async userLessons(userId: string): Promise<{ items: AdminUserLessonDto[] }> {
    const learner = UUID.test(userId)
      ? await this.prisma.user.findFirst({ where: { id: userId, kind: 'learner' }, select: { id: true } })
      : null;
    if (!learner) throw new ProblemException(404, { code: 'user_not_found', detail: 'User not found' });
    const rows = await this.prisma.video.findMany({
      where: { userId: learner.id, removedAt: null },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true, title: true, source: true, durationS: true, status: true, createdAt: true },
    });
    return { items: rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })) };
  }

  /**
   * Deletes stored objects of a lesson before its row changes (Principle I). Store down → `502
   * audio_store_unavailable` and nothing is changed, so the admin can try again.
   */
  private async deleteStoredAudio(keys: ReadonlyArray<string | null>): Promise<void> {
    try {
      for (const key of keys) if (key) await this.store.delete(key);
    } catch (err) {
      if (!(err instanceof AudioStoreUnavailable)) throw err; // also 503 audio_store_not_configured
      throw new ProblemException(502, {
        code: 'audio_store_unavailable',
        detail: 'The audio could not be deleted right now. Nothing was changed; try again later.',
      });
    }
  }

  // ---- spec 004 US7: level estimate on request (FR-044, research R12) ----

  /**
   * `POST /admin/library/{id}/estimate-level`: queues one `estimate_level` job of the library
   * account (counts toward the worker cap when claimed, no quota). `409 not_ready` unless the
   * lesson is ready. While one is already waiting or running, its id is returned (no second job).
   */
  async estimateLevel(id: string, actor: Actor): Promise<{ jobId: string }> {
    const libraryId = await libraryAccountId(this.prisma);
    const video = UUID.test(id)
      ? await this.prisma.video.findFirst({
          where: { id, userId: libraryId, removedAt: null },
          select: { id: true, status: true },
        })
      : null;
    if (!video) throw new ProblemException(404, { code: 'not_found', detail: 'Library lesson not found' });
    if (video.status !== 'ready') {
      throw new ProblemException(409, { code: 'not_ready', detail: 'The level can be estimated when the lesson is ready' });
    }
    const job = await this.prisma.$transaction(async (tx) => {
      // serialises two quick presses for the same lesson
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`estimate_level:${video.id}`}))`;
      const open = await userScoped(tx.job, libraryId).findFirst({
        where: { refId: video.id, type: 'estimate_level', status: { in: ['queued', 'processing'] } },
        select: { id: true },
      });
      if (open) return { id: open.id, created: false };
      const created = uuidv7();
      await userScoped(tx.job, libraryId).create({ data: { id: created, type: 'estimate_level', refId: video.id } });
      return { id: created, created: true };
    });
    if (job.created) {
      await this.audit.record({
        kind: 'level_estimate_request',
        outcome: 'success',
        adminId: actor.adminId,
        ip: actor.ip,
        detail: auditDetail.levelEstimateRequest(video.id, job.id),
      });
    }
    return { jobId: job.id };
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
   * `PUT /admin/library/category` (fast 20261216-212457): one category, or none, for many library
   * lessons; level and tags stay. All or nothing: `404` when an id is not a library lesson (or was
   * removed), `404 category_not_found`. One `library_meta_set` audit row per changed lesson, in the
   * same transaction.
   */
  async setCategory(
    videoIds: readonly string[],
    categoryId: string | null,
    actor: Actor,
  ): Promise<{ updated: number }> {
    const libraryId = await libraryAccountId(this.prisma);
    if (categoryId !== null && !(await categoryExists(this.prisma, categoryId))) throw categoryNotFound();
    const ids = [...new Set(videoIds)];
    try {
      return await this.prisma.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<Array<{ id: string; categoryId: string | null }>>`
          SELECT id::text, category_id::text AS "categoryId"
          FROM videos
          WHERE id = ANY(${ids}::uuid[]) AND user_id = ${libraryId}::uuid AND removed_at IS NULL
          ORDER BY id
          FOR UPDATE`;
        if (rows.length !== ids.length) {
          throw new ProblemException(404, { code: 'not_found', detail: 'Some lessons are not in the library' });
        }
        const changed = rows.filter((r) => r.categoryId !== categoryId).map((r) => r.id);
        await userScoped(tx.video, libraryId).updateMany({ where: { id: { in: changed } }, data: { categoryId } });
        for (const id of changed) {
          await this.audit.record(
            {
              kind: 'library_meta_set',
              outcome: 'success',
              adminId: actor.adminId,
              ip: actor.ip,
              detail: auditDetail.libraryMetaSet(id, { categoryId }),
            },
            tx,
          );
        }
        return { updated: changed.length };
      });
    } catch (err) {
      // the category was deleted meanwhile (foreign key)
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2003') throw categoryNotFound();
      throw err;
    }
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

/** One lesson of `GET /admin/users/{id}/lessons`: titles and metadata only. */
export interface AdminUserLessonDto {
  id: string;
  title: string | null;
  source: LessonSource;
  durationS: number | null;
  status: VideoStatus;
  createdAt: string;
}

function cannotReturn(detail = 'Only a moved lesson whose learner still exists can be returned.'): ProblemException {
  return new ProblemException(409, { code: 'cannot_return', detail });
}

function alreadyInLibrary(videoId?: string): ProblemException {
  return new ProblemException(409, {
    code: 'already_in_library',
    detail: 'The library already has one of these videos or audio files; nothing was moved',
    ...(videoId ? { videoId } : {}),
  });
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
