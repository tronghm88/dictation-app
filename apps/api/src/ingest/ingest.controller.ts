import { Body, Controller, HttpCode, Param, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { ProblemException } from '../common/http/problem';
import { IngestDeviceGuard, type IngestRequest } from '../devices/ingest-device.guard';
import { type ClaimingDevice, DailyCapReached } from '../jobs/jobs.service';
import { IngestRateLimitGuard } from './ingest-rate-limit.guard';
import { type JobAudioUploadUrl, type JobEnvelope, type JobFailResponse, IngestService } from './ingest.service';

/** Sent with `204` when today's worker job cap is used up (spec 004 research R7). */
export const DAILY_CAP_HEADER = 'X-Daily-Cap-Reached';

function deviceOf(req: IngestRequest): ClaimingDevice {
  if (!req.device) throw new ProblemException(401, { code: 'invalid_device_token' });
  return req.device;
}

/** Worker job calls (contracts/ingest-api.md). Device token only; rate-limited per device. */
@Controller('ingest/jobs')
@UseGuards(IngestDeviceGuard, IngestRateLimitGuard)
export class IngestController {
  constructor(private readonly ingest: IngestService) {}

  /** 200 job envelope, or 204 when there is no job; 204 + `X-Daily-Cap-Reached: 1` when today's cap is used up. */
  @Post('next')
  async next(
    @Req() req: IngestRequest,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<JobEnvelope | undefined> {
    let job: JobEnvelope | null;
    try {
      job = await this.ingest.next(deviceOf(req), body);
    } catch (err) {
      if (!(err instanceof DailyCapReached)) throw err;
      res.setHeader(DAILY_CAP_HEADER, '1');
      job = null;
    }
    res.status(job ? 200 : 204);
    return job ?? undefined;
  }

  /** spec 004 research R8: the worker's current step; 409 job_not_held for another device. */
  @Post(':jobId/stage')
  @HttpCode(204)
  async stage(@Req() req: IngestRequest, @Param('jobId') jobId: string, @Body() body: unknown): Promise<void> {
    await this.ingest.stage(deviceOf(req), jobId, body);
  }

  /** spec 004 (transcribe_audio only): presigned PUT for the playback M4A; 409 job_not_held for another device. */
  @Post(':jobId/audio-upload-url')
  @HttpCode(200)
  audioUploadUrl(@Req() req: IngestRequest, @Param('jobId') jobId: string): Promise<JobAudioUploadUrl> {
    return this.ingest.audioUploadUrl(deviceOf(req), jobId);
  }

  @Post(':jobId/result')
  @HttpCode(204)
  async result(@Req() req: IngestRequest, @Param('jobId') jobId: string, @Body() body: unknown): Promise<void> {
    await this.ingest.result(deviceOf(req), jobId, body);
  }

  /** 204; spec 006 research R6: `200 { cooldownUntil }` for code `youtube_limited`. */
  @Post(':jobId/fail')
  async fail(
    @Req() req: IngestRequest,
    @Param('jobId') jobId: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<JobFailResponse | undefined> {
    const answer = await this.ingest.fail(deviceOf(req), jobId, body);
    res.status(answer ? 200 : 204);
    return answer ?? undefined;
  }
}
