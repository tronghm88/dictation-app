import type { Prisma } from '@prisma/client';
import { userScoped } from '../common/db/user-scoped';

/**
 * The lessons of `videoIds` on which the learner has dictation progress (spec 007 FR-032, FR-034):
 * a saved position, or at least one attempt. Two queries for any number of lessons.
 */
export async function dictationStarted(
  db: Pick<Prisma.TransactionClient, 'lessonProgress' | 'practiceSession'>,
  userId: string,
  videoIds: string[],
): Promise<Set<string>> {
  const [positions, sessions] = (await Promise.all([
    userScoped(db.lessonProgress, userId).findMany({ where: { videoId: { in: videoIds } }, select: { videoId: true } }),
    userScoped(db.practiceSession, userId).findMany({
      where: { videoId: { in: videoIds }, attempts: { some: {} } },
      select: { videoId: true },
      distinct: ['videoId'],
    }),
  ])) as Array<Array<{ videoId: string }>>;
  return new Set([...positions!, ...sessions!].map((r) => r.videoId));
}
