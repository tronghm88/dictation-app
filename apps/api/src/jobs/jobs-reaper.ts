import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { PrismaService } from '../common/db/prisma.service';
import { JobStatusService } from './job-status.service';
import type { JobRow } from './jobs.service';

export const JOBS_REAPER_INTERVAL = 'jobs-reaper';

/**
 * Stuck-job reaper (research R6, Principle VI, FR-018). Every `jobs.reaperIntervalMin` minutes,
 * jobs in `processing` for more than `jobs.stuckAfterH` hours go back to `queued`, or to
 * `failed` when `attempts >= jobs.maxAttempts`. The error is shown on the video (NFR-10).
 *
 * This is a system task over all users (no learner request), so it is not user-scoped; each
 * video update is scoped by the job's own `user_id`.
 */
@Injectable()
export class JobsReaper implements OnModuleInit {
  private readonly logger = new Logger(JobsReaper.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly status: JobStatusService,
    private readonly scheduler: SchedulerRegistry,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onModuleInit(): void {
    const everyMs = this.config.defaults.jobs.reaperIntervalMin * 60_000;
    const timer = setInterval(() => {
      this.reapStuckJobs().catch((err: unknown) => {
        const e = err instanceof Error ? err : new Error(String(err));
        this.logger.error(`Reaper run failed: ${e.name}: ${e.message}`);
      });
    }, everyMs);
    timer.unref();
    this.scheduler.addInterval(JOBS_REAPER_INTERVAL, timer);
  }

  async reapStuckJobs(): Promise<{ requeued: number; failed: number }> {
    const { stuckAfterH, maxAttempts } = this.config.defaults.jobs;
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<JobRow[]>`
        UPDATE jobs
        SET status = CASE WHEN attempts >= ${maxAttempts} THEN 'failed'::job_status ELSE 'queued'::job_status END,
            error = CASE WHEN attempts >= ${maxAttempts}
              THEN 'Processing timed out after ' || ${stuckAfterH}::text || ' h; no attempts left (' || attempts || ' of ' || ${maxAttempts}::text || ')'
              ELSE 'Processing timed out after ' || ${stuckAfterH}::text || ' h; the job will be retried (attempt ' || attempts || ' of ' || ${maxAttempts}::text || ')'
            END,
            locked_at = NULL, stage = NULL, updated_at = now()
        WHERE status = 'processing' AND locked_at < now() - (${stuckAfterH}::double precision * interval '1 hour')
        RETURNING id::text, user_id::text AS "userId", type::text, ref_id::text AS "refId",
                  status::text, attempts, error, device_id::text AS "deviceId"`;
      for (const job of rows) await this.status.syncVideo(tx, job);
      const failed = rows.filter((j) => j.status === 'failed').length;
      const outcome = { requeued: rows.length - failed, failed };
      if (rows.length > 0) this.logger.warn(`Reaper: ${outcome.requeued} stuck job(s) re-queued, ${outcome.failed} failed`);
      return outcome;
    });
  }
}
