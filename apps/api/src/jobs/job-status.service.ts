import { Injectable } from '@nestjs/common';
import type { JobStatus, JobType, Prisma, VideoStatus } from '@prisma/client';
import { userScoped } from '../common/db/user-scoped';
import { releaseQuotaUse } from '../videos/quota.service';

/** The job fields that decide the video's status (data-model.md §2). */
export interface JobState {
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

/**
 * Keeps `videos.status` and `videos.last_error` in step with the video's transcribe job (F-03,
 * NFR-10). Call it inside the same transaction as every job transition.
 * `last_error` keeps the latest job error while the job is retried or failed; it is cleared
 * when the video becomes ready.
 */
@Injectable()
export class JobStatusService {
  async syncVideo(tx: Prisma.TransactionClient, job: JobState): Promise<void> {
    // Lesson jobs only: a YouTube link (`transcribe`) or a learner upload (`transcribe_audio`, spec 002 US5).
    // `estimate_level` and `enrich_sentences` (spec 005) never change the lesson's status or quota.
    if (job.type !== 'transcribe' && job.type !== 'transcribe_audio') return;
    // spec 004 research R6: a lesson that fails for good gives its quota slot back (FR-023)
    if (job.status === 'failed') await releaseQuotaUse(tx, job.userId, job.refId);
    await userScoped(tx.video, job.userId).updateMany({
      where: { id: job.refId },
      data: { status: VIDEO_STATUS[job.status], lastError: job.status === 'done' ? null : job.error },
    });
  }
}
