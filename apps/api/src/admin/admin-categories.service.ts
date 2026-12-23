import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { uuidv7 } from 'uuidv7';
import { auditDetail, AuditService } from '../audit/audit.service';
import { libraryAccountId } from '../common/db/lesson-access';
import { PrismaService } from '../common/db/prisma.service';
import { ProblemException } from '../common/http/problem';

/** `AdminCategory` of the admin contract (spec 004 contracts/admin-api-delta.md). */
export interface AdminCategoryDto {
  id: string;
  name: string;
  position: number;
  /** Library lessons (not removed) that use this category. */
  lessonCount: number;
}

interface Actor {
  adminId: string;
  ip?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_NAME = 60;

const notFound = (): ProblemException => new ProblemException(404, { code: 'not_found', detail: 'Category not found' });
const exists = (): ProblemException =>
  new ProblemException(409, { code: 'category_exists', detail: 'A category with this name already exists.' });

/** Trimmed name, 1–60 characters (data-model §9); else 422. */
function cleanName(raw: string): string {
  const name = raw.trim();
  if (name.length === 0 || [...name].length > MAX_NAME) {
    throw new ProblemException(422, {
      code: 'validation_error',
      detail: `The category name must be 1 to ${MAX_NAME} characters long.`,
    });
  }
  return name;
}

const isUniqueViolation = (err: unknown): boolean =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';

/**
 * Library categories (spec 004 FR-032, research R13). A system table: names and order only. The
 * name is citext UNIQUE, so "business" and "Business" are the same category. Every change writes
 * one audit row.
 */
@Injectable()
export class AdminCategoriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(): Promise<AdminCategoryDto[]> {
    const [rows, counts] = await Promise.all([
      this.prisma.libraryCategory.findMany({ orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] }),
      this.lessonCounts(),
    ]);
    return rows.map((c) => ({ id: c.id, name: c.name, position: c.position, lessonCount: counts.get(c.id) ?? 0 }));
  }

  /** 201; `409 category_exists` (case-insensitive). The new category goes to the end. */
  async add(rawName: string, actor: Actor): Promise<AdminCategoryDto> {
    const name = cleanName(rawName);
    let id: string;
    try {
      id = await this.prisma.$transaction(async (tx) => {
        const last = await tx.libraryCategory.aggregate({ _max: { position: true } });
        const created = await tx.libraryCategory.create({
          data: { id: uuidv7(), name, position: (last._max.position ?? 0) + 1 },
        });
        return created.id;
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw exists();
      throw err;
    }
    await this.audit.record({
      kind: 'category_add',
      outcome: 'success',
      adminId: actor.adminId,
      ip: actor.ip,
      detail: auditDetail.categoryAdd(id, name),
    });
    return this.one(id);
  }

  /** 200; 404 unknown; `409 category_exists` when another category has this name. */
  async rename(id: string, rawName: string, actor: Actor): Promise<AdminCategoryDto> {
    const name = cleanName(rawName);
    const current = UUID.test(id) ? await this.prisma.libraryCategory.findUnique({ where: { id } }) : null;
    if (!current) throw notFound();
    if (current.name !== name) {
      try {
        await this.prisma.libraryCategory.update({ where: { id }, data: { name } });
      } catch (err) {
        if (isUniqueViolation(err)) throw exists();
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025') throw notFound();
        throw err;
      }
      await this.audit.record({
        kind: 'category_rename',
        outcome: 'success',
        adminId: actor.adminId,
        ip: actor.ip,
        detail: auditDetail.categoryRename(id, current.name, name),
      });
    }
    return this.one(id);
  }

  /**
   * Sets the order of all categories in one transaction. `ids` must be exactly the set of existing
   * categories (rows are locked first, so a parallel add or delete cannot slip in) → else `422
   * order_mismatch`.
   */
  async reorder(ids: readonly string[], actor: Actor): Promise<AdminCategoryDto[]> {
    await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id::text AS id FROM library_categories FOR UPDATE`;
      const existing = new Set(rows.map((r) => r.id));
      if (ids.length !== existing.size || new Set(ids).size !== ids.length || ids.some((id) => !existing.has(id))) {
        throw new ProblemException(422, {
          code: 'order_mismatch',
          detail: 'The list must contain every category exactly once. Reload the page.',
        });
      }
      for (const [i, id] of ids.entries()) {
        await tx.libraryCategory.update({ where: { id }, data: { position: i + 1 } });
      }
    });
    await this.audit.record({
      kind: 'category_reorder',
      outcome: 'success',
      adminId: actor.adminId,
      ip: actor.ip,
      detail: auditDetail.categoryReorder(ids),
    });
    return this.list();
  }

  /**
   * Deletes a category no library lesson uses (FR-032) → 204. Used → `409 category_in_use` with
   * `lessonCount`. Removed library lessons do not count: their category (and that of any row no
   * longer owned by the library) is cleared in the same transaction (the foreign key is ON DELETE
   * RESTRICT).
   * spec 006 (FR-020): also refused with `409 category_in_use_by_import` and `importId` while an
   * import that is not finished (`listing`, `awaiting_confirmation`, `queued`, `running`,
   * `paused`) uses the category. Finished imports of this category (`done`, `cancelled`,
   * `list_failed`) stay as history: the foreign key is ON DELETE SET NULL, so their category
   * becomes empty (a database check keeps it set on every import that is not finished).
   */
  async remove(id: string, actor: Actor): Promise<void> {
    if (!UUID.test(id)) throw notFound();
    const libraryId = await libraryAccountId(this.prisma);
    await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id::text AS id FROM library_categories WHERE id = ${id}::uuid FOR UPDATE`;
      if (locked.length === 0) throw notFound();
      const lessonCount = await tx.video.count({ where: { userId: libraryId, categoryId: id, removedAt: null } });
      if (lessonCount > 0) {
        throw new ProblemException(409, {
          code: 'category_in_use',
          detail: `${lessonCount} lessons use this category. Move them first.`,
          lessonCount,
        });
      }
      const [unfinished] = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id::text FROM playlist_imports
        WHERE category_id = ${id}::uuid AND state IN ('listing', 'awaiting_confirmation', 'queued', 'running', 'paused')
        ORDER BY created_at LIMIT 1`;
      if (unfinished) {
        throw new ProblemException(409, {
          code: 'category_in_use_by_import',
          detail: 'A playlist import that is not finished uses this category.',
          importId: unfinished.id,
        });
      }
      // removed library lessons (and any row no longer in the library) must not block the delete
      await tx.video.updateMany({
        where: { categoryId: id, NOT: { userId: libraryId, removedAt: null } },
        data: { categoryId: null },
      });
      await tx.libraryCategory.delete({ where: { id } });
    });
    await this.audit.record({
      kind: 'category_remove',
      outcome: 'success',
      adminId: actor.adminId,
      ip: actor.ip,
      detail: auditDetail.categoryRemove(id),
    });
  }

  private async one(id: string): Promise<AdminCategoryDto> {
    const [c, counts] = await Promise.all([
      this.prisma.libraryCategory.findUnique({ where: { id } }),
      this.lessonCounts(id),
    ]);
    if (!c) throw notFound();
    return { id: c.id, name: c.name, position: c.position, lessonCount: counts.get(c.id) ?? 0 };
  }

  /** Library lessons (not removed) per category. Only library rows have a category (FR-038). */
  private async lessonCounts(categoryId?: string): Promise<Map<string, number>> {
    const libraryId = await libraryAccountId(this.prisma);
    const rows = await this.prisma.video.groupBy({
      by: ['categoryId'],
      where: { userId: libraryId, categoryId: categoryId ?? { not: null }, removedAt: null },
      _count: { _all: true },
    });
    return new Map(rows.filter((r) => r.categoryId !== null).map((r) => [r.categoryId as string, r._count._all]));
  }
}
