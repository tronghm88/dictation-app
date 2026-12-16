import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import type { ReportScope } from '@prisma/client';
import { CurrentUserId, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { validateBody } from '../common/http/validate';
import { type ReportDto, ReportsService } from './reports.service';

const LIST_QUERY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: { scope: { type: 'string', enum: ['lesson', 'week', 'month'] } },
} as const;

@Controller('reports')
@UseGuards(JwtAuthGuard)
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  /** The learner's reports, newest first, in their language (F-34, FR-066c). */
  @Get()
  list(@CurrentUserId() userId: string, @Query() query: unknown): Promise<ReportDto[]> {
    const { scope } = validateBody<{ scope?: ReportScope }>(LIST_QUERY_SCHEMA, query);
    return this.reports.list(userId, scope);
  }
}
