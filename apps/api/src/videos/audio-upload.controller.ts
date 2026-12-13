import { Controller, HttpCode, Inject, Logger, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { cleanTitle } from '../ingest/audio-ingest-payloads';
import { NotConfiguredAudioStore } from '../audio/audio.module';
import { AUDIO_STORE, type AudioStore, AudioStoreFull, AudioStoreUnavailable, uploadKey } from '../audio/audio-store';
import { CurrentUserId, JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { ProblemException } from '../common/http/problem';
import { receiveAudioUpload, UploadAborted, UploadRefused } from './audio-upload-receiver';
import { UploadSlots } from './upload-slots';
import { toVideoDto, type VideoDto, VideosService } from './videos.service';

const MIB = 1024 * 1024;
/** Room for the multipart boundaries and part headers on top of the file (same as nginx, research R10). */
const MULTIPART_ALLOWANCE_BYTES = MIB;
/** Title when the file name gives none (FR-020 takes the name without its extension). */
const FALLBACK_TITLE = 'Audio';
/** Seconds a learner is asked to wait when all upload slots are taken (`503 upload_busy`). */
const BUSY_RETRY_AFTER_S = 60;

/** Title (≤ 200 chars) and source name (≤ 255 chars) from the browser's file name (spec 002 data-model §1). */
export function namesFromFile(fileName: string): { title: string; sourceName: string | null } {
  // eslint-disable-next-line no-control-regex -- removing control characters is the point
  const base = (fileName.split(/[\\/]/).pop() ?? '').replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim();
  const dot = base.lastIndexOf('.');
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const title = cleanTitle(stem.slice(0, 200)) ?? FALLBACK_TITLE;
  return { title, sourceName: base.length > 0 ? base.slice(0, 255) : null };
}

/**
 * `POST /videos/audio` (spec 002 US5, spec 004 contracts/public-api-delta.md): a learner adds a
 * lesson from one audio file. Checks in this order: quota and waiting limit, `Content-Length`
 * (both before the body is read), store configured, then while streaming: first bytes
 * (`not_audio`), size (`file_too_large`), one file only; then the duplicate check and the queue
 * in one transaction. Any refusal after the stream started deletes the stored object, so a
 * refused or broken upload leaves no object, no lesson and no quota use (FR-019, SC-009).
 */
@Controller('videos')
@UseGuards(JwtAuthGuard)
export class AudioUploadController {
  private readonly logger = new Logger(AudioUploadController.name);
  /** In memory: the api is one process (see UploadSlots). */
  private readonly slots: UploadSlots;

  constructor(
    private readonly videos: VideosService,
    @Inject(AUDIO_STORE) private readonly store: AudioStore,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {
    this.slots = new UploadSlots(config.uploads.maxConcurrent);
  }

  @Post('audio')
  @HttpCode(201)
  async upload(
    @CurrentUserId() userId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<VideoDto> {
    let acquired = false;
    try {
      // before the body is read: a refused upload holds no memory (security review M1)
      const slot = this.slots.acquire(userId);
      if (slot === 'learner_busy') {
        throw new ProblemException(409, {
          code: 'upload_in_progress',
          detail: 'Another upload of this account is still in progress. Wait until it has finished.',
        });
      }
      if (slot === 'full') {
        res.setHeader('Retry-After', String(BUSY_RETRY_AFTER_S));
        throw new ProblemException(503, { code: 'upload_busy', detail: 'The server is busy. Try again in a few minutes.' });
      }
      acquired = true;
      return await this.receive(userId, req);
    } catch (err) {
      // The rest of an unread body is not drained: the connection is closed after the answer.
      if (!req.complete) res.setHeader('Connection', 'close');
      throw err;
    } finally {
      if (acquired) this.slots.release(userId);
    }
  }

  private async receive(userId: string, req: Request): Promise<VideoDto> {
    await this.videos.precheckUpload(userId);
    const maxFileBytes = this.config.limits.learnerAudioMaxMb * MIB;
    const length = Number(req.headers['content-length']);
    if (Number.isFinite(length) && length > maxFileBytes + MULTIPART_ALLOWANCE_BYTES) throw tooLarge(this.config);
    if (this.store instanceof NotConfiguredAudioStore) {
      throw new ProblemException(503, {
        code: 'audio_store_not_configured',
        detail: 'Audio lessons are not available: the audio store is not configured.',
      });
    }

    const key = uploadKey();
    let received;
    try {
      received = await receiveAudioUpload(req, this.store, key, maxFileBytes, maxFileBytes + MULTIPART_ALLOWANCE_BYTES);
    } catch (err) {
      await this.discard(key);
      throw this.toProblem(err);
    }
    try {
      const video = await this.videos.addUpload(userId, {
        sha256: received.sha256,
        uploadKey: key,
        ...namesFromFile(received.fileName),
      });
      const states = await this.videos.lessonStates(userId, [video]);
      return toVideoDto(video, userId, states.get(video.id));
    } catch (err) {
      await this.discard(key);
      throw err;
    }
  }

  private toProblem(err: unknown): unknown {
    if (err instanceof UploadRefused) {
      if (err.code === 'file_too_large') return tooLarge(this.config);
      return new ProblemException(err.status, { code: err.code, detail: err.detail });
    }
    if (err instanceof UploadAborted) {
      // nobody reads this answer: the client is gone
      return new ProblemException(400, { code: 'upload_aborted', detail: 'The upload was not completed.' });
    }
    if (err instanceof AudioStoreFull || err instanceof AudioStoreUnavailable) {
      return new ProblemException(503, {
        code: 'upload_unavailable',
        detail: 'Uploads are not possible right now. Try again later.',
      });
    }
    return err;
  }

  /** Best effort: the key is random and private; a leftover is harmless (data-model §8). */
  private async discard(key: string): Promise<void> {
    await this.store.delete(key).catch((err: unknown) => {
      this.logger.warn(`A refused upload could not be deleted (${err instanceof Error ? err.name : 'unknown error'})`);
    });
  }
}

function tooLarge(config: AppConfig): ProblemException {
  const mb = config.limits.learnerAudioMaxMb;
  return new ProblemException(413, { code: 'file_too_large', detail: `This file is larger than ${mb} MB.`, maxMb: mb });
}
