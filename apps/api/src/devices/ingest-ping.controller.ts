import { Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { IngestDeviceGuard } from './ingest-device.guard';

/**
 * `POST /api/ingest/ping` → 204. Lets the worker check its token and contract version
 * (for example right after `worker register`). Real ingest routes come in US1 (T045).
 */
@Controller('ingest')
@UseGuards(IngestDeviceGuard)
export class IngestPingController {
  @Post('ping')
  @HttpCode(204)
  ping(): void {}
}
