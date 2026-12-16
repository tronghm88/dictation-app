import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { CurrentUserId, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { type StatsDto, StatsService } from './stats.service';

@Controller('stats')
@UseGuards(JwtAuthGuard)
export class StatsController {
  constructor(private readonly stats: StatsService) {}

  /** Error-type shares, hardest sentences and weekly trend (FR-063); 400 for a bad window. */
  @Get()
  get(@CurrentUserId() userId: string, @Query('from') from?: unknown, @Query('to') to?: unknown): Promise<StatsDto> {
    return this.stats.stats(userId, { from, to });
  }
}
