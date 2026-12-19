import type { Prisma } from '@prisma/client';
import { uuidv7 } from 'uuidv7';
import { userScoped } from '../common/db/user-scoped';

/**
 * Queues the `enrich_sentences` job of a lesson (spec 005 research R7) inside the caller's
 * transaction, unless one is already queued: many saves share one job, because its payload is
 * built at claim time from the rows with `enrich_pending`. A job that is already processing does
 * not count (its payload was built before the new rows existed). The advisory lock serialises two
 * saves of the same lesson, like `estimate_level`. The job belongs to the lesson's owner (the
 * library account); it uses no learner quota and counts toward the worker cap when claimed.
 * Returns the id of the queued job.
 */
export async function queueEnrichJob(tx: Prisma.TransactionClient, ownerId: string, videoId: string): Promise<string> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`enrich_sentences:${videoId}`}))`;
  const jobs = userScoped(tx.job, ownerId);
  const queued = (await jobs.findFirst({
    where: { refId: videoId, type: 'enrich_sentences', status: 'queued' },
    select: { id: true },
  })) as { id: string } | null;
  if (queued) return queued.id;
  const id = uuidv7();
  await jobs.create({ data: { id, type: 'enrich_sentences', refId: videoId } });
  return id;
}
