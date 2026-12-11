import { Inject, Injectable } from '@nestjs/common';
import type { JobStatus, JobType, Prisma } from '@prisma/client';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { PrismaService } from '../common/db/prisma.service';
import { userScoped } from '../common/db/user-scoped';
import { JobStatusService } from './job-status.service';

export interface JobRow {
  id: string;
  userId: string;
  type: JobType;
  refId: string;
  status: JobStatus;
  attempts: number;
  error: string | null;
  deviceId: string | null;
}

export interface ClaimingDevice {
  id: string;
  userId: string;
}

/**
 * Job queue in Postgres (AD-03, research R6). Transitions:
 * queued → processing (claim, attempts + 1) → done | queued (retry) | failed (no retry left).
 * Every transition also updates the video (JobStatusService).
 */
@Injectable()
export class JobsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly status: JobStatusService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /**
   * Claims the oldest queued job of the device owner with `FOR UPDATE SKIP LOCKED`.
   * If the device already holds a processing job (the worker retried the call after a network
   * error, or restarted), that job is returned again: a device never holds two jobs, and the
   * attempt is not counted twice. `locked_at` is not refreshed, so the reaper still bounds it.
   */
  async claim(device: ClaimingDevice, types: JobType[]): Promise<JobRow | null> {
    return this.prisma.$transaction(async (tx) => {
      // One claim at a time per device, so two parallel retries cannot take two jobs.
      await tx.$queryRaw`SELECT id FROM devices WHERE id = ${device.id}::uuid FOR UPDATE`;

      const held = await userScoped(tx.job, device.userId).findFirst({
        where: { deviceId: device.id, status: 'processing', type: { in: types } },
        orderBy: { lockedAt: 'desc' },
      });
      if (held) return toRow(held);

      const rows = await tx.$queryRaw<JobRow[]>`
        UPDATE jobs
        SET status = 'processing', locked_at = now(), device_id = ${device.id}::uuid,
            attempts = attempts + 1, updated_at = now()
        WHERE id = (
          SELECT id FROM jobs
          WHERE user_id = ${device.userId}::uuid AND status = 'queued' AND type = ANY(${types}::job_type[])
          ORDER BY created_at
          FOR UPDATE SKIP LOCKED
          LIMIT 1
        )
        RETURNING id::text, user_id::text AS "userId", type::text, ref_id::text AS "refId",
                  status::text, attempts, error, device_id::text AS "deviceId"`;
      const job = rows[0];
      if (!job) return null;
      await this.status.syncVideo(tx, job);
      return job;
    });
  }

  /**
   * A failed attempt of a processing job: back to `queued` while attempts remain and the error
   * is retryable, otherwise `failed`. Attempts were counted at claim time, so a repeated
   * failure report does not count again.
   */
  async recordFailure(tx: Prisma.TransactionClient, job: JobRow, error: string, retryable: boolean): Promise<JobRow> {
    const status: JobStatus = !retryable || job.attempts >= this.config.defaults.jobs.maxAttempts ? 'failed' : 'queued';
    await userScoped(tx.job, job.userId).updateMany({
      where: { id: job.id, status: 'processing' },
      data: { status, error, lockedAt: null },
    });
    const next = { ...job, status, error };
    await this.status.syncVideo(tx, next);
    return next;
  }

  /** A processing job finished successfully. */
  async complete(tx: Prisma.TransactionClient, job: JobRow): Promise<void> {
    await userScoped(tx.job, job.userId).updateMany({
      where: { id: job.id, status: 'processing' },
      data: { status: 'done', error: null, lockedAt: null },
    });
    await this.status.syncVideo(tx, { ...job, status: 'done', error: null });
  }
}

function toRow(j: JobRow): JobRow {
  return {
    id: j.id,
    userId: j.userId,
    type: j.type,
    refId: j.refId,
    status: j.status,
    attempts: j.attempts,
    error: j.error,
    deviceId: j.deviceId,
  };
}
