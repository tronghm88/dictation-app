import { Inject, Injectable } from '@nestjs/common';
import { type AuditKind, Prisma, type PlaylistImportState, type PlaylistItemState } from '@prisma/client';
import { uuidv7 } from 'uuidv7';
import { auditDetail, AuditService } from '../audit/audit.service';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { libraryAccountId } from '../common/db/lesson-access';
import { PrismaService } from '../common/db/prisma.service';
import { ProblemException } from '../common/http/problem';
import { CLOCK, type Clock } from '../common/time/clock';
import { quotaDay, quotaDayDate } from '../common/time/quota-day';
import { findOrCreateCategory } from '../library/categories';
import { type QueueEntry, queueInfo } from './expected-dates';
import { lockQueue, promoteHead } from './playlist-queue';
import { parseSourceUrl } from './source-url';

/** `PlaylistImportDto` of contracts/admin-api.md. */
export interface PlaylistImportDto {
  id: string;
  sourceKind: 'playlist' | 'channel';
  sourceUrl: string;
  title: string | null;
  /** null only for a finished import whose category was removed */
  category: { id: string; name: string } | null;
  state: PlaylistImportState;
  listError: string | null;
  counts: {
    found: number;
    toAdd: number;
    waiting: number;
    processing: number;
    ready: number;
    failed: number;
    leftOut: number;
    dropped: number;
  };
  leftOutByReason: Record<string, number>;
  truncated: boolean;
  queuePosition: number | null;
  expectedStart: string | null;
  expectedEnd: string | null;
  createdAt: string;
  confirmedAt: string | null;
  finishedAt: string | null;
  hasUnseenFailures: boolean;
}

/** `PlaylistItemDto` of contracts/admin-api.md. */
export interface PlaylistItemDto {
  position: number;
  youtubeId: string;
  title: string | null;
  durationS: number | null;
  state: PlaylistItemState;
  reasonCode: string | null;
  reason: string | null;
  videoId: string | null;
}

export interface PlaylistImportListDto {
  items: PlaylistImportDto[];
  playlistDailyBudget: number;
  playlistUsedToday: number;
}

export interface PlaylistImportDetailDto {
  import: PlaylistImportDto;
  items: PlaylistItemDto[];
  total: number;
}

export interface CreateImportInput {
  url: string;
  categoryId?: string;
  newCategoryName?: string;
}

interface Actor {
  adminId: string;
  ip?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAGE_SIZE = 50;
const MAX_CATEGORY_NAME = 60;
const ACTIVE: readonly PlaylistImportState[] = ['listing', 'awaiting_confirmation', 'queued', 'running', 'paused'];

const notFound = (): ProblemException =>
  new ProblemException(404, { code: 'import_not_found', detail: 'Playlist import not found' });
const invalidState = (state: PlaylistImportState): ProblemException =>
  new ProblemException(409, { code: 'invalid_state', detail: `This is not possible while the import is ${state}.`, state });
const alreadyActive = (importId: string): ProblemException =>
  new ProblemException(409, {
    code: 'import_already_active',
    detail: 'An import of this list is already running or waiting.',
    importId,
  });
const validation = (detail: string): ProblemException =>
  new ProblemException(422, { code: 'validation_error', title: 'Invalid request body', detail });

const isUniqueViolation = (err: unknown): boolean =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';

type ImportRow = Prisma.PlaylistImportGetPayload<{ include: { category: { select: { id: true; name: true } } } }>;

/**
 * Playlist and channel imports for the admin (spec 006 Story 3, research R4, R7, R8,
 * contracts/admin-api.md). Imports are owned by the library account. Every change writes one
 * audit row in the same transaction. Queue changes take the queue lock (`lockQueue`), the same
 * one the claim uses.
 */
@Injectable()
export class PlaylistImportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /**
   * `201` import in state `listing` with one queued `list_youtube_source` job for the library
   * account (`ref_id` = import id). A new category name (NFC, trimmed, 1–60 characters) is used
   * when it exists in any letter case, else created with its `category_add` audit row.
   */
  async create(input: CreateImportInput, actor: Actor): Promise<PlaylistImportDto> {
    if ((input.categoryId === undefined) === (input.newCategoryName === undefined)) {
      throw validation('Send either categoryId or newCategoryName.');
    }
    const name = input.newCategoryName === undefined ? undefined : cleanCategoryName(input.newCategoryName);
    const source = parseSourceUrl(input.url);
    if (!source) {
      throw new ProblemException(422, {
        code: 'not_a_list',
        detail: 'This is not a link to a public YouTube playlist or channel.',
      });
    }
    const active = () =>
      this.prisma.playlistImport.findFirst({
        where: { sourceKind: source.kind, sourceId: source.id, state: { in: [...ACTIVE] } },
        select: { id: true },
      });
    const existing = await active();
    if (existing) throw alreadyActive(existing.id);

    const libraryId = await libraryAccountId(this.prisma);
    let importId: string;
    try {
      importId = await this.prisma.$transaction(async (tx) => {
        let categoryId: string;
        if (input.categoryId !== undefined) {
          const found = await tx.libraryCategory.findUnique({ where: { id: input.categoryId }, select: { id: true } });
          if (!found) {
            throw new ProblemException(404, { code: 'category_not_found', detail: 'No library category with this id.' });
          }
          categoryId = found.id;
        } else {
          const made = await findOrCreateCategory(tx, name!);
          categoryId = made.id;
          if (made.created) {
            await this.audit.record(
              { kind: 'category_add', outcome: 'success', adminId: actor.adminId, ip: actor.ip, detail: auditDetail.categoryAdd(made.id, name!) },
              tx,
            );
          }
        }
        const id = uuidv7();
        await tx.playlistImport.create({
          data: {
            id,
            userId: libraryId,
            sourceKind: source.kind,
            sourceId: source.id,
            sourceUrl: source.url,
            categoryId,
            state: 'listing',
            createdByAdminId: actor.adminId,
          },
        });
        await tx.job.create({ data: { id: uuidv7(), userId: libraryId, type: 'list_youtube_source', refId: id } });
        await this.audit.record(
          {
            kind: 'playlist_import_create',
            outcome: 'success',
            adminId: actor.adminId,
            ip: actor.ip,
            detail: auditDetail.playlistImport({ importId: id, sourceKind: source.kind, sourceId: source.id, categoryId }),
          },
          tx,
        );
        return id;
      });
    } catch (err) {
      // a parallel create of the same list: the partial unique index keeps one active import
      if (isUniqueViolation(err)) {
        const row = await active();
        if (row) throw alreadyActive(row.id);
      }
      // the category was removed at the same moment (foreign key): same answer as an unknown id
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2003') {
        throw new ProblemException(404, { code: 'category_not_found', detail: 'No library category with this id.' });
      }
      throw err;
    }
    return this.one(importId);
  }

  /** All imports, newest first, with the read-only budget and today's used budget. */
  async list(): Promise<PlaylistImportListDto> {
    const rows = await this.prisma.playlistImport.findMany({
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: { category: { select: { id: true, name: true } } },
    });
    const { usedToday } = await this.budgetToday();
    return {
      items: await this.toDtos(rows),
      playlistDailyBudget: this.config.playlist.dailyBudget,
      playlistUsedToday: usedToday,
    };
  }

  /** One import with a page of its items in list order (50 per page), optionally of one state. */
  async get(id: string, state: PlaylistItemState | undefined, page: number): Promise<PlaylistImportDetailDto> {
    const dto = await this.one(id);
    const where = { importId: id, ...(state ? { state } : {}) };
    const [items, total] = await Promise.all([
      this.prisma.playlistImportItem.findMany({
        where,
        orderBy: { position: 'asc' },
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
      }),
      this.prisma.playlistImportItem.count({ where }),
    ]);
    return {
      import: dto,
      total,
      items: items.map((i) => ({
        position: i.position,
        youtubeId: i.youtubeId,
        title: i.title,
        durationS: i.durationS,
        state: i.state,
        reasonCode: i.reasonCode,
        reason: i.reason,
        videoId: i.videoId,
      })),
    };
  }

  /** `awaiting_confirmation` → `queued` (`running` when it is the head); sets `confirmed_at`. */
  confirm(id: string, actor: Actor): Promise<PlaylistImportDto> {
    return this.transition(id, actor, 'playlist_import_confirm', ['awaiting_confirmation'], async (tx) => {
      await tx.playlistImport.update({ where: { id }, data: { state: 'queued', confirmedAt: this.clock.now() } });
    });
  }

  /** `queued` / `running` → `paused`. A paused head blocks the queue (research R4). */
  pause(id: string, actor: Actor): Promise<PlaylistImportDto> {
    return this.transition(id, actor, 'playlist_import_pause', ['queued', 'running'], async (tx) => {
      await tx.playlistImport.update({ where: { id }, data: { state: 'paused' } });
    });
  }

  /** `paused` → `queued` (`running` when it is the head). */
  resume(id: string, actor: Actor): Promise<PlaylistImportDto> {
    return this.transition(id, actor, 'playlist_import_resume', ['paused'], async (tx) => {
      await tx.playlistImport.update({ where: { id }, data: { state: 'queued' } });
    });
  }

  /** `queued` / `running` / `paused` → `cancelled`; waiting items → `dropped`; lessons made stay. */
  cancel(id: string, actor: Actor): Promise<PlaylistImportDto> {
    return this.transition(id, actor, 'playlist_import_cancel', ['queued', 'running', 'paused'], async (tx) => {
      await tx.$executeRaw`
        UPDATE playlist_import_items SET state = 'dropped', finished_at = now()
        WHERE import_id = ${id}::uuid AND state = 'waiting'`;
      await tx.$executeRaw`UPDATE playlist_imports SET state = 'cancelled', finished_at = now() WHERE id = ${id}::uuid`;
    });
  }

  /** The admin has seen the failed items: the Dashboard warning ends until a new failure. */
  async failuresSeen(id: string): Promise<void> {
    if (!UUID.test(id)) throw notFound();
    const n = await this.prisma.$executeRaw`UPDATE playlist_imports SET failures_seen_at = now() WHERE id = ${id}::uuid`;
    if (n === 0) throw notFound();
  }

  /** `204` for `list_failed` / `awaiting_confirmation` (nothing was added); else `409 invalid_state`. */
  async remove(id: string, actor: Actor): Promise<void> {
    if (!UUID.test(id)) throw notFound();
    await this.prisma.$transaction(async (tx) => {
      const row = await this.lockImport(tx, id);
      if (row.state !== 'list_failed' && row.state !== 'awaiting_confirmation') throw invalidState(row.state);
      await tx.playlistImport.delete({ where: { id } });
      await this.audit.record(
        { kind: 'playlist_import_delete', outcome: 'success', adminId: actor.adminId, ip: actor.ip, detail: auditDetail.playlistImport(auditSource(row)) },
        tx,
      );
    });
  }

  private async transition(
    id: string,
    actor: Actor,
    kind: AuditKind,
    from: readonly PlaylistImportState[],
    apply: (tx: Prisma.TransactionClient) => Promise<void>,
  ): Promise<PlaylistImportDto> {
    if (!UUID.test(id)) throw notFound();
    await this.prisma.$transaction(async (tx) => {
      await lockQueue(tx);
      const row = await this.lockImport(tx, id);
      if (!from.includes(row.state)) throw invalidState(row.state);
      await apply(tx);
      await promoteHead(tx);
      await this.audit.record(
        { kind, outcome: 'success', adminId: actor.adminId, ip: actor.ip, detail: auditDetail.playlistImport(auditSource(row)) },
        tx,
      );
    });
    return this.one(id);
  }

  private async lockImport(
    tx: Prisma.TransactionClient,
    id: string,
  ): Promise<{ id: string; state: PlaylistImportState; sourceKind: 'playlist' | 'channel'; sourceId: string; categoryId: string | null }> {
    const [row] = await tx.$queryRaw<
      Array<{ id: string; state: PlaylistImportState; sourceKind: 'playlist' | 'channel'; sourceId: string; categoryId: string | null }>
    >`
      SELECT id::text, state::text, source_kind::text AS "sourceKind", source_id AS "sourceId",
             category_id::text AS "categoryId"
      FROM playlist_imports WHERE id = ${id}::uuid FOR UPDATE`;
    if (!row) throw notFound();
    return row;
  }

  private async one(id: string): Promise<PlaylistImportDto> {
    if (!UUID.test(id)) throw notFound();
    const row = await this.prisma.playlistImport.findUnique({
      where: { id },
      include: { category: { select: { id: true, name: true } } },
    });
    if (!row) throw notFound();
    const [dto] = await this.toDtos([row]);
    return dto!;
  }

  private async budgetToday(): Promise<{ usedToday: number; today: string }> {
    const now = this.clock.now();
    const tz = this.config.quota.timeZone;
    const day = await this.prisma.workerDayCount.findUnique({ where: { day: quotaDayDate(now, tz) } });
    return { usedToday: day?.playlistClaimed ?? 0, today: quotaDay(now, tz) };
  }

  private async toDtos(rows: readonly ImportRow[]): Promise<PlaylistImportDto[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const [byState, byReason, unseen, queue, budget] = await Promise.all([
      this.prisma.playlistImportItem.groupBy({ by: ['importId', 'state'], where: { importId: { in: ids } }, _count: { _all: true } }),
      this.prisma.playlistImportItem.groupBy({
        by: ['importId', 'reasonCode'],
        where: { importId: { in: ids }, state: 'left_out' },
        _count: { _all: true },
      }),
      this.prisma.$queryRaw<Array<{ id: string }>>`
        SELECT DISTINCT p.id::text FROM playlist_imports p
        JOIN playlist_import_items i ON i.import_id = p.id AND i.state = 'failed'
        WHERE p.id = ANY(${ids}::uuid[])
          AND (p.failures_seen_at IS NULL OR i.finished_at > p.failures_seen_at)`,
      this.queueEntries(),
      this.budgetToday(),
    ]);
    const info = queueInfo(queue, this.config.playlist.dailyBudget, budget.usedToday, budget.today);
    const unseenIds = new Set(unseen.map((u) => u.id));
    return rows.map((r) => {
      const count = (state: PlaylistItemState) =>
        byState.find((s) => s.importId === r.id && s.state === state)?._count._all ?? 0;
      const stored = byState.filter((s) => s.importId === r.id).reduce((n, s) => n + s._count._all, 0);
      const leftOutByReason: Record<string, number> = {};
      for (const g of byReason.filter((x) => x.importId === r.id)) {
        leftOutByReason[g.reasonCode ?? 'unknown'] = g._count._all;
      }
      // research R5: duplicates in the list are not stored as items
      const duplicates = r.state === 'listing' || r.state === 'list_failed' ? 0 : r.foundCount - stored;
      if (duplicates > 0) leftOutByReason.duplicate = duplicates;
      const waiting = count('waiting');
      const q = info.get(r.id);
      return {
        id: r.id,
        sourceKind: r.sourceKind,
        sourceUrl: r.sourceUrl,
        title: r.title,
        category: r.category ? { id: r.category.id, name: r.category.name } : null,
        state: r.state,
        listError: r.listError,
        counts: {
          found: r.foundCount,
          // every stored item that was not left out: waiting at confirmation, then on its way
          toAdd: stored - count('left_out'),
          waiting,
          processing: count('processing'),
          ready: count('ready'),
          failed: count('failed'),
          leftOut: count('left_out'),
          dropped: count('dropped'),
        },
        leftOutByReason,
        truncated: r.truncated,
        queuePosition: q?.queuePosition ?? null,
        expectedStart: q?.expectedStart ?? null,
        expectedEnd: q?.expectedEnd ?? null,
        createdAt: r.createdAt.toISOString(),
        confirmedAt: r.confirmedAt?.toISOString() ?? null,
        finishedAt: r.finishedAt?.toISOString() ?? null,
        hasUnseenFailures: unseenIds.has(r.id),
      };
    });
  }

  /** Confirmed, unfinished imports in `confirmed_at` order with their waiting items. */
  private queueEntries(): Promise<QueueEntry[]> {
    return this.prisma.$queryRaw<QueueEntry[]>`
      SELECT p.id::text, p.state::text,
             (SELECT count(*)::int FROM playlist_import_items i WHERE i.import_id = p.id AND i.state = 'waiting') AS waiting
      FROM playlist_imports p
      WHERE p.state IN ('queued', 'running', 'paused')
      ORDER BY p.confirmed_at, p.id`;
  }
}

/** spec 004 FR-038e rule: NFC, trimmed, 1–60 characters; else 422. */
function cleanCategoryName(raw: string): string {
  const name = raw.normalize('NFC').trim();
  if (name.length === 0 || [...name].length > MAX_CATEGORY_NAME) {
    throw validation(`The category name must be 1 to ${MAX_CATEGORY_NAME} characters long.`);
  }
  return name;
}

function auditSource(row: { id: string; sourceKind: 'playlist' | 'channel'; sourceId: string; categoryId: string | null }) {
  return { importId: row.id, sourceKind: row.sourceKind, sourceId: row.sourceId, categoryId: row.categoryId };
}
