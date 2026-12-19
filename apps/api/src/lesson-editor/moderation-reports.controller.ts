import { Body, Controller, Get, HttpCode, Param, Put, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { CurrentUserId, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ModeratorGuard } from '../auth/moderator.guard';
import {
  type SegmentReportCountDto,
  type SegmentReportDto,
  type SegmentReportPageDto,
  SegmentReportsService,
} from './reports.service';

/**
 * Moderator report routes (spec 005 US4, contracts/editor-api.md "Reports"): a learner JWT of a
 * moderator, checked on every request; `404` while `LIBRARY_ENABLED` is off. Answers carry
 * `reporterLabel` only, never a full email or a user id (FR-034).
 */
@Controller('moderation/reports')
@UseGuards(JwtAuthGuard, ModeratorGuard)
export class ModerationReportsController {
  constructor(private readonly reports: SegmentReportsService) {}

  /** `?status=open|resolved|dismissed` (default `open`), `?videoId=`, `?page=` (50 groups each). */
  @Get()
  list(@Query() query: unknown): Promise<SegmentReportPageDto<SegmentReportDto>> {
    return this.reports.list('moderator', query);
  }

  @Get('count')
  count(): Promise<SegmentReportCountDto> {
    return this.reports.count();
  }

  @Put(':reportId/status')
  @HttpCode(200)
  setStatus(
    @CurrentUserId() userId: string,
    @Param('reportId') reportId: string,
    @Body() body: unknown,
    @Req() req: Request,
  ): Promise<SegmentReportDto> {
    return this.reports.setStatus(
      { kind: 'moderator', userId, ...(req.ip ? { ip: req.ip } : {}) },
      reportId,
      body,
    );
  }
}
