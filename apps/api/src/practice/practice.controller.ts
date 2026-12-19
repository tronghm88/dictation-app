import { Body, Controller, HttpCode, Param, Patch, Post, Put, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { CurrentUserId, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { validateBody } from '../common/http/validate';
import { type AttemptProgressDto, type ProgressUpdate, toAttemptProgress } from './attempt-progress';
import {
  FINISH_SCHEMA,
  PROGRESS_PATCH_SCHEMA,
  PROGRESS_SCHEMA,
  START_ATTEMPT_SCHEMA,
  START_SESSION_SCHEMA,
} from './practice-schemas';
import { type AttemptResultDto, type FinishInput, PracticeService } from './practice.service';

/**
 * Sessions, attempts and lesson position (contracts/public-api.openapi.yaml, research R11).
 * Invalid bodies → 400 problem; typed text is accepted only once, in `finish`. Attempt and
 * progress calls may carry the `timelineVersion` the client loaded: a stale one →
 * `409 lesson_updated` (spec 005 FR-032).
 */
@Controller()
@UseGuards(JwtAuthGuard)
export class PracticeController {
  constructor(private readonly practice: PracticeService) {}

  @Post('sessions')
  startSession(@CurrentUserId() userId: string, @Body() body: unknown): Promise<{ id: string }> {
    const { videoId } = validateBody<{ videoId: string }>(START_SESSION_SCHEMA, body);
    return this.practice.startSession(userId, videoId);
  }

  @Post('sessions/:id/end')
  @HttpCode(204)
  async endSession(@CurrentUserId() userId: string, @Param('id') id: string): Promise<void> {
    await this.practice.endSession(userId, id);
  }

  /** 201 new attempt; 200 the in-progress attempt of this sentence, for resume (FR-032b). */
  @Post('attempts')
  async startAttempt(
    @CurrentUserId() userId: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AttemptProgressDto> {
    const { sessionId, segmentId, timelineVersion } = validateBody<{
      sessionId: string;
      segmentId: string;
      timelineVersion?: number;
    }>(START_ATTEMPT_SCHEMA, body);
    const { attempt, created } = await this.practice.startAttempt(userId, sessionId, segmentId, timelineVersion);
    res.status(created ? 201 : 200);
    return toAttemptProgress(attempt);
  }

  @Patch('attempts/:id')
  @HttpCode(204)
  async saveProgress(@CurrentUserId() userId: string, @Param('id') id: string, @Body() body: unknown): Promise<void> {
    const { timelineVersion, ...update } = validateBody<ProgressUpdate & { timelineVersion?: number }>(
      PROGRESS_PATCH_SCHEMA,
      body,
    );
    await this.practice.saveProgress(userId, id, update, timelineVersion);
  }

  @Post('attempts/:id/finish')
  @HttpCode(200)
  finish(@CurrentUserId() userId: string, @Param('id') id: string, @Body() body: unknown): Promise<AttemptResultDto> {
    return this.practice.finish(userId, id, validateBody<FinishInput>(FINISH_SCHEMA, body));
  }

  /** Restart lesson (FR-032a): new pass at sentence 0; old attempts are kept. 404 / 409 like the lesson. */
  @Post('videos/:videoId/restart')
  @HttpCode(204)
  async restartLesson(@CurrentUserId() userId: string, @Param('videoId') videoId: string): Promise<void> {
    await this.practice.restartLesson(userId, videoId);
  }

  @Put('progress/:videoId')
  @HttpCode(204)
  async saveLessonProgress(
    @CurrentUserId() userId: string,
    @Param('videoId') videoId: string,
    @Body() body: unknown,
  ): Promise<void> {
    const { currentSegmentIdx, timelineVersion } = validateBody<{ currentSegmentIdx: number; timelineVersion?: number }>(
      PROGRESS_SCHEMA,
      body,
    );
    await this.practice.saveLessonProgress(userId, videoId, currentSegmentIdx, timelineVersion);
  }
}
