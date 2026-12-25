/**
 * Who may read a lesson (spec 004 research R2). One rule for every read of a lesson or its
 * sentences, so a missed path shows up as a 404 in the isolation tests rather than a leak:
 *
 *   removed_at IS NULL AND (
 *        user_id = :me                                        -- own lessons
 *     OR (user_id = :library AND :libraryOn AND :myAccess)    -- library lessons
 *     OR (user_id = :library AND moved_from_user_id = :me)    -- lessons moved from me (FR-009a)
 *   )
 *
 * Writes that change lesson content (correct a sentence, delete, suggest) keep `userScoped(...)`
 * = own lessons only. Practice data (sessions, progress, attempts, notebook) always carries the
 * learner's own `user_id`, so readers of one library lesson never share learning data.
 */
import { Prisma, type PrismaClient } from '@prisma/client';
import type { AppConfig } from '../config/config';
import { requireUserId } from './user-scoped';

/** Email of the system library account inserted by the migration `master_library` (research R1). */
export const LIBRARY_ACCOUNT_EMAIL = 'library@system.invalid';

export interface Viewer {
  userId: string;
  /**
   * `users.library_access` of a learner, or the moderator role (spec 005 R1, FR-006); read on
   * every request (access changes apply at once, SC-007).
   */
  libraryAccess: boolean;
  /** spec 005 R1: `kind = learner AND status = active AND role = moderator`, read on every request (FR-003). */
  isModerator: boolean;
  /** Id of the library account. */
  libraryId: string;
}

type UserReader = Pick<PrismaClient, 'user'>;

const libraryIds = new WeakMap<object, Promise<string>>();

/** Id of the library account; read once per Prisma client, then cached (the row never changes). */
export function libraryAccountId(prisma: UserReader): Promise<string> {
  let id = libraryIds.get(prisma);
  if (!id) {
    id = prisma.user.findFirst({ where: { kind: 'library' }, select: { id: true } }).then((row) => {
      if (!row) throw new Error('The library account is missing: apply the database migrations');
      return row.id;
    });
    // a failed read is not cached
    id.catch(() => libraryIds.delete(prisma));
    libraryIds.set(prisma, id);
  }
  return id;
}

/**
 * The reading learner: one indexed row (plus the cached library id). Spec 005 R1: the moderator
 * role counts only for an active learner, and it includes library access.
 */
export async function loadViewer(prisma: UserReader, userId: string): Promise<Viewer> {
  const id = requireUserId(userId);
  const [user, libraryId] = await Promise.all([
    prisma.user.findUnique({
      where: { id },
      select: { kind: true, status: true, libraryAccess: true, role: true },
    }),
    libraryAccountId(prisma),
  ]);
  const learner = user?.kind === 'learner';
  const isModerator = learner && user.status === 'active' && user.role === 'moderator';
  return { userId: id, libraryAccess: learner && (user.libraryAccess || isModerator), isModerator, libraryId };
}

type LibrarySwitch = Pick<AppConfig, 'library'>;

/** Prisma `where` for the lessons `viewer` may read. */
export function readableVideoWhere(viewer: Viewer, config: LibrarySwitch): Prisma.VideoWhereInput {
  const me = requireUserId(viewer.userId);
  const readable: Prisma.VideoWhereInput[] = [{ userId: me }];
  if (config.library.enabled && viewer.libraryAccess) readable.push({ userId: viewer.libraryId });
  readable.push({ userId: viewer.libraryId, movedFromUserId: me });
  return { removedAt: null, OR: readable };
}

const SQL_ALIAS = /^[a-z_][a-z0-9_]*$/i;

/** The same rule as a raw SQL condition on the `videos` table aliased `alias` (default `v`). */
export function readableVideoSql(viewer: Viewer, config: LibrarySwitch, alias = 'v'): Prisma.Sql {
  if (!SQL_ALIAS.test(alias)) throw new Error('Invalid SQL alias');
  const a = Prisma.raw(alias);
  const me = requireUserId(viewer.userId);
  const libraryOpen = config.library.enabled && viewer.libraryAccess;
  return Prisma.sql`(${a}.removed_at IS NULL AND (
    ${a}.user_id = ${me}::uuid
    OR (${a}.user_id = ${viewer.libraryId}::uuid AND ${libraryOpen})
    OR (${a}.user_id = ${viewer.libraryId}::uuid AND ${a}.moved_from_user_id = ${me}::uuid)
  ))`;
}
