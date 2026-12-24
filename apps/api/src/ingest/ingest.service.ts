import { Inject, Injectable, Logger } from '@nestjs/common';
import type { JobType, Prisma } from '@prisma/client';
import { uuidv7 } from 'uuidv7';
import { AUDIO_STORE, type AudioStore, jobAudioKey, PLAYBACK_CONTENT_TYPE } from '../audio/audio-store';
import { storeCall } from '../audio/store-call';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { libraryAccountId } from '../common/db/lesson-access';
import { PrismaService } from '../common/db/prisma.service';
import { userScoped } from '../common/db/user-scoped';
import { ProblemException } from '../common/http/problem';
import { validateBody } from '../common/http/validate';
import { activeSegmentSql, activeSegmentWhere } from '../common/db/active-segments';
import { queueEnrichJob } from '../jobs/enrich-queue';
import { type ClaimingDevice, type EnrichSentencesPayload, type JobRow, JobsService } from '../jobs/jobs.service';
import {
  checkTranscribeResult,
  type CreateQuizPayload,
  type EnrichSentencesResultIn,
  type EnrichVocabItemIn,
  FINAL_FAIL_CODES,
  LASTING_YOUTUBE_CODES,
  UNCOUNTED_FAIL_CODES,
  INGEST_SCHEMAS,
  type JobFailIn,
  type ListYoutubeSourceResultIn,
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
import { nextCooldown } from './youtube-cooldown';
import { checkListedItems } from '../playlist-imports/item-checks';
import { libraryRows } from '../playlist-imports/playlist-queue';
import { CLOCK, type Clock } from '../common/time/clock';
import {
  isReadableQuiz,
  quizLevel,
  quizSentences,
  type QuizSettings,
  quizSettings,
  settleQuizState,
  splitQuiz,
  storeQuiz,
} from '../quiz/quiz-store';
import { sentenceWords, vocabMatchesWords } from './vocab-recheck';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A result can hold up to 5 000 segments and 20 000 vocabulary items (ingest schema). */
const RESULT_TX_TIMEOUT_MS = 60_000;
/** Claims in a row that may find an `enrich_sentences` job with nothing left to do (spec 005 R7). */
const MAX_EMPTY_CLAIMS = 5;
/** Lifetime of the presigned GET of a learner's original upload in a job payload (data-model §3). */
const UPLOAD_GET_TTL_S = 3600;

type JobLimits = { maxDurationS: number };

/** `transcribe` (YouTube) payload. */
export interface TranscribePayload {
  youtubeId: string;
  config: Record<string, unknown>;
  limits: JobLimits;
  levelEstimate: LevelEstimateSettings;
  quiz: QuizSettings;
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
  quiz: QuizSettings;
}

/** `list_youtube_source` payload (spec 006 contracts/ingest-api-delta.md §3): validated values only. */
export interface ListYoutubeSourcePayload {
  sourceKind: 'playlist' | 'channel';
  sourceId: string;
  maxItems: number;
}

export interface JobEnvelope {
  jobId: string;
  type: JobType;
  attempt: number;
  payload:
    | TranscribePayload
    | TranscribeAudioPayload
    | EstimateLevelPayload
    | EnrichSentencesPayload
    | ListYoutubeSourcePayload
    | CreateQuizPayload;
}

/** `POST /ingest/jobs/{id}/fail` answer for `youtube_limited` (spec 006 research R6). */
export interface JobFailResponse {
  cooldownUntil: string;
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

/** `POST /ingest/jobs/{id}/result` of a `create_quiz` job: `{ quiz }` only. */
const CREATE_QUIZ_RESULT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['quiz'],
  properties: { quiz: {} },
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
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async next(device: ClaimingDevice, body: unknown): Promise<JobEnvelope | null> {
    const { types } = validateBody<JobsNextRequestIn>(INGEST_SCHEMAS.JobsNextRequest, body, 422);
    for (let i = 0; i < MAX_EMPTY_CLAIMS; i++) {
      const job = await this.jobs.claim(device, types);
      if (!job) return null;
      const envelope = await this.envelope(job);
      if (envelope) return envelope;
      await this.prisma.$transaction(async (tx) => {
        // spec 007: a lesson without sentences has no quiz (a removed or missing one is left alone)
        if (job.type === 'create_quiz') await settleQuizState(tx, job.userId, job.refId);
        await this.jobs.complete(tx, job);
      });
    }
    return null;
  }

  /** The claimed job with its payload; null when there is nothing left to do (the job is done). */
  private async envelope(job: JobRow): Promise<JobEnvelope | null> {
    if (job.type === 'enrich_sentences') {
      // spec 005 R7: the payload is built at claim time
      const payload = await this.jobs.enrichSentencesPayload(job);
      return payload ? { jobId: job.id, type: job.type, attempt: job.attempts, payload } : null;
    }
    if (job.type === 'create_quiz') {
      const payload = await this.createQuizPayload(job);
      return payload ? { jobId: job.id, type: job.type, attempt: job.attempts, payload } : null;
    }
    if (job.type === 'transcribe_audio') return this.audioEnvelope(job);
    if (job.type === 'estimate_level') {
      return { jobId: job.id, type: job.type, attempt: job.attempts, payload: await this.estimateLevelPayload(job) };
    }
    if (job.type === 'list_youtube_source') {
      return { jobId: job.id, type: job.type, attempt: job.attempts, payload: await this.listPayload(job) };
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
        quiz: quizSettings(this.config),
      },
    };
  }

  /**
   * spec 007 (contracts/ingest-api-delta.md): the lesson's active sentences at claim time, its
   * level and the settings. Null for a removed or missing lesson, or one without sentences.
   */
  private async createQuizPayload(job: JobRow): Promise<CreateQuizPayload | null> {
    const video = await this.prisma.video.findFirst({
      where: { id: job.refId, userId: job.userId, removedAt: null },
      select: { durationS: true, cefrLevel: true, levelEstimate: true },
    });
    if (!video) return null;
    const sentences = await quizSentences(this.prisma, job.userId, job.refId);
    const last = sentences[sentences.length - 1];
    if (!last) return null;
    return {
      level: quizLevel(video),
      durationS: video.durationS ?? last.end,
      sentences,
      quiz: quizSettings(this.config),
    };
  }

  /**
   * spec 006 research R3: the import's canonical source (checked by the api when it was created)
   * and `PLAYLIST_MAX_ITEMS`. The worker builds the URL from these values only.
   */
  private async listPayload(job: JobRow): Promise<ListYoutubeSourcePayload> {
    const row = await this.prisma.playlistImport.findFirst({
      where: { id: job.refId, userId: job.userId },
      select: { sourceKind: true, sourceId: true },
    });
    if (!row) throw new Error(`Job ${job.id} refers to a missing playlist import`);
    return { sourceKind: row.sourceKind, sourceId: row.sourceId, maxItems: this.config.playlist.maxItems };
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
        // active sentences only (spec 005 research R3, R4)
        segments: {
          where: activeSegmentWhere,
          orderBy: { idx: 'asc' },
          select: { text: true, editedText: true, wordFrom: true, wordTo: true, words: true, lowConfidenceWordIdx: true },
        },
      },
    });
    if (!video) throw new Error(`Job ${job.id} refers to a missing video`);
    const data = video.words?.data;
    const words = Array.isArray(data) ? (data as unknown as Array<{ start: number; end: number }>) : [];
    const { runs, maxWords } = levelEstimateSettings(this.config);
    // a sentence saved by the lesson editor counts its own words; the raw range is informative only (R4)
    const sentences = video.segments.map((s) => ({
      ...s,
      wordCount: Array.isArray(s.words) ? s.words.length : undefined,
    }));
    return {
      sentences: video.segments.map((s) => s.editedText ?? s.text),
      metrics: computeLevelMetrics(sentences, words),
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
        quiz: quizSettings(this.config),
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
    const type = await this.jobType(device, jobId);
    if (type === 'estimate_level') return this.estimateLevelResult(device, jobId, body);
    if (type === 'enrich_sentences') return this.enrichSentencesResult(device, jobId, body);
    if (type === 'list_youtube_source') return this.listResult(device, jobId, body);
    if (type === 'create_quiz') return this.createQuizResult(device, jobId, body);
    // spec 004 research R12, spec 007 FR-014: the estimate and the quiz are checked on their own; an
    // invalid one never rejects the lesson
    const { rest: withoutEstimate, levelEstimate } = splitLevelEstimate(body);
    const { rest, quiz } = splitQuiz(withoutEstimate);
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
        await this.storePreparedQuiz(tx, job, quiz);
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
        where: { video: { id: job.refId, userId: job.userId }, ...activeSegmentWhere },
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

  /**
   * The quiz made while the lesson was prepared (spec 007 research R2). Not stored when the lesson
   * editor's sentences were kept (`timeline_version > 0`, see `storeLessonData`): the worker's
   * sentence numbers would point at other sentences. The sweeper then queues a `create_quiz` job.
   */
  private async storePreparedQuiz(tx: Prisma.TransactionClient, job: JobRow, quiz: unknown): Promise<void> {
    if (quiz === undefined) return;
    const video = await userScoped(tx.video, job.userId).findFirst({
      where: { id: job.refId },
      select: { timelineVersion: true },
    });
    if (video?.timelineVersion === 0) await storeQuiz(tx, job.userId, job.refId, quiz, this.config.quiz);
  }

  /**
   * Result of a `create_quiz` job (spec 007): `{ quiz }` only. Another shape or an unreadable quiz
   * → 422 and the attempt counts as failed; bad questions are dropped. A removed lesson gets
   * nothing. When the lesson's sentences were saved after the claim, the sentence numbers no longer
   * fit: the job is queued again and the attempt is not counted. A repeated result of a done job is
   * a no-op.
   */
  private async createQuizResult(device: ClaimingDevice, jobId: string, body: unknown): Promise<void> {
    let invalid: ProblemException | undefined;
    try {
      validateBody(CREATE_QUIZ_RESULT_SCHEMA, body, 422);
      if (!isReadableQuiz((body as { quiz: unknown }).quiz)) {
        invalid = resultProblem([{ path: '/quiz', message: 'must match QuizResult' }]);
      }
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
      const [lesson] = await tx.$queryRaw<Array<{ edited: boolean }>>`
        SELECT coalesce(v.timeline_saved_at > j.locked_at, false) AS edited
        FROM jobs j JOIN videos v ON v.id = j.ref_id AND v.user_id = j.user_id
        WHERE j.id = ${job.id}::uuid AND j.user_id = ${job.userId}::uuid AND v.removed_at IS NULL
        FOR UPDATE OF v`;
      if (lesson?.edited) {
        await this.jobs.requeueUncounted(tx, job, 'The sentences changed while the quiz was written', 'timeline_changed');
        return;
      }
      if (lesson) await storeQuiz(tx, job.userId, job.refId, (body as { quiz: unknown }).quiz, this.config.quiz);
      await this.jobs.complete(tx, job);
    });
    if (invalid) throw invalid;
  }

  /**
   * Result of an `enrich_sentences` job (spec 005 research R7, contracts/ingest-api-delta.md).
   * Written only to the lesson's rows that are still active and still `enrich_pending` (a row's
   * text never changes: an edit retires it and inserts a new row, so an active row still has the
   * text sent in the claim). Unknown, retired or already enriched ids are ignored. Per sentence:
   * a `null` translation writes nothing and keeps the row pending (a later job retries it);
   * otherwise the translation is stored, `enrich_pending` cleared, and the vocabulary items that
   * pass the word-range re-check (`vocabMatchesWords` on that text, Principle II) and whose lemma
   * the lesson's active sentences do not have yet are inserted. Pending rows that were not in this
   * job (over 500) get the next queued job. A body of another shape → 422 and the attempt counts
   * as failed. Idempotent: a repeated result of a done job is a no-op.
   */
  private async enrichSentencesResult(device: ClaimingDevice, jobId: string, body: unknown): Promise<void> {
    let data: EnrichSentencesResultIn | undefined;
    let invalid: ProblemException | undefined;
    try {
      data = validateBody<EnrichSentencesResultIn>(INGEST_SCHEMAS.EnrichSentencesResult, body, 422);
    } catch (err) {
      if (!(err instanceof ProblemException)) throw err;
      invalid = err;
    }
    await this.prisma.$transaction(
      async (tx) => {
        const job = await this.lockJob(tx, device, jobId);
        if (invalid || !data) {
          if (job.status === 'processing') {
            await this.jobs.recordFailure(tx, job, `Result rejected by the api: ${summary(invalid!)}`, true);
          }
          return;
        }
        if (job.status === 'done') return; // repeated call: already stored
        if (job.status !== 'processing') throw notProcessing();
        await this.storeEnrichment(tx, job, data);
        await this.jobs.complete(tx, job);
      },
      { timeout: RESULT_TX_TIMEOUT_MS },
    );
    if (invalid) throw invalid;
  }

  /**
   * Result of a `list_youtube_source` job (spec 006 contracts/ingest-api-delta.md §4, research
   * R5): schema check (unknown fields rejected) and at most `PLAYLIST_MAX_ITEMS` items, else 422
   * and the attempt counts as failed. In one transaction: the item checks, the items in list
   * order, the title, `found_count`, `truncated`, and the import → `awaiting_confirmation`. A
   * repeated result of a done job is a no-op.
   */
  private async listResult(device: ClaimingDevice, jobId: string, body: unknown): Promise<void> {
    let data: ListYoutubeSourceResultIn | undefined;
    let invalid: ProblemException | undefined;
    try {
      data = validateBody<ListYoutubeSourceResultIn>(INGEST_SCHEMAS.ListYoutubeSourceResult, body, 422);
      const max = this.config.playlist.maxItems;
      if (data.items.length > max) invalid = resultProblem([{ path: '/items', message: `must have at most ${max} items` }]);
    } catch (err) {
      if (!(err instanceof ProblemException)) throw err;
      invalid = err;
    }
    await this.prisma.$transaction(
      async (tx) => {
        const job = await this.lockJob(tx, device, jobId);
        if (invalid || !data) {
          if (job.status === 'processing') {
            await this.jobs.recordFailure(tx, job, `Result rejected by the api: ${summary(invalid!)}`, true);
          }
          return;
        }
        if (job.status === 'done') return; // repeated call: already stored
        if (job.status !== 'processing') throw notProcessing();
        await this.storeListing(tx, job, data);
        await this.jobs.complete(tx, job);
      },
      { timeout: RESULT_TX_TIMEOUT_MS },
    );
    if (invalid) throw invalid;
  }

  private async storeListing(tx: Prisma.TransactionClient, job: JobRow, data: ListYoutubeSourceResultIn): Promise<void> {
    const [row] = await tx.$queryRaw<Array<{ state: string }>>`
      SELECT state::text FROM playlist_imports WHERE id = ${job.refId}::uuid AND user_id = ${job.userId}::uuid FOR UPDATE`;
    if (row?.state !== 'listing') return; // gone or no longer listing: nothing to store
    const listed = data.items.map((i) => ({ ...i, title: cleanTitle(i.title) }));
    const ids = [...new Set(listed.map((i) => i.youtubeId))];
    const library = await libraryRows(tx, job.userId, ids);
    const { items } = checkListedItems(listed, library, this.config.limits.libraryMaxDurationMin * 60);
    // FR-032: a video an earlier import left out for a lasting reason (its row was deleted) is not tried again
    const lasting = await tx.$queryRaw<Array<{ youtubeId: string; reasonCode: string }>>`
      SELECT DISTINCT ON (youtube_id) youtube_id AS "youtubeId", reason_code AS "reasonCode"
      FROM playlist_import_items
      WHERE user_id = ${job.userId}::uuid AND youtube_id = ANY(${ids}::text[]) AND state = 'left_out'
        AND reason_code = ANY(${[...LASTING_YOUTUBE_CODES]}::text[])
      ORDER BY youtube_id, finished_at DESC NULLS LAST`;
    const lastingById = new Map(lasting.map((l) => [l.youtubeId, l.reasonCode]));
    if (items.length > 0) {
      await tx.playlistImportItem.createMany({
        data: items.map((i) => {
          const earlier = i.state === 'waiting' ? lastingById.get(i.youtubeId) : undefined;
          return {
            id: uuidv7(),
            userId: job.userId,
            importId: job.refId,
            position: i.position,
            youtubeId: i.youtubeId,
            title: i.title,
            durationS: i.durationS,
            state: earlier ? 'left_out' : i.state,
            reasonCode: earlier ?? i.reasonCode,
            finishedAt: i.state === 'left_out' || earlier ? new Date() : null,
          };
        }),
      });
    }
    await tx.playlistImport.updateMany({
      where: { id: job.refId, userId: job.userId, state: 'listing' },
      data: {
        state: 'awaiting_confirmation',
        title: cleanTitle(data.title),
        foundCount: data.items.length,
        truncated: data.truncated,
      },
    });
    const toAdd = items.filter((i) => i.state === 'waiting' && !lastingById.has(i.youtubeId)).length;
    this.logger.log(
      `Playlist import ${job.refId}: ${data.items.length} found, ${items.length} distinct, ${toAdd} to add${data.truncated ? ' (list truncated)' : ''}`,
    );
  }

  private async storeEnrichment(tx: Prisma.TransactionClient, job: JobRow, data: EnrichSentencesResultIn): Promise<void> {
    const ids = [...new Set(data.sentences.map((s) => s.segmentId.toLowerCase()))];
    // scoped by the job's account (Principle III); locked so two jobs never write one row twice
    const rows = await tx.$queryRaw<Array<{ id: string; text: string }>>`
      SELECT g.id::text, g.text FROM segments g JOIN videos v ON v.id = g.video_id
      WHERE g.id = ANY(${ids}::uuid[]) AND g.video_id = ${job.refId}::uuid AND v.user_id = ${job.userId}::uuid
        AND ${activeSegmentSql('g')} AND g.enrich_pending
      FOR UPDATE OF g`;
    const textById = new Map(rows.map((r) => [r.id, r.text]));
    const known = await tx.$queryRaw<Array<{ lemma: string }>>`
      SELECT DISTINCT lower(btrim(vi.lemma)) AS lemma FROM vocab_items vi JOIN segments g ON g.id = vi.segment_id
      WHERE g.video_id = ${job.refId}::uuid AND ${activeSegmentSql('g')}`;
    const lemmas = new Set(known.map((k) => k.lemma));

    const vocab: Array<EnrichVocabItemIn & { segmentId: string }> = [];
    const done = new Set<string>();
    for (const s of data.sentences) {
      const id = s.segmentId.toLowerCase();
      const text = textById.get(id);
      if (text === undefined || done.has(id) || s.translationVi === null) continue;
      done.add(id);
      await tx.segment.update({ where: { id }, data: { translationVi: s.translationVi, enrichPending: false } });
      const words = sentenceWords(text);
      for (const v of s.vocab) {
        if (!vocabMatchesWords(words, v.wordFrom, v.wordTo, v.text)) continue;
        const lemma = (v.lemma.trim() || v.text.trim()).toLowerCase();
        if (lemmas.has(lemma)) continue;
        lemmas.add(lemma);
        vocab.push({ ...v, segmentId: id });
      }
    }
    if (vocab.length > 0) {
      const col = <T>(f: (v: (typeof vocab)[number]) => T): T[] => vocab.map(f);
      await tx.$executeRaw`
        INSERT INTO vocab_items (id, segment_id, type, text, lemma, word_range, pos, meaning_en, meaning_vi, cefr)
        SELECT u.id, u.segment_id, u.type::vocab_type, u.text, u.lemma, int4range(u.wf, u.wt, '[]'), u.pos,
               u.meaning_en, u.meaning_vi, u.cefr::cefr
        FROM unnest(
          ${col(() => uuidv7())}::uuid[], ${col((v) => v.segmentId)}::uuid[], ${col((v) => v.type)}::text[],
          ${col((v) => v.text)}::text[], ${col((v) => v.lemma)}::text[], ${col((v) => v.wordFrom)}::int[],
          ${col((v) => v.wordTo)}::int[], ${col((v) => v.pos)}::text[], ${col((v) => v.meaningEn)}::text[],
          ${col((v) => v.meaningVi)}::text[], ${col((v) => v.cefr ?? null)}::text[]
        ) AS u(id, segment_id, type, text, lemma, wf, wt, pos, meaning_en, meaning_vi, cefr)`;
    }
    // more than 500 were pending at claim time: the rest get the next job
    const sent = data.sentences.map((s) => s.segmentId.toLowerCase());
    const left = await tx.segment.count({
      where: { videoId: job.refId, retiredAt: null, enrichPending: true, id: { notIn: sent } },
    });
    if (left > 0) await queueEnrichJob(tx, job.userId, job.refId);
  }

  /**
   * spec 006 research R6: `youtube_limited` also starts the device's cool-down and answers
   * `{ cooldownUntil }` (the controller sends 200); every other code answers nothing (204).
   */
  async fail(device: ClaimingDevice, jobId: string, body: unknown): Promise<JobFailResponse | null> {
    const { error, retryable, code } = validateBody<JobFailIn>(INGEST_SCHEMAS.JobFail, body, 422);
    // spec 004 research R6: final codes skip the retries; the final failure releases the quota use
    const final = code !== undefined && FINAL_FAIL_CODES.has(code);
    const { ended, cooldownUntil } = await this.prisma.$transaction(
      async (tx): Promise<{ ended: JobRow | null; cooldownUntil: Date | null }> => {
        const job = await this.lockJob(tx, device, jobId);
        // a repeated youtube_limited call gets the cool-down again, so the worker can store it
        const cooldownUntil = code === 'youtube_limited' ? await this.startCooldown(tx, device) : null;
        if (job.status === 'processing') {
          // spec 006 research R2, R6: stopped worker or YouTube limit: queued again, attempt not counted
          if (code !== undefined && UNCOUNTED_FAIL_CODES.has(code)) {
            return { ended: await this.jobs.requeueUncounted(tx, job, error, code), cooldownUntil };
          }
          return { ended: await this.jobs.recordFailure(tx, job, error, retryable && !final, code ?? null), cooldownUntil };
        }
        // repeated call after the job was already given back by this device: nothing to do
        if (job.status === 'queued' || job.status === 'failed') return { ended: null, cooldownUntil };
        throw notProcessing();
      },
    );
    // spec 002 US5: a learner upload that failed for good keeps no original in the store
    if (ended && ended.type === 'transcribe_audio' && ended.status === 'failed') await this.deleteOriginal(ended);
    return cooldownUntil ? { cooldownUntil: cooldownUntil.toISOString() } : null;
  }

  /**
   * spec 006 research R6: the device's YouTube cool-down. While one is active it is returned as
   * it is (a repeated report does not double it); else a new one starts: `YOUTUBE_COOLDOWN_HOURS`
   * doubled for each start in the last 7 days, capped at `YOUTUBE_COOLDOWN_MAX_DAYS`.
   */
  private async startCooldown(tx: Prisma.TransactionClient, device: ClaimingDevice): Promise<Date> {
    const [row] = await tx.$queryRaw<Array<{ until: Date | null; starts: Date[] }>>`
      SELECT youtube_cooldown_until AS until, youtube_cooldown_starts AS starts
      FROM devices WHERE id = ${device.id}::uuid FOR UPDATE`;
    const now = this.clock.now();
    if (row?.until && row.until > now) return row.until;
    const { hours, maxDays } = this.config.youtubeCooldown;
    const next = nextCooldown(now, row?.starts ?? [], hours, maxDays);
    await tx.device.update({
      where: { id: device.id },
      data: { youtubeCooldownUntil: next.until, youtubeCooldownStarts: next.starts },
    });
    this.logger.warn(`Device ${device.id}: YouTube limited the machine; no YouTube job until ${next.until.toISOString()}`);
    return next.until;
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

/** Listing titles without control characters (spec 006 data-model §6), at most 300 characters. */
function cleanTitle(title: string | null): string | null {
  if (title === null) return null;
  // eslint-disable-next-line no-control-regex
  const clean = title.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim();
  return clean.length > 0 ? clean.slice(0, 300) : null;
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
