import { Inject, Injectable } from '@nestjs/common';
import { Prisma, type JobStatus, type JobType } from '@prisma/client';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { activeSegmentWhere } from '../common/db/active-segments';
import { libraryAccountId } from '../common/db/lesson-access';
import { PrismaService } from '../common/db/prisma.service';
import { userScoped } from '../common/db/user-scoped';
import { CLOCK, type Clock } from '../common/time/clock';
import { quotaDayDate } from '../common/time/quota-day';
import { JobStatusService } from './job-status.service';

/**
 * Today's `WORKER_DAILY_JOB_CAP` is used up (spec 004 research R7). `GET /ingest/jobs/next`
 * answers `204` with `X-Daily-Cap-Reached: 1`; nothing was claimed.
 */
export class DailyCapReached extends Error {
  constructor() {
    super("Today's worker job cap is reached");
    this.name = 'DailyCapReached';
  }
}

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

/** At most this many sentences per `enrich_sentences` job; the rest wait for the next job (spec 005 R7). */
export const ENRICH_MAX_SENTENCES = 500;
/** Longest sentence text the `enrich_sentences` payload accepts (ingest `EnrichSentencesPayload`). */
const ENRICH_MAX_TEXT = 1000;

/** Payload of an `enrich_sentences` job (ingest `EnrichSentencesPayload`, spec 005 research R7). */
export interface EnrichSentencesPayload {
  sentences: Array<{ segmentId: string; text: string }>;
}

export interface ClaimingDevice {
  id: string;
  userId: string;
  /** Marked by the operator with `device:share` (spec 003 FR-040, constitution III). */
  isShared: boolean;
  /**
   * Marked by the operator with `device:library` (spec 004 research R11): also claims library
   * account jobs, and may write folder imports to the library.
   */
  servesLibrary: boolean;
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
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /**
   * Claims the oldest queued job of the device owner with `FOR UPDATE SKIP LOCKED`. A shared
   * device (spec 003 FR-040), while SHARED_WORKER_ENABLED is on, claims the oldest queued job of
   * any `active` learner instead (FIFO across accounts, FR-041). Jobs of pending or disabled
   * learners are never claimed; they wait until the account is active again. A device marked
   * `serves_library` (spec 004 research R11) also claims library account jobs, even when
   * SHARED_WORKER_ENABLED is off (same order and locking).
   * If the device already holds a processing job (the worker retried the call after a network
   * error, or restarted), that job is returned again: a device never holds two jobs, and the
   * attempt is not counted twice. `locked_at` is not refreshed, so the reaper still bounds it.
   * A new claim counts toward today's worker cap; when it is full, throws `DailyCapReached`.
   */
  async claim(device: ClaimingDevice, types: JobType[]): Promise<JobRow | null> {
    return this.prisma.$transaction(async (tx) => {
      // One claim at a time per device, so two parallel retries cannot take two jobs.
      await tx.$queryRaw`SELECT id FROM devices WHERE id = ${device.id}::uuid FOR UPDATE`;

      // By device, not by owner: a shared device may hold a job of another learner.
      const held = await tx.job.findFirst({
        where: { deviceId: device.id, status: 'processing', type: { in: types } },
        orderBy: { lockedAt: 'desc' },
      });
      if (held) return toRow(held);

      const shared = device.isShared && this.config.sharedWorker.enabled;
      const owner = shared
        ? Prisma.empty
        : device.servesLibrary
          ? Prisma.sql`AND j.user_id IN (${device.userId}::uuid, ${await libraryAccountId(this.prisma)}::uuid)`
          : Prisma.sql`AND j.user_id = ${device.userId}::uuid`;

      const rows = await tx.$queryRaw<JobRow[]>`
        UPDATE jobs
        SET status = 'processing', locked_at = now(), device_id = ${device.id}::uuid,
            attempts = attempts + 1, updated_at = now()
        WHERE id = (
          SELECT j.id FROM jobs j
          JOIN users u ON u.id = j.user_id AND u.status = 'active'
          WHERE j.status = 'queued' AND j.type = ANY(${types}::job_type[]) ${owner}
          ORDER BY j.created_at, j.id
          FOR UPDATE OF j SKIP LOCKED
          LIMIT 1
        )
        RETURNING id::text, user_id::text AS "userId", type::text, ref_id::text AS "refId",
                  status::text, attempts, error, device_id::text AS "deviceId"`;
      const job = rows[0];
      if (!job) return null;
      // spec 004 research R7: every claim counts toward today's cap (all devices, all accounts,
      // retries too). The conditional upsert is serialised on the day row; no row back = full,
      // and throwing rolls the claim back.
      const day = quotaDayDate(this.clock.now(), this.config.quota.timeZone);
      const counted = await tx.$queryRaw<Array<{ claimed: number }>>`
        INSERT INTO worker_day_counts (day, claimed) VALUES (${day}::date, 1)
        ON CONFLICT (day) DO UPDATE SET claimed = worker_day_counts.claimed + 1
        WHERE worker_day_counts.claimed < ${this.config.worker.dailyJobCap}
        RETURNING claimed`;
      if (counted.length === 0) throw new DailyCapReached();
      await this.status.syncVideo(tx, job);
      return job;
    });
  }

  /**
   * The payload of a claimed `enrich_sentences` job, built now (spec 005 research R7): the
   * lesson's active sentences with `enrich_pending`, in `idx` order, at most 500, as
   * `{segmentId, text}` only (no account data, no word timings). Scoped by the job's account.
   * `null` when nothing is left to do (the caller completes the job). A text longer than the
   * payload allows is left pending and skipped.
   */
  async enrichSentencesPayload(job: JobRow): Promise<EnrichSentencesPayload | null> {
    const rows = await this.prisma.segment.findMany({
      where: { ...activeSegmentWhere, enrichPending: true, video: { id: job.refId, userId: job.userId } },
      orderBy: { idx: 'asc' },
      take: ENRICH_MAX_SENTENCES,
      select: { id: true, text: true },
    });
    const sentences = rows
      .filter((r) => r.text.length >= 1 && r.text.length <= ENRICH_MAX_TEXT)
      .map((r) => ({ segmentId: r.id, text: r.text }));
    return sentences.length > 0 ? { sentences } : null;
  }

  /**
   * A failed attempt of a processing job: back to `queued` while attempts remain and the error
   * is retryable, otherwise `failed`. Attempts were counted at claim time, so a repeated
   * failure report does not count again.
   */
  async recordFailure(
    tx: Prisma.TransactionClient,
    job: JobRow,
    error: string,
    retryable: boolean,
    errorCode: string | null = null,
  ): Promise<JobRow> {
    const status: JobStatus = !retryable || job.attempts >= this.config.defaults.jobs.maxAttempts ? 'failed' : 'queued';
    await userScoped(tx.job, job.userId).updateMany({
      where: { id: job.id, status: 'processing' },
      data: { status, error, errorCode, lockedAt: null, stage: null },
    });
    const next = { ...job, status, error };
    await this.status.syncVideo(tx, next);
    return next;
  }

  /** A processing job finished successfully. */
  async complete(tx: Prisma.TransactionClient, job: JobRow): Promise<void> {
    await userScoped(tx.job, job.userId).updateMany({
      where: { id: job.id, status: 'processing' },
      data: { status: 'done', error: null, errorCode: null, lockedAt: null, stage: null },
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
