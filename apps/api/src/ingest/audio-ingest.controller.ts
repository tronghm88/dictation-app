import { Body, Controller, HttpCode, Param, Post, Put, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { ProblemException } from '../common/http/problem';
import { IngestDeviceGuard, type IngestRequest } from '../devices/ingest-device.guard';
import type { ClaimingDevice } from '../jobs/jobs.service';
import {
  type AudioLessonStored,
  type AudioLookupResponse,
  type AudioUploadUrlResponse,
  AudioIngestService,
} from './audio-ingest.service';
import { IngestRateLimitGuard } from './ingest-rate-limit.guard';

function deviceOf(req: IngestRequest): ClaimingDevice {
  if (!req.device) throw new ProblemException(401, { code: 'invalid_device_token' });
  return req.device;
}

/**
 * Folder import calls of the worker (spec 002 contracts/ingest-audio-api.md, changed by spec 004:
 * library account, `serves_library` devices only). Device token and `X-Ingest-Contract` are
 * checked by IngestDeviceGuard; rate-limited per device.
 */
@Controller('ingest/audio-lessons')
@UseGuards(IngestDeviceGuard, IngestRateLimitGuard)
export class AudioIngestController {
  constructor(private readonly audio: AudioIngestService) {}

  @Post('lookup')
  @HttpCode(200)
  lookup(@Req() req: IngestRequest, @Body() body: unknown): Promise<AudioLookupResponse> {
    return this.audio.lookup(deviceOf(req), body);
  }

  @Post('upload-url')
  @HttpCode(200)
  uploadUrl(@Req() req: IngestRequest, @Body() body: unknown): Promise<AudioUploadUrlResponse> {
    return this.audio.uploadUrl(deviceOf(req), body);
  }

  /** 201 lesson stored; 200 the library already has this content (nothing changed). */
  @Put(':sha256')
  async putLesson(
    @Req() req: IngestRequest,
    @Param('sha256') sha256: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AudioLessonStored> {
    const stored = await this.audio.putLesson(deviceOf(req), sha256, body);
    res.status(stored.created ? 201 : 200);
    return stored;
  }
}
