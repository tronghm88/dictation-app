import { Inject, Injectable, Logger } from '@nestjs/common';
import type { JobType, Prisma } from '@prisma/client';
import { AUDIO_STORE, type AudioStore, jobAudioKey, PLAYBACK_CONTENT_TYPE } from '../audio/audio-store';
import { storeCall } from '../audio/store-call';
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
/** Lifetime of the presigned GET of a learner's original upload in a job payload (data-model §3). */
const UPLOAD_GET_TTL_S = 3600;

type JobLimits = { maxDurationS: number };

/** `transcribe` (YouTube) payload. */
export interface TranscribePayload {
  youtubeId: string;
  config: Record<string, unknown>;
  limits: JobLimits;
  levelEstimate: LevelEstimateSettings;
}

/**
 * `transcribe_audio` payload (learner upload, spec 002 US5). `audioUrl` is a presigned GET: a
 * bearer credential until it expires, never logged. No account data (spec 003 FR-042).
 */
export interface TranscribeAudioPayload {
  audioUrl: string;
  sha256: string;
  title: string;
  config: Record<string, unknown>;
  limits: JobLimits;
  levelEstimate: LevelEstimateSettings;
}

export interface JobEnvelope {
  jobId: string;
  type: JobType;
  attempt: number;
  payload: TranscribePayload | TranscribeAudioPayload | EstimateLevelPayload;
}

/** `POST /ingest/jobs/{id}/audio-upload-url`: presigned PUT of the playback M4A (a bearer credential). */
export interface JobAudioUploadUrl {
  url: string;
  key: string;
  expiresIn: number;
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
  private readonly logger = new Logger(IngestService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jobs: JobsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AUDIO_STORE) private readonly store: AudioStore,
  ) {}

  async next(device: ClaimingDevice, body: unknown): Promise<JobEnvelope | null> {
    const { types } = validateBody<JobsNextRequestIn>(INGEST_SCHEMAS.JobsNextRequest, body, 422);
    const job = await this.jobs.claim(device, types);
    if (!job) return null;
    if (job.type === 'transcribe_audio') return this.audioEnvelope(job);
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

  /**
   * spec 004 research R9: learner YouTube jobs `YOUTUBE_MAX_DURATION_MIN`, learner uploads
   * `LEARNER_AUDIO_MAX_DURATION_MIN`, library jobs `LIBRARY_MAX_DURATION_MIN`.
   */
  private async limitsFor(job: JobRow): Promise<JobLimits> {
    const library = job.userId === (await libraryAccountId(this.prisma));
    const { youtubeMaxDurationMin, learnerAudioMaxDurationMin, libraryMaxDurationMin } = this.config.limits;
    const learnerMin = job.type === 'transcribe_audio' ? learnerAudioMaxDurationMin : youtubeMaxDurationMin;
    return { maxDurationS: (library ? libraryMaxDurationMin : learnerMin) * 60 };
  }

  /**
   * Envelope of a `transcribe_audio` job (spec 004 data-model §3): a presigned GET (1 h) of the
   * learner's original upload, its fingerprint and title, the server settings and the learner
   * length limit. No account data.
   */
  private async audioEnvelope(job: JobRow): Promise<JobEnvelope> {
    const video = await userScoped(this.prisma.video, job.userId).findFirst({
      where: { id: job.refId },
      select: { uploadKey: true, audioSha256: true, title: true },
    });
    if (!video) throw new Error(`Job ${job.id} refers to a missing video`);
    const { uploadKey, audioSha256 } = video;
    if (uploadKey === null || audioSha256 === null) {
      throw new Error(`Job ${job.id} refers to a lesson without an uploaded original`);
    }
    const link = await storeCall(() => this.store.presignGet(uploadKey, UPLOAD_GET_TTL_S));
    const { segmentation, asr } = this.config.defaults;
    return {
      jobId: job.id,
      type: job.type,
      attempt: job.attempts,
      payload: {
        audioUrl: link.url,
        sha256: audioSha256,
        title: video.title ?? 'Audio',
        config: { segmentation, asr },
        limits: await this.limitsFor(job),
        levelEstimate: levelEstimateSettings(this.config),
      },
    };
  }

  /**
   * Presigned PUT for the playback M4A of a `transcribe_audio` job under the key
   * `audio/{jobId}.m4a` (spec 004 contracts/ingest-api-delta.md). The key depends only on the job
   * (security review M2): a repeated call gives the same key, so a device can store at most one
   * object per job. Only the device that holds the processing job gets one (`409 job_not_held`,
   * `409 job_not_processing`); other job types → `409 not_audio_job`.
   */
  async audioUploadUrl(device: ClaimingDevice, jobId: string): Promise<JobAudioUploadUrl> {
    const job = await this.prisma.$transaction(async (tx) => {
      const held = await this.lockJob(tx, device, jobId);
      if (held.status !== 'processing') throw notProcessing();
      if (held.type !== 'transcribe_audio') {
        throw new ProblemException(409, { code: 'not_audio_job', detail: 'This job has no audio file to upload' });
      }
      return held;
    });
    const { maxBytes, uploadUrlTtlS } = this.config.defaults.audio;
    const key = jobAudioKey(job.id);
    const put = await storeCall(() => this.store.presignPut(key, PLAYBACK_CONTENT_TYPE, maxBytes, uploadUrlTtlS));
    return { url: put.url, key, expiresIn: uploadUrlTtlS };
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
    // transcribe_audio (spec 002 US5): the playback file must be in the store before the lesson is stored
    let playback: PlaybackFile | undefined;
    const audioVideoId = invalid ? null : await this.audioJobVideoId(device, jobId);
    if (audioVideoId) {
      const checked = await this.checkPlayback(data!, jobId, audioVideoId);
      if (checked instanceof ProblemException) invalid = checked;
      else playback = checked;
    }

    const outcome = await this.prisma.$transaction(
      async (tx): Promise<{ job: JobRow; ended: JobRow['status'] } | null> => {
        const job = await this.lockJob(tx, device, jobId);
        if (invalid) {
          if (job.status !== 'processing') return null;
          const next = await this.jobs.recordFailure(tx, job, `Result rejected by the api: ${summary(invalid)}`, true);
          return { job, ended: next.status };
        }
        if (job.status === 'done') return null; // repeated call: already stored
        if (job.status !== 'processing') throw notProcessing();
        if (job.type === 'transcribe_audio') {
          if (!playback) throw new Error(`Job ${job.id}: the playback file was not checked`);
          await this.storeAudioResult(tx, job, data!, playback, levelEstimate);
        } else {
          await this.storeResult(tx, job, data!, levelEstimate);
        }
        await this.jobs.complete(tx, job);
        return { job, ended: 'done' };
      },
      { timeout: RESULT_TX_TIMEOUT_MS },
    );
    if (outcome && outcome.job.type === 'transcribe_audio' && outcome.ended !== 'queued') {
      // ready: the playback copy replaces the original; failed for good: nothing needs it any more
      await this.deleteOriginal(outcome.job);
    }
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
    const ended = await this.prisma.$transaction(async (tx): Promise<JobRow | null> => {
      const job = await this.lockJob(tx, device, jobId);
      if (job.status === 'processing') return this.jobs.recordFailure(tx, job, error, retryable && !final, code ?? null);
      // repeated call after the job was already given back by this device: nothing to do
      if (job.status === 'queued' || job.status === 'failed') return null;
      throw notProcessing();
    });
    // spec 002 US5: a learner upload that failed for good keeps no original in the store
    if (ended && ended.type === 'transcribe_audio' && ended.status === 'failed') await this.deleteOriginal(ended);
  }

  /**
   * The lesson id of a `transcribe_audio` job that `device` holds and that is processing, else
   * null. Checked before any store call (security review L3): a device that does not hold the
   * job causes no store call; `lockJob` then answers 404 / 409, and a repeated result of a done
   * job is a no-op there.
   */
  private async audioJobVideoId(device: ClaimingDevice, jobId: string): Promise<string | null> {
    if (!UUID.test(jobId)) return null;
    const job = await this.prisma.job.findFirst({
      where: { id: jobId, deviceId: device.id, status: 'processing', type: 'transcribe_audio' },
      select: { refId: true },
    });
    return job?.refId ?? null;
  }

  /**
   * The playback file of a `transcribe_audio` result (spec 004 research R10): `audioKey` is
   * required and must be exactly `jobAudioKey(jobId)`, the key `audio-upload-url` gave for this
   * job (security review follow-up: no other object can be attached to the lesson). The object
   * must exist as `audio/mp4`, be used by no other lesson and be at most `audio.maxBytes` (a too
   * large object is deleted). A refusal is returned as a 422 problem and counts as a failed
   * attempt; a store that cannot be reached → 502 and nothing changes.
   */
  private async checkPlayback(
    r: TranscribeResultIn,
    jobId: string,
    videoId: string,
  ): Promise<PlaybackFile | ProblemException> {
    const key = r.audioKey;
    if (!key) return resultProblem([{ path: '/audioKey', message: 'required for transcribe_audio jobs' }]);
    // checked before any store call: a wrong key causes no head or delete on another object
    if (key !== jobAudioKey(jobId)) {
      return resultProblem([{ path: '/audioKey', message: 'must be the key from audio-upload-url of this job' }]);
    }
    const object = await storeCall(() => this.store.head(key));
    // a repeated result of the same job finds its own lesson with this key: that is not "in use"
    const keyInUse = (await this.prisma.video.count({ where: { audioKey: key, id: { not: videoId } } })) > 0;
    if (!object || keyInUse || object.contentType !== PLAYBACK_CONTENT_TYPE) {
      return new ProblemException(422, {
        code: 'audio_not_uploaded',
        detail: 'No new playback file (audio/mp4) was found for this key. Upload it first.',
      });
    }
    const { maxBytes } = this.config.defaults.audio;
    if (object.bytes > maxBytes) {
      await storeCall(() => this.store.delete(key));
      return new ProblemException(422, {
        code: 'audio_too_large',
        detail: `The playback file is larger than ${maxBytes} bytes`,
        maxBytes,
      });
    }
    return { key, bytes: object.bytes };
  }

  /**
   * Deletes the learner's original upload, then clears `upload_key`. Best effort: when the store
   * cannot be reached the key stays, and deleting the lesson removes it later.
   */
  private async deleteOriginal(job: JobRow): Promise<void> {
    const video = await userScoped(this.prisma.video, job.userId).findFirst({
      where: { id: job.refId },
      select: { uploadKey: true },
    });
    const key = video?.uploadKey;
    if (!key) return;
    try {
      await this.store.delete(key);
    } catch (err) {
      this.logger.warn(`Job ${job.id}: the uploaded original could not be deleted (${err instanceof Error ? err.name : 'unknown error'})`);
      return;
    }
    await userScoped(this.prisma.video, job.userId).updateMany({
      where: { id: job.refId, uploadKey: key },
      data: { uploadKey: null },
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

  /**
   * A learner upload's result (spec 002 US5): the lesson keeps the title from the file name
   * (FR-020) and gets the checked playback file; the content is stored like a YouTube result.
   * The original upload is deleted after the commit (`deleteOriginal`).
   */
  private async storeAudioResult(
    tx: Prisma.TransactionClient,
    job: JobRow,
    r: TranscribeResultIn,
    playback: PlaybackFile,
    levelEstimate?: unknown,
  ): Promise<void> {
    const videos = userScoped(tx.video, job.userId);
    const video = await videos.findFirst({ where: { id: job.refId }, select: { id: true } });
    if (!video) throw new ProblemException(409, { code: 'video_missing', detail: 'The video of this job no longer exists' });
    await videos.updateMany({
      where: { id: video.id },
      data: {
        durationS: r.durationS,
        pipelineVersion: r.pipelineVersion,
        audioKey: playback.key,
        audioBytes: BigInt(playback.bytes),
      },
    });
    await storeLessonData(tx, job.userId, video.id, r);
    // spec 004 research R12: same rule as `storeResult`; an invalid estimate is dropped
    const estimate = checkLevelEstimate(
      levelEstimate,
      r.segments.map((s) => s.text),
    );
    if (estimate) await storeLevelEstimate(tx, job.userId, video.id, estimate);
  }
}

/** A checked playback file of a `transcribe_audio` result. */
interface PlaybackFile {
  key: string;
  bytes: number;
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
