import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { uuidv7 } from 'uuidv7';
import { NotConfiguredAudioStore } from '../audio/audio.module';
import { AUDIO_STORE, type AudioStore, importAudioKey, PLAYBACK_CONTENT_TYPE } from '../audio/audio-store';
import { storeCall } from '../audio/store-call';
import { auditDetail, AuditService } from '../audit/audit.service';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { libraryAccountId } from '../common/db/lesson-access';
import { PrismaService } from '../common/db/prisma.service';
import { userScoped } from '../common/db/user-scoped';
import { ProblemException } from '../common/http/problem';
import { validateBody } from '../common/http/validate';
import type { ClaimingDevice } from '../jobs/jobs.service';
import { findOrCreateCategory } from '../library/categories';
import { type QuizSettings, quizSettings, splitQuiz, storeQuiz } from '../quiz/quiz-store';
import {
  AUDIO_INGEST_SCHEMAS,
  type AudioLessonInBody,
  type AudioLookupRequestIn,
  type AudioUploadUrlRequestIn,
  cleanTitle,
  SHA256,
} from './audio-ingest-payloads';
import { checkTranscribeResult } from './ingest-payloads';
import { checkLevelEstimate, splitLevelEstimate, storeLevelEstimate } from './level-estimate-check';
import { storeLessonData } from './store-lesson-data';

/** A lesson can hold up to 5 000 segments and 20 000 vocabulary items (ingest schema). */
const LESSON_TX_TIMEOUT_MS = 60_000;

export interface AudioLookupResponse {
  imported: Array<{ sha256: string; videoId: string; title: string | null }>;
  config: {
    segmentation: AppConfig['defaults']['segmentation'];
    asr: AppConfig['defaults']['asr'];
    audio: { maxBytes: number };
  };
  limits: { maxDurationS: number };
  /** `LEVEL_ESTIMATE_*` settings for this import, as in the job payloads (spec 004 research R12, R15). */
  levelEstimate: AppConfig['levelEstimate'];
  /** `QUIZ_*` settings for this import, as in the job payloads (spec 007). */
  quiz: QuizSettings;
}

export interface AudioUploadUrlResponse {
  url: string;
  method: 'PUT';
  headers: Record<string, string>;
  key: string;
  expiresAt: string;
}

export interface AudioLessonStored {
  videoId: string;
  created: boolean;
}

/**
 * Folder import of audio lessons into the master library (spec 002 US1 with spec 004 research
 * R11, R14). Only a `serves_library` device may call it; every lesson belongs to the library
 * account (`origin = folder_import`), is created `ready` (no job) and uses no quota (FR-012).
 * Idempotent by `UNIQUE (user_id, audio_sha256)` (Principle VI): a repeated PUT changes nothing.
 *
 * Presigned URLs are bearer credentials: they are returned to the worker and never logged.
 */
@Injectable()
export class AudioIngestService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(AUDIO_STORE) private readonly store: AudioStore,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly audit: AuditService,
  ) {}

  /** Which fingerprints the library already has, and the settings for this import. */
  async lookup(device: ClaimingDevice, body: unknown): Promise<AudioLookupResponse> {
    this.assertReady(device);
    const { sha256 } = validateBody<AudioLookupRequestIn>(AUDIO_INGEST_SCHEMAS.AudioLookupRequest, body, 422);
    const libraryId = await libraryAccountId(this.prisma);
    const rows = await this.prisma.video.findMany({
      where: { userId: libraryId, audioSha256: { in: sha256 } },
      select: { id: true, audioSha256: true, title: true },
      orderBy: { createdAt: 'asc' },
    });
    const { segmentation, asr } = this.config.defaults;
    return {
      imported: rows.map((r) => ({ sha256: r.audioSha256!, videoId: r.id, title: r.title })),
      config: { segmentation, asr, audio: { maxBytes: this.config.defaults.audio.maxBytes } },
      limits: { maxDurationS: this.maxDurationS() },
      levelEstimate: { ...this.config.levelEstimate },
      quiz: quizSettings(this.config),
    };
  }

  /**
   * Presigned PUT for the playback file under the import item's key `importAudioKey(sha256)`
   * (opaque, 004 research R10; deterministic per file, security review follow-up): a retry of the
   * same file overwrites the same object, so an aborted import leaves at most one object.
   */
  async uploadUrl(device: ClaimingDevice, body: unknown): Promise<AudioUploadUrlResponse> {
    this.assertReady(device);
    const req = validateBody<AudioUploadUrlRequestIn>(AUDIO_INGEST_SCHEMAS.AudioUploadUrlRequest, body, 422);
    const { maxBytes, uploadUrlTtlS } = this.config.defaults.audio;
    if (req.sizeBytes > maxBytes) throw tooLarge(maxBytes);
    const existing = await this.findLesson(req.sha256);
    if (existing) {
      throw new ProblemException(409, {
        code: 'already_imported',
        detail: 'The library already has a lesson with this audio content',
        videoId: existing.id,
      });
    }
    const key = importAudioKey(req.sha256);
    const put = await storeCall(() => this.store.presignPut(key, PLAYBACK_CONTENT_TYPE, req.sizeBytes, uploadUrlTtlS));
    return { url: put.url, method: put.method, headers: put.headers, key, expiresAt: put.expiresAt.toISOString() };
  }

  /**
   * Stores a lesson after its playback file was uploaded (contracts/ingest-audio-api.md, steps
   * 1–5). 201 `created: true`; 200 `created: false` when the library already has this content.
   */
  async putLesson(device: ClaimingDevice, sha256: string, body: unknown): Promise<AudioLessonStored> {
    this.assertReady(device);
    if (!SHA256.test(sha256)) {
      throw new ProblemException(422, {
        code: 'validation_error',
        title: 'Invalid request body',
        errors: [{ path: '/sha256', message: 'must be 64 lower-case hex characters' }],
      });
    }
    // 1. body and result checks (same as a YouTube result); spec 004 research R12: the level
    //    estimate and the quiz (spec 007 FR-014) are checked on their own, so an invalid one never
    //    rejects the lesson
    const { lessonBody, levelEstimate, quiz } = takeExtras(body);
    const lesson = validateBody<AudioLessonInBody>(AUDIO_INGEST_SCHEMAS.AudioLessonIn, lessonBody, 422);
    const issues = checkTranscribeResult(lesson.result);
    const title = cleanTitle(lesson.title);
    if (!title) issues.push({ path: '/title', message: 'must have 1-200 characters after removing control characters' });
    const category = lesson.category?.trim();
    if (category === '') issues.push({ path: '/category', message: 'must have 1-60 characters after trimming' });
    if (lesson.categoryId !== undefined && lesson.category !== undefined) {
      issues.push({ path: '/category', message: 'send either categoryId or category, not both' });
    }
    // only the key `upload-url` gave for this file: no other object can be attached (checked before any store call)
    if (lesson.audioKey !== importAudioKey(sha256)) {
      issues.push({ path: '/audioKey', message: 'must be the key from upload-url for this sha256' });
    }
    if (issues.length) {
      throw new ProblemException(422, { code: 'validation_error', title: 'Invalid request body', errors: issues });
    }

    // 2. length limit of library lessons (004 research R9)
    const maxDurationS = this.maxDurationS();
    if (lesson.result.durationS > maxDurationS) {
      throw new ProblemException(422, {
        code: 'audio_too_long',
        detail: `Library lessons can be at most ${Math.round(maxDurationS / 60)} minutes long`,
        maxDurationS,
      });
    }

    // 3. already imported: write nothing (FR-006); an unused fresh upload is removed
    const existing = await this.findLesson(sha256);
    if (existing) {
      await this.discardIfUnused(lesson.audioKey);
      return { videoId: existing.id, created: false };
    }

    // 4. the playback file must be in the store, fresh (no lesson uses the key) and small enough
    const { maxBytes } = this.config.defaults.audio;
    const object = await storeCall(() => this.store.head(lesson.audioKey));
    const keyInUse = (await this.prisma.video.count({ where: { audioKey: lesson.audioKey } })) > 0;
    if (keyInUse) {
      // the key is per file: a parallel PUT of the same file stored its lesson after step 3
      const winner = await this.findLesson(sha256);
      if (winner) return { videoId: winner.id, created: false };
    }
    if (!object || keyInUse || object.contentType !== PLAYBACK_CONTENT_TYPE) {
      throw new ProblemException(422, {
        code: 'audio_not_uploaded',
        detail: 'No new playback file (audio/mp4) was found for this key. Upload it first.',
      });
    }
    if (object.bytes > maxBytes) {
      await storeCall(() => this.store.delete(lesson.audioKey));
      throw tooLarge(maxBytes);
    }

    // 5. one transaction: the category (spec 006 R1), the library row and its content
    const libraryId = await libraryAccountId(this.prisma);
    const videoId = uuidv7();
    try {
      await this.prisma.$transaction(
        async (tx) => {
          const categoryId = await this.categoryId(tx, lesson.categoryId, category, lesson.createCategory === true, device);
          await userScoped(tx.video, libraryId).create({
            data: {
              id: videoId,
              source: 'audio',
              origin: 'folder_import',
              status: 'ready',
              title,
              sourceName: lesson.sourceName,
              durationS: lesson.result.durationS,
              pipelineVersion: lesson.result.pipelineVersion,
              audioSha256: sha256,
              audioKey: lesson.audioKey,
              audioBytes: BigInt(object.bytes),
              categoryId,
            },
          });
          await storeLessonData(tx, libraryId, videoId, lesson.result);
          const estimate = checkLevelEstimate(
            levelEstimate,
            lesson.result.segments.map((s) => s.text),
          );
          if (estimate) await storeLevelEstimate(tx, libraryId, videoId, estimate);
          if (quiz !== undefined) await storeQuiz(tx, libraryId, videoId, quiz, this.config.quiz);
        },
        { timeout: LESSON_TX_TIMEOUT_MS },
      );
    } catch (err) {
      // a parallel PUT of the same content won: answer like step 3
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const winner = await this.findLesson(sha256);
        if (winner) {
          await this.discardIfUnused(lesson.audioKey);
          return { videoId: winner.id, created: false };
        }
      }
      throw err;
    }
    return { videoId, created: true };
  }

  /**
   * Category of the lesson (spec 006 research R1): an existing id, an existing name, or a new name
   * with `createCategory` (created with its audit row, spec 004 FR-037). Anything else →
   * `404 category_not_found`; the transaction is rolled back, so nothing is stored.
   */
  private async categoryId(
    tx: Prisma.TransactionClient,
    id: string | undefined,
    name: string | undefined,
    create: boolean,
    device: ClaimingDevice,
  ): Promise<string | null> {
    if (id !== undefined) {
      const found = await tx.libraryCategory.findUnique({ where: { id }, select: { id: true } });
      if (!found) throw categoryNotFound();
      return found.id;
    }
    if (!name) return null;
    if (!create) {
      const found = await tx.libraryCategory.findUnique({ where: { name }, select: { id: true } });
      if (!found) throw categoryNotFound();
      return found.id;
    }
    return this.findOrCreate(tx, name, device);
  }

  private async findOrCreate(tx: Prisma.TransactionClient, name: string, device: ClaimingDevice): Promise<string> {
    const { id, created } = await findOrCreateCategory(tx, name);
    if (created) {
      await this.audit.record(
        { kind: 'category_add', outcome: 'success', detail: auditDetail.categoryAddByWorker(id, name, device.id) },
        tx,
      );
    }
    return id;
  }

  /** `serves_library` device (004 research R11) and a configured store, in this order. */
  private assertReady(device: ClaimingDevice): void {
    if (!device.servesLibrary) {
      throw new ProblemException(403, {
        code: 'not_library_device',
        detail: 'This worker is not allowed to add to the library. Ask the operator to run device:library.',
      });
    }
    if (this.store instanceof NotConfiguredAudioStore) {
      throw new ProblemException(503, {
        code: 'audio_store_not_configured',
        detail: 'Audio lessons are not available: the audio store is not configured.',
      });
    }
  }

  private maxDurationS(): number {
    return this.config.limits.libraryMaxDurationMin * 60;
  }

  /** The library lesson with this content, also a removed one (the unique index covers it). */
  private async findLesson(sha256: string): Promise<{ id: string } | null> {
    const libraryId = await libraryAccountId(this.prisma);
    return this.prisma.video.findFirst({ where: { userId: libraryId, audioSha256: sha256 }, select: { id: true } });
  }

  /** Deletes an uploaded object no lesson uses (best effort: an orphan is harmless, data-model §2). */
  private async discardIfUnused(key: string): Promise<void> {
    if ((await this.prisma.video.count({ where: { audioKey: key } })) > 0) return;
    await this.store.delete(key).catch(() => undefined);
  }
}

/**
 * A copy of a lesson body without `result.levelEstimate` and `result.quiz`, and those two, so the
 * body is validated without them (spec 004 research R12, spec 007). Other bodies are returned
 * unchanged.
 */
function takeExtras(body: unknown): { lessonBody: unknown; levelEstimate: unknown; quiz: unknown } {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return { lessonBody: body, levelEstimate: undefined, quiz: undefined };
  }
  const lesson = body as Record<string, unknown>;
  const { rest: withoutEstimate, levelEstimate } = splitLevelEstimate(lesson.result);
  const { rest, quiz } = splitQuiz(withoutEstimate);
  return rest === lesson.result
    ? { lessonBody: body, levelEstimate, quiz }
    : { lessonBody: { ...lesson, result: rest }, levelEstimate, quiz };
}

function tooLarge(maxBytes: number): ProblemException {
  return new ProblemException(422, {
    code: 'audio_too_large',
    detail: `The playback file is larger than ${maxBytes} bytes`,
    maxBytes,
  });
}

function categoryNotFound(): ProblemException {
  return new ProblemException(404, {
    code: 'category_not_found',
    detail: 'No library category with this id or name. Run `worker categories` to see them.',
  });
}
