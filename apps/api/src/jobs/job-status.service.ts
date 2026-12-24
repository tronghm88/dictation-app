import { Injectable } from '@nestjs/common';
import type { JobStatus, JobType, Prisma, VideoStatus } from '@prisma/client';
import { userScoped } from '../common/db/user-scoped';
import { LASTING_YOUTUBE_CODES } from '../ingest/ingest-payloads';
import { finishIfDone, lockQueue } from '../playlist-imports/playlist-queue';
import { settleQuizState } from '../quiz/quiz-store';
import { releaseQuotaUse } from '../videos/quota.service';

/** The job fields that decide the video's status (data-model.md §2). */
export interface JobState {
  /** spec 006: needed to find the job's playlist item; every caller passes a full job row */
  id?: string;
  userId: string;
  type: JobType;
  refId: string;
  status: JobStatus;
  error: string | null;
}

const VIDEO_STATUS: Record<JobStatus, VideoStatus> = {
  queued: 'queued',
  processing: 'processing',
  done: 'ready',
  failed: 'failed',
};

/** Longest `playlist_import_items.reason` / `playlist_imports.list_error` kept (data-model §2, §3). */
const MAX_REASON = 500;

/**
 * Keeps `videos.status` and `videos.last_error` in step with the video's transcribe job (F-03,
 * NFR-10). Call it inside the same transaction as every job transition.
 * `last_error` keeps the latest job error while the job is retried or failed; it is cleared
 * when the video becomes ready.
 * spec 006 (data-model §5): a playlist item follows its job, and a listing job that fails for
 * good fails its import.
 * spec 007: a `create_quiz` job that fails for good sets the lesson's `quiz_state` only.
 */
@Injectable()
export class JobStatusService {
  async syncVideo(tx: Prisma.TransactionClient, job: JobState): Promise<void> {
    if (job.type === 'list_youtube_source') {
      if (job.status === 'failed') await failListing(tx, job);
      return;
    }
    if (job.type === 'create_quiz') {
      if (job.status === 'failed') await settleQuizState(tx, job.userId, job.refId);
      return;
    }
    // Lesson jobs only: a YouTube link (`transcribe`) or a learner upload (`transcribe_audio`, spec 002 US5).
    // `estimate_level` and `enrich_sentences` (spec 005) never change the lesson's status or quota.
    if (job.type !== 'transcribe' && job.type !== 'transcribe_audio') return;
    // spec 004 research R6: a lesson that fails for good gives its quota slot back (FR-023)
    if (job.status === 'failed') await releaseQuotaUse(tx, job.userId, job.refId);
    await userScoped(tx.video, job.userId).updateMany({
      where: { id: job.refId },
      data: { status: VIDEO_STATUS[job.status], lastError: job.status === 'done' ? null : job.error },
    });
    if (job.type === 'transcribe' && job.id && (job.status === 'done' || job.status === 'failed')) {
      await syncPlaylistItem(tx, { ...job, id: job.id });
    }
  }
}

/**
 * spec 006 research R5: the item of a playlist job that ended. Done → `ready` with the lesson;
 * failed with a lasting code → `left_out` with that code, and its library row is deleted (it never
 * had content, so no learner data is touched); failed with another code → `failed` with the code
 * and message, the row is kept. While the job is queued again or processing, the item stays
 * `processing`. Then a running import with nothing left to do is finished.
 */
async function syncPlaylistItem(tx: Prisma.TransactionClient, job: JobState & { id: string }): Promise<void> {
  const [link] = await tx.$queryRaw<Array<{ itemId: string; errorCode: string | null }>>`
    SELECT playlist_item_id::text AS "itemId", error_code AS "errorCode" FROM jobs
    WHERE id = ${job.id}::uuid AND user_id = ${job.userId}::uuid AND playlist_item_id IS NOT NULL`;
  if (!link) return;
  let updated: Array<{ importId: string }>;
  if (job.status === 'done') {
    updated = await tx.$queryRaw`
      UPDATE playlist_import_items
      SET state = 'ready', video_id = ${job.refId}::uuid, reason_code = NULL, reason = NULL, finished_at = now()
      WHERE id = ${link.itemId}::uuid
      RETURNING import_id::text AS "importId"`;
  } else if (link.errorCode && LASTING_YOUTUBE_CODES.has(link.errorCode)) {
    updated = await tx.$queryRaw`
      UPDATE playlist_import_items
      SET state = 'left_out', video_id = NULL, reason_code = ${link.errorCode}, reason = NULL, finished_at = now()
      WHERE id = ${link.itemId}::uuid
      RETURNING import_id::text AS "importId"`;
    await userScoped(tx.video, job.userId).deleteMany({ where: { id: job.refId, status: 'failed' } });
  } else {
    const reason = job.error ? job.error.slice(0, MAX_REASON) : null;
    updated = await tx.$queryRaw`
      UPDATE playlist_import_items
      SET state = 'failed', video_id = ${job.refId}::uuid, reason_code = ${link.errorCode}, reason = ${reason},
          finished_at = now()
      WHERE id = ${link.itemId}::uuid
      RETURNING import_id::text AS "importId"`;
  }
  const importId = updated[0]?.importId;
  if (!importId) return;
  await lockQueue(tx);
  await finishIfDone(tx, importId);
}

/** spec 006 research R3: a listing job that failed for good → its import is `list_failed`. */
async function failListing(tx: Prisma.TransactionClient, job: JobState): Promise<void> {
  const reason = (job.error ?? 'The list could not be read').slice(0, MAX_REASON);
  await tx.$executeRaw`
    UPDATE playlist_imports SET state = 'list_failed', list_error = ${reason}
    WHERE id = ${job.refId}::uuid AND user_id = ${job.userId}::uuid AND state = 'listing'`;
}
