import { Body, Controller, HttpCode, Param, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { ProblemException } from '../common/http/problem';
import { IngestDeviceGuard, type IngestRequest } from '../devices/ingest-device.guard';
import type { ClaimingDevice } from '../jobs/jobs.service';
import { IngestRateLimitGuard } from './ingest-rate-limit.guard';
import { type JobEnvelope, IngestService } from './ingest.service';

function deviceOf(req: IngestRequest): ClaimingDevice {
  if (!req.device) throw new ProblemException(401, { code: 'invalid_device_token' });
  return req.device;
}

/** Worker job calls (contracts/ingest-api.md). Device token only; rate-limited per device. */
@Controller('ingest/jobs')
@UseGuards(IngestDeviceGuard, IngestRateLimitGuard)
export class IngestController {
  constructor(private readonly ingest: IngestService) {}

  /** 200 job envelope, or 204 when there is no job. */
  @Post('next')
  async next(
    @Req() req: IngestRequest,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<JobEnvelope | undefined> {
    const job = await this.ingest.next(deviceOf(req), body);
    res.status(job ? 200 : 204);
    return job ?? undefined;
  }

  @Post(':jobId/result')
  @HttpCode(204)
  async result(@Req() req: IngestRequest, @Param('jobId') jobId: string, @Body() body: unknown): Promise<void> {
    await this.ingest.result(deviceOf(req), jobId, body);
  }

  @Post(':jobId/fail')
  @HttpCode(204)
  async fail(@Req() req: IngestRequest, @Param('jobId') jobId: string, @Body() body: unknown): Promise<void> {
    await this.ingest.fail(deviceOf(req), jobId, body);
  }
}
