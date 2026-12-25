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
import { claimNextPlaylistVideo } from '../playlist-imports/playlist-queue';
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

/**
 * Today's `PLAYLIST_DAILY_BUDGET` was used up by a parallel claim (spec 006 research R4). Rolls the
 * claim back; `claim` answers "no job".
 */
class PlaylistBudgetReached extends Error {
  constructor() {
    super("Today's playlist budget is used up");
    this.name = 'PlaylistBudgetReached';
  }
}

/** Job types that contact YouTube; not handed out during a device cool-down (spec 006 research R6). */
const YOUTUBE_JOB_TYPES: ReadonlySet<JobType> = new Set<JobType>(['transcribe', 'list_youtube_source']);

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

/** A claimed row with its playlist item (spec 006); `toRow` drops it. */
type ClaimedRow = JobRow & { playlistItemId: string | null };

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
   *
   * spec 007: `create_quiz` is removed from the requested types while `QUIZ_ENABLED=false`, so a
   * rollback leaves the queued jobs waiting and marks no lesson.
   *
   * spec 006 (research R4, R6):
   * - While the device's YouTube cool-down is active, `transcribe` and `list_youtube_source` are
   *   removed from the requested types.
   * - Playlist jobs (`playlist_item_id` set) come after single jobs, and only a `serves_library`
   *   device gets them or `list_youtube_source` jobs.
   * - When nothing is queued, a `serves_library` device asking for `transcribe` gets the next
   *   playlist video, made in this transaction (`claimNextPlaylistVideo`).
   * - Every claim of a playlist job also counts in `playlist_claimed`, which never passes
   *   `PLAYLIST_DAILY_BUDGET`; a full budget answers "no job" (not the cap header).
   */
  async claim(device: ClaimingDevice, requested: JobType[]): Promise<JobRow | null> {
    try {
      return await this.prisma.$transaction((tx) => this.claimIn(tx, device, requested));
    } catch (err) {
      if (err instanceof PlaylistBudgetReached) return null;
      throw err;
    }
  }

  private async claimIn(tx: Prisma.TransactionClient, device: ClaimingDevice, requested: JobType[]): Promise<JobRow | null> {
    // One claim at a time per device, so two parallel retries cannot take two jobs.
    const [locked] = await tx.$queryRaw<Array<{ cooldownUntil: Date | null }>>`
      SELECT youtube_cooldown_until AS "cooldownUntil" FROM devices WHERE id = ${device.id}::uuid FOR UPDATE`;
    const now = this.clock.now();
    const cooling = !!locked?.cooldownUntil && locked.cooldownUntil > now;
    const types = requested.filter(
      (t) => !(cooling && YOUTUBE_JOB_TYPES.has(t)) && !(t === 'create_quiz' && !this.config.quiz.enabled),
    );
    if (types.length === 0) return null;

    // By device, not by owner: a shared device may hold a job of another learner.
    const held = await tx.job.findFirst({
      where: { deviceId: device.id, status: 'processing', type: { in: types } },
      orderBy: { lockedAt: 'desc' },
    });
    if (held) return toRow(held);

    const libraryId = device.servesLibrary ? await libraryAccountId(this.prisma) : null;
    const shared = device.isShared && this.config.sharedWorker.enabled;
    const owner = shared
      ? Prisma.empty
      : libraryId
        ? Prisma.sql`AND j.user_id IN (${device.userId}::uuid, ${libraryId}::uuid)`
        : Prisma.sql`AND j.user_id = ${device.userId}::uuid`;

    const day = quotaDayDate(now, this.config.quota.timeZone);
    const budget = this.config.playlist.dailyBudget;
    let playlistOpen = false;
    if (libraryId && budget > 0) {
      const [row] = await tx.$queryRaw<Array<{ used: number }>>`
        SELECT playlist_claimed AS used FROM worker_day_counts WHERE day = ${day}::date`;
      playlistOpen = (row?.used ?? 0) < budget;
    }
    // playlist and listing jobs only for a library device; playlist jobs only while budget is left
    const playlistJobs = playlistOpen ? Prisma.empty : Prisma.sql`AND j.playlist_item_id IS NULL`;
    const listingJobs = libraryId ? Prisma.empty : Prisma.sql`AND j.type <> 'list_youtube_source'`;

    const rows = await tx.$queryRaw<ClaimedRow[]>`
      UPDATE jobs
      SET status = 'processing', locked_at = now(), device_id = ${device.id}::uuid,
          attempts = attempts + 1, updated_at = now()
      WHERE id = (
        SELECT j.id FROM jobs j
        JOIN users u ON u.id = j.user_id AND u.status = 'active'
        WHERE j.status = 'queued' AND j.type = ANY(${types}::job_type[]) ${owner} ${playlistJobs} ${listingJobs}
        ORDER BY (j.playlist_item_id IS NOT NULL), j.created_at, j.id
        FOR UPDATE OF j SKIP LOCKED
        LIMIT 1
      )
      RETURNING id::text, user_id::text AS "userId", type::text, ref_id::text AS "refId",
                status::text, attempts, error, device_id::text AS "deviceId",
                playlist_item_id::text AS "playlistItemId"`;
    let job: ClaimedRow | null = rows[0] ?? null;
    // Only a 006 worker (it asks for `list_youtube_source`) reports `youtube_limited` and so starts a
    // cool-down; an older worker gets no playlist video (security review L1, FR-029).
    if (!job && libraryId && playlistOpen && types.includes('transcribe') && types.includes('list_youtube_source')) {
      job = await claimNextPlaylistVideo(tx, device.id, libraryId);
    }
    if (!job) return null;

    // spec 004 research R7: every claim counts toward today's cap (all devices, all accounts,
    // retries too). spec 006 R4: a playlist job also counts toward the playlist budget. The
    // conditional upsert is serialised on the day row; no row back = full, and throwing rolls
    // the claim back.
    const playlist = job.playlistItemId != null;
    const cap = this.config.worker.dailyJobCap; // null = no cap (fast 20261225-121500)
    const counted = await tx.$queryRaw<Array<{ claimed: number }>>`
      INSERT INTO worker_day_counts (day, claimed, playlist_claimed) VALUES (${day}::date, 1, ${playlist ? 1 : 0})
      ON CONFLICT (day) DO UPDATE
      SET claimed = worker_day_counts.claimed + 1,
          playlist_claimed = worker_day_counts.playlist_claimed + ${playlist ? 1 : 0}
      WHERE (${cap}::int IS NULL OR worker_day_counts.claimed < ${cap}::int)
        AND (${!playlist}::boolean OR worker_day_counts.playlist_claimed < ${budget})
      RETURNING claimed`;
    if (counted.length === 0) {
      const [full] = await tx.$queryRaw<Array<{ claimed: number }>>`
        SELECT claimed FROM worker_day_counts WHERE day = ${day}::date`;
      if (!playlist || (cap !== null && (full?.claimed ?? 0) >= cap)) throw new DailyCapReached();
      throw new PlaylistBudgetReached();
    }
    const claimed = toRow(job);
    await this.status.syncVideo(tx, claimed);
    return claimed;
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

  /**
   * The worker gave the job back without a real failure (spec 006 research R2, R6): it was stopped
   * (`worker_stopped`) or YouTube limited the machine (`youtube_limited`). The job goes back to
   * the queue and the attempt of this claim is not counted, so it can never fail for good this way.
   */
  async requeueUncounted(tx: Prisma.TransactionClient, job: JobRow, error: string, errorCode: string): Promise<JobRow> {
    const attempts = Math.max(0, job.attempts - 1);
    await userScoped(tx.job, job.userId).updateMany({
      where: { id: job.id, status: 'processing' },
      data: { status: 'queued', attempts, error, errorCode, lockedAt: null, stage: null },
    });
    const next = { ...job, status: 'queued' as JobStatus, attempts, error };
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
