import type { Prisma } from '@prisma/client';
import { uuidv7 } from 'uuidv7';

/**
 * The library category with this name, created at the end of the list when there is none (folder
 * import with `--category`, fast 20261216-212457). The name is citext UNIQUE, so letter case does
 * not matter; `ON CONFLICT DO NOTHING` keeps the caller's transaction usable when a parallel
 * request creates the same category.
 */
export async function findOrCreateCategory(
  tx: Prisma.TransactionClient,
  name: string,
): Promise<{ id: string; created: boolean }> {
  const existing = await tx.libraryCategory.findUnique({ where: { name }, select: { id: true } });
  if (existing) return { id: existing.id, created: false };
  const last = await tx.libraryCategory.aggregate({ _max: { position: true } });
  const id = uuidv7();
  const { count } = await tx.libraryCategory.createMany({
    data: [{ id, name, position: (last._max.position ?? 0) + 1 }],
    skipDuplicates: true,
  });
  if (count === 1) return { id, created: true };
  const winner = await tx.libraryCategory.findUniqueOrThrow({ where: { name }, select: { id: true } });
  return { id: winner.id, created: false };
}
