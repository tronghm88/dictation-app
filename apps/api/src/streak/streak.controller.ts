import { Body, Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { CurrentUserId, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { validateBody } from '../common/http/validate';
import { MAX_CALL_S } from './activity-budget';
import { ActivityService } from './activity.service';
import { type StreakDto, StreakService } from './streak.service';

const ACTIVITY_SCHEMA = {
  type: 'object',
  required: ['activeSeconds', 'kind'],
  additionalProperties: false,
  properties: {
    activeSeconds: { type: 'integer', minimum: 1, maximum: MAX_CALL_S },
    kind: { type: 'string', enum: ['dictation', 'flashcards', 'quiz', 'shadowing'] },
  },
} as const;

/** Active time and streak (F-38..F-40). Invalid bodies → 400 problem. */
@Controller()
@UseGuards(JwtAuthGuard)
export class StreakController {
  constructor(
    private readonly activity: ActivityService,
    private readonly streak: StreakService,
  ) {}

  /** `kind` is part of the contract; all kinds count the same (FR-071), so it is not stored. */
  @Post('activity')
  @HttpCode(204)
  async add(@CurrentUserId() userId: string, @Body() body: unknown): Promise<void> {
    const { activeSeconds } = validateBody<{ activeSeconds: number; kind: string }>(ACTIVITY_SCHEMA, body);
    await this.activity.add(userId, activeSeconds);
  }

  @Get('streak')
  get(@CurrentUserId() userId: string): Promise<StreakDto> {
    return this.streak.get(userId);
  }
}
