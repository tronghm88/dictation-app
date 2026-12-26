import { Body, Controller, Get, HttpCode, Post, Query, UseGuards } from '@nestjs/common';
import { CurrentUserId, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ProblemException } from '../common/http/problem';
import { validateBody } from '../common/http/validate';
import { type HomeNextDto, HomeService } from './home.service';
import { type HomeEvent, TotalsService } from './totals.service';
import { type HomeWeekDto, WeekService } from './week.service';

const EVENT_SCHEMA = {
  type: 'object',
  required: ['event'],
  additionalProperties: false,
  properties: { event: { type: 'string', enum: ['visit', 'exercise'] } },
} as const;

/** The learner's home page (spec 010, contracts/home-api.md). */
@Controller('home')
@UseGuards(JwtAuthGuard)
export class HomeController {
  constructor(
    private readonly home: HomeService,
    private readonly weeks: WeekService,
    private readonly totals: TotalsService,
  ) {}

  @Post('events')
  @HttpCode(204)
  async add(@CurrentUserId() userId: string, @Body() body: unknown): Promise<void> {
    await this.totals.add(userId, validateBody<{ event: HomeEvent }>(EVENT_SCHEMA, body).event);
  }

  @Get('week')
  week(@CurrentUserId() userId: string): Promise<HomeWeekDto> {
    return this.weeks.get(userId);
  }

  @Get()
  next(@CurrentUserId() userId: string, @Query('dictation') dictation?: string): Promise<HomeNextDto> {
    if (dictation !== 'true' && dictation !== 'false') {
      throw new ProblemException(400, { code: 'validation_error', detail: 'dictation must be true or false' });
    }
    return this.home.next(userId, dictation === 'true');
  }
}
