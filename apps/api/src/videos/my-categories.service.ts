import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { uuidv7 } from 'uuidv7';
import { PrismaService } from '../common/db/prisma.service';
import { userScoped } from '../common/db/user-scoped';
import { ProblemException } from '../common/http/problem';

/** `MyCategory` of the public contract. */
export interface MyCategoryDto {
  id: string;
  name: string;
}

/** Most categories one learner can have. */
export const MAX_MY_CATEGORIES = 50;
const MAX_NAME = 60;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SELECT = { id: true, name: true } as const;

const notFound = (what: 'Category' | 'Lesson'): ProblemException =>
  new ProblemException(404, { code: 'not_found', detail: `${what} not found` });
const exists = (): ProblemException =>
  new ProblemException(409, { code: 'category_exists', detail: 'You already have a category with this name.' });

/** Trimmed name, 1–60 characters; else 422. */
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

const isPrismaError = (err: unknown, code: string): boolean =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === code;

/**
 * A learner's own categories (fast 20261226-062710). Every query carries the learner's id
 * (Principle III), so another learner's category or lesson looks like one that does not exist.
 * The name is citext, unique per learner.
 */
@Injectable()
export class MyCategoriesService {
  constructor(private readonly prisma: PrismaService) {}

  list(userId: string): Promise<MyCategoryDto[]> {
    return userScoped(this.prisma.learnerCategory, userId).findMany({
      select: SELECT,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  }

  /** 201; `409 category_exists` / `409 category_limit`. */
  async add(userId: string, rawName: string): Promise<MyCategoryDto> {
    const name = cleanName(rawName);
    try {
      return await this.prisma.$transaction(async (tx) => {
        // serialises parallel adds of one learner, so the limit cannot be passed
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${userId}))`;
        const mine = userScoped(tx.learnerCategory, userId);
        if ((await mine.count()) >= MAX_MY_CATEGORIES) {
          throw new ProblemException(409, {
            code: 'category_limit',
            detail: `You can have at most ${MAX_MY_CATEGORIES} categories.`,
            limit: MAX_MY_CATEGORIES,
          });
        }
        return mine.create({ data: { id: uuidv7(), name }, select: SELECT });
      });
    } catch (err) {
      if (isPrismaError(err, 'P2002')) throw exists();
      throw err;
    }
  }

  /** 200; 404 not own; `409 category_exists`. */
  async rename(userId: string, id: string, rawName: string): Promise<MyCategoryDto> {
    const name = cleanName(rawName);
    if (!UUID.test(id)) throw notFound('Category');
    try {
      const { count } = await userScoped(this.prisma.learnerCategory, userId).updateMany({
        where: { id },
        data: { name },
      });
      if (count === 0) throw notFound('Category');
    } catch (err) {
      if (isPrismaError(err, 'P2002')) throw exists();
      throw err;
    }
    return { id, name };
  }

  /** 204; 404 not own. Its lessons stay: the foreign key clears them (ON DELETE SET NULL). */
  async remove(userId: string, id: string): Promise<void> {
    if (!UUID.test(id)) throw notFound('Category');
    const { count } = await userScoped(this.prisma.learnerCategory, userId).deleteMany({ where: { id } });
    if (count === 0) throw notFound('Category');
  }

  /** Puts an own lesson into an own category, or into none; 404 when either is not own. */
  async assign(userId: string, videoId: string, categoryId: string | null): Promise<void> {
    if (!UUID.test(videoId)) throw notFound('Lesson');
    if (categoryId !== null) {
      const own = await userScoped(this.prisma.learnerCategory, userId).count({ where: { id: categoryId } });
      if (own === 0) throw notFound('Category');
    }
    try {
      const { count } = await userScoped(this.prisma.video, userId).updateMany({
        where: { id: videoId },
        data: { learnerCategoryId: categoryId },
      });
      if (count === 0) throw notFound('Lesson');
    } catch (err) {
      // the category was deleted between the check and the update
      if (isPrismaError(err, 'P2003')) throw notFound('Category');
      throw err;
    }
  }
}
