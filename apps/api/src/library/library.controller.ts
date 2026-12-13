import { Controller, Get, UseGuards } from '@nestjs/common';
import { CurrentUserId, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { type MyLimitsDto, QuotaService } from '../videos/quota.service';

/** Learner routes of spec 004 (contracts/public-api-delta.md). */
@Controller()
@UseGuards(JwtAuthGuard)
export class LibraryController {
  constructor(private readonly quota: QuotaService) {}

  /** The learner's daily quota, today's use, the next reset and the length limits (FR-022). */
  @Get('me/limits')
  limits(@CurrentUserId() userId: string): Promise<MyLimitsDto> {
    return this.quota.limitsFor(userId);
  }
}
