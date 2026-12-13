import { Inject, Injectable } from '@nestjs/common';
import type { JobType, Prisma } from '@prisma/client';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { libraryAccountId } from '../common/db/lesson-access';
import { PrismaService } from '../common/db/prisma.service';
import { userScoped } from '../common/db/user-scoped';
import { ProblemException } from '../common/http/problem';
import { validateBody } from '../common/http/validate';
import { type ClaimingDevice, type JobRow, JobsService } from '../jobs/jobs.service';
import {
  checkTranscribeResult,
  FINAL_FAIL_CODES,
  INGEST_SCHEMAS,
  type JobFailIn,
  type JobStageIn,
  type JobsNextRequestIn,
  type ResultIssue,
  type TranscribeResultIn,
} from './ingest-payloads';
import {
  checkLevelEstimate,
  computeLevelMetrics,
  type LevelEstimateSettings,
  type LevelMetricsIn,
  levelEstimateSettings,
  splitLevelEstimate,
  storeLevelEstimate,
} from './level-estimate-check';
import { storeLessonData } from './store-lesson-data';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A result can hold up to 5 000 segments and 20 000 vocabulary items (ingest schema). */
const RESULT_TX_TIMEOUT_MS = 60_000;

export interface JobEnvelope {
  jobId: string;
  type: JobType;
  attempt: number;
  payload:
    | {
        youtubeId: string;
        config: Record<string, unknown>;
        limits: { maxDurationS: number };
        levelEstimate: LevelEstimateSettings;
      }
    | EstimateLevelPayload;
}

/** Payload of an `estimate_level` job (ingest `EstimateLevelPayload`, spec 004 research R12). */
export interface EstimateLevelPayload {
  sentences: string[];
  metrics: LevelMetricsIn;
  levelEstimate: { runs: number; maxWords: number };
}

/** `POST /ingest/jobs/{id}/result` of an `estimate_level` job: `{ levelEstimate }` only. */
const ESTIMATE_LEVEL_RESULT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['levelEstimate'],
  properties: { levelEstimate: {} },
} as const;

/**
 * Worker job calls (contracts/ingest-api.md). All three are safe to repeat, because the worker
 * retries POSTs after network errors: `next` returns the job the device already holds,
 * `result` for a job this device already finished is a no-op, and `fail` for a job this device
 * already gave back is a no-op (attempts are counted at claim time only).
 */
@Injectable()
export class IngestService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jobs: JobsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async next(device: ClaimingDevice, body: unknown): Promise<JobEnvelope | null> {
    const { types } = validateBody<JobsNextRequestIn>(INGEST_SCHEMAS.JobsNextRequest, body, 422);
    const job = await this.jobs.claim(device, types);
    if (!job) return null;
    if (job.type === 'estimate_level') {
      return { jobId: job.id, type: job.type, attempt: job.attempts, payload: await this.estimateLevelPayload(job) };
    }
    const video = await userScoped(this.prisma.video, job.userId).findFirst({
      where: { id: job.refId },
      select: { youtubeId: true },
    });
    if (!video) throw new Error(`Job ${job.id} refers to a missing video`);
    // Only YouTube lessons have transcribe jobs (spec 002 data-model §1); audio rows have no youtubeId.
    if (video.youtubeId === null) throw new Error(`Job ${job.id} refers to a lesson without a YouTube id`);
    const { segmentation, asr } = this.config.defaults;
    return {
      jobId: job.id,
      type: job.type,
      attempt: job.attempts,
      payload: {
        youtubeId: video.youtubeId,
        config: { segmentation, asr },
        limits: await this.limitsFor(job),
        levelEstimate: levelEstimateSettings(this.config),
      },
    };
  }

  /**
   * spec 004 research R12 (FR-044): the lesson's current sentence texts and the numbers the api
   * measures from the stored words and sentences, so the worker only asks the model.
   */
  private async estimateLevelPayload(job: JobRow): Promise<EstimateLevelPayload> {
    // scoped by the job's account (Principle III); `userScoped` does not keep nested select types
    const video = await this.prisma.video.findFirst({
      where: { id: job.refId, userId: job.userId },
      select: {
        words: { select: { data: true } },
        segments: {
          orderBy: { idx: 'asc' },
          select: { text: true, editedText: true, wordFrom: true, wordTo: true, lowConfidenceWordIdx: true },
        },
      },
    });
    if (!video) throw new Error(`Job ${job.id} refers to a missing video`);
    const data = video.words?.data;
    const words = Array.isArray(data) ? (data as unknown as Array<{ start: number; end: number }>) : [];
    const { runs, maxWords } = levelEstimateSettings(this.config);
    return {
      sentences: video.segments.map((s) => s.editedText ?? s.text),
      metrics: computeLevelMetrics(video.segments, words),
      levelEstimate: { runs, maxWords },
    };
  }

  /** spec 004 research R9: learner YouTube jobs `YOUTUBE_MAX_DURATION_MIN`, library jobs `LIBRARY_MAX_DURATION_MIN`. */
  private async limitsFor(job: JobRow): Promise<{ maxDurationS: number }> {
    const library = job.userId === (await libraryAccountId(this.prisma));
    const { youtubeMaxDurationMin, libraryMaxDurationMin } = this.config.limits;
    return { maxDurationS: (library ? libraryMaxDurationMin : youtubeMaxDurationMin) * 60 };
  }

  /**
   * The worker's current step (spec 004 research R8), shown to the learner. Only the device that
   * holds the job may set it (`409 job_not_held`); a job that is no longer processing → 409.
   */
  async stage(device: ClaimingDevice, jobId: string, body: unknown): Promise<void> {
    const { stage } = validateBody<JobStageIn>(INGEST_SCHEMAS.JobStageRequest, body, 422);
    await this.prisma.$transaction(async (tx) => {
      const job = await this.lockJob(tx, device, jobId);
      if (job.status !== 'processing') throw notProcessing();
      await userScoped(tx.job, job.userId).updateMany({ where: { id: job.id, status: 'processing' }, data: { stage } });
    });
  }

  /**
   * Stores a transcribe result. Invalid data → 422, and the attempt counts as failed (job goes
   * back to `queued`, or `failed` when no attempts are left).
   */
  async result(device: ClaimingDevice, jobId: string, body: unknown): Promise<void> {
    if ((await this.jobType(device, jobId)) === 'estimate_level') return this.estimateLevelResult(device, jobId, body);
    // spec 004 research R12: the estimate is checked on its own; an invalid one never rejects the lesson
    const { rest, levelEstimate } = splitLevelEstimate(body);
    let data: TranscribeResultIn | undefined;
    let invalid: ProblemException | undefined;
    try {
      data = validateBody<TranscribeResultIn>(INGEST_SCHEMAS.TranscribeResult, rest, 422);
      const issues = checkTranscribeResult(data);
      if (issues.length) invalid = resultProblem(issues);
    } catch (err) {
      if (!(err instanceof ProblemException)) throw err;
      invalid = err;
    }

    await this.prisma.$transaction(
      async (tx) => {
        const job = await this.lockJob(tx, device, jobId);
        if (invalid) {
          if (job.status === 'processing') {
            await this.jobs.recordFailure(tx, job, `Result rejected by the api: ${summary(invalid)}`, true);
          }
          return;
        }
        if (job.status === 'done') return; // repeated call: already stored
        if (job.status !== 'processing') throw notProcessing();
        await this.storeResult(tx, job, data!, levelEstimate);
        await this.jobs.complete(tx, job);
      },
      { timeout: RESULT_TX_TIMEOUT_MS },
    );
    if (invalid) throw invalid;
  }

  /** The type of a job this device may see, or null (the normal path then answers 404). */
  private async jobType(device: ClaimingDevice, jobId: string): Promise<JobType | null> {
    if (!UUID.test(jobId)) return null;
    const rows = await this.prisma.$queryRaw<Array<{ type: JobType }>>`
      SELECT type::text FROM jobs
      WHERE id = ${jobId}::uuid AND (device_id = ${device.id}::uuid OR user_id = ${device.userId}::uuid)`;
    return rows[0]?.type ?? null;
  }

  /**
   * Result of an `estimate_level` job (spec 004 FR-044): `{ levelEstimate }` only. The estimate is
   * re-checked against the lesson's current sentences; an invalid one is dropped and the job is
   * still done (FR-040). A body of another shape → 422 and the attempt counts as failed.
   */
  private async estimateLevelResult(device: ClaimingDevice, jobId: string, body: unknown): Promise<void> {
    let invalid: ProblemException | undefined;
    try {
      validateBody(ESTIMATE_LEVEL_RESULT_SCHEMA, body, 422);
    } catch (err) {
      if (!(err instanceof ProblemException)) throw err;
      invalid = err;
    }
    await this.prisma.$transaction(async (tx) => {
      const job = await this.lockJob(tx, device, jobId);
      if (invalid) {
        if (job.status === 'processing') {
          await this.jobs.recordFailure(tx, job, `Result rejected by the api: ${summary(invalid)}`, true);
        }
        return;
      }
      if (job.status === 'done') return; // repeated call: already stored
      if (job.status !== 'processing') throw notProcessing();
      // the lesson may have been removed or returned to its learner meanwhile: then nothing is stored
      const segments = await tx.segment.findMany({
        where: { video: { id: job.refId, userId: job.userId } },
        select: { text: true, editedText: true },
      });
      const estimate = checkLevelEstimate(
        (body as { levelEstimate: unknown }).levelEstimate,
        segments.map((s) => s.editedText ?? s.text),
      );
      if (estimate && segments.length > 0) await storeLevelEstimate(tx, job.userId, job.refId, estimate);
      await this.jobs.complete(tx, job);
    });
    if (invalid) throw invalid;
  }

  async fail(device: ClaimingDevice, jobId: string, body: unknown): Promise<void> {
    const { error, retryable, code } = validateBody<JobFailIn>(INGEST_SCHEMAS.JobFail, body, 422);
    // spec 004 research R6: final codes skip the retries; the final failure releases the quota use
    const final = code !== undefined && FINAL_FAIL_CODES.has(code);
    await this.prisma.$transaction(async (tx) => {
      const job = await this.lockJob(tx, device, jobId);
      if (job.status === 'processing') {
        await this.jobs.recordFailure(tx, job, error, retryable && !final, code ?? null);
        return;
      }
      // repeated call after the job was already given back by this device: nothing to do
      if (job.status === 'queued' || job.status === 'failed') return;
      throw notProcessing();
    });
  }

  /**
   * Locks the job row. A job is visible to a device when the device holds it (a shared device may
   * hold another learner's job, spec 003 FR-040) or when it belongs to the device owner.
   * 404 otherwise; 409 when another device holds it. Writes always go to `job.userId`.
   */
  private async lockJob(tx: Prisma.TransactionClient, device: ClaimingDevice, jobId: string): Promise<JobRow> {
    const notFound = new ProblemException(404, { code: 'job_not_found', detail: 'Job not found' });
    if (!UUID.test(jobId)) throw notFound;
    const rows = await tx.$queryRaw<JobRow[]>`
      SELECT id::text, user_id::text AS "userId", type::text, ref_id::text AS "refId", status::text,
             attempts, error, device_id::text AS "deviceId"
      FROM jobs
      WHERE id = ${jobId}::uuid AND (device_id = ${device.id}::uuid OR user_id = ${device.userId}::uuid)
      FOR UPDATE`;
    const job = rows[0];
    if (!job) throw notFound;
    if (job.deviceId !== device.id) {
      throw new ProblemException(409, { code: 'job_not_held', detail: 'This job is not held by this device' });
    }
    return job;
  }

  /**
   * Upsert by (user_id, youtube_id) in one transaction (Principle VI): the video row is updated,
   * then the lesson content is stored with the shared `storeLessonData` (words, segments by
   * `idx` keeping `edited_text` of unchanged text, vocabulary re-checked and replaced).
   */
  private async storeResult(
    tx: Prisma.TransactionClient,
    job: JobRow,
    r: TranscribeResultIn,
    levelEstimate?: unknown,
  ): Promise<void> {
    const videos = userScoped(tx.video, job.userId);
    const video = await videos.findFirst({ where: { id: job.refId }, select: { id: true } });
    if (!video) throw new ProblemException(409, { code: 'video_missing', detail: 'The video of this job no longer exists' });

    await videos.updateMany({
      where: { id: video.id },
      data: { title: r.title ?? null, durationS: r.durationS, pipelineVersion: r.pipelineVersion },
    });
    await storeLessonData(tx, job.userId, video.id, r);
    // spec 004 research R12: re-checked against the sentences just stored; invalid → no estimate
    const estimate = checkLevelEstimate(
      levelEstimate,
      r.segments.map((s) => s.text),
    );
    if (estimate) await storeLevelEstimate(tx, job.userId, video.id, estimate);
  }
}

function notProcessing(): ProblemException {
  return new ProblemException(409, { code: 'job_not_processing', detail: 'This job is not being processed' });
}

function resultProblem(issues: ResultIssue[]): ProblemException {
  return new ProblemException(422, { code: 'validation_error', title: 'Invalid request body', errors: issues });
}

/** Short reason for `jobs.error` / `videos.last_error`: paths and messages only, never values. */
function summary(problem: ProblemException): string {
  const errors = (problem.problem.errors as ResultIssue[] | undefined) ?? [];
  const first = errors
    .slice(0, 3)
    .map((e) => `${e.path} ${e.message}`)
    .join('; ');
  const more = errors.length > 3 ? ` (+${errors.length - 3} more)` : '';
  return (first || 'invalid result') + more;
}
