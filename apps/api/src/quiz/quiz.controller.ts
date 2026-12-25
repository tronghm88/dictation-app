import { Body, Controller, Get, HttpCode, Param, Patch, Post, Put, UseGuards } from '@nestjs/common';
import type { LessonTab } from '@prisma/client';
import { CurrentUserId, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { validateBody } from '../common/http/validate';
import { QuizEditorService } from './quiz-editor.service';
import { QuizReportsService } from './quiz-reports.service';
import { type QuizDto, QuizService, type SaveTryInput, type TryResultDto, type TryStateDto } from './quiz.service';

/** The shape only (400). Unknown questions and options are checked against the try (422). */
const SAVE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    answers: { type: 'object' },
    positionS: { type: 'number', minimum: 0 },
    listenEnded: { type: 'boolean' },
  },
} as const;

const SHORT_PLAY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['startS'],
  properties: { startS: { type: 'number', minimum: 0 } },
} as const;

const SUBMIT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['confirmBlank'],
  properties: { confirmBlank: { type: 'boolean' } },
} as const;

const TAB_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['tab'],
  properties: { tab: { enum: ['quiz', 'dictation', 'shadowing'] } },
} as const;

/** Learner routes of the listening quiz (spec 007 contracts/learner-api.md). */
@Controller()
@UseGuards(JwtAuthGuard)
export class QuizController {
  constructor(
    private readonly quiz: QuizService,
    private readonly editor: QuizEditorService,
    private readonly reports: QuizReportsService,
  ) {}

  @Get('videos/:videoId/quiz')
  read(@CurrentUserId() userId: string, @Param('videoId') videoId: string): Promise<QuizDto> {
    return this.quiz.read(userId, videoId);
  }

  /** 200 also when the try is new: the call is "give me my try". */
  @Post('videos/:videoId/quiz/tries')
  @HttpCode(200)
  start(@CurrentUserId() userId: string, @Param('videoId') videoId: string): Promise<TryStateDto> {
    return this.quiz.start(userId, videoId);
  }

  @Get('quiz-tries/:tryId')
  result(@CurrentUserId() userId: string, @Param('tryId') tryId: string): Promise<TryResultDto> {
    return this.quiz.result(userId, tryId);
  }

  @Patch('quiz-tries/:tryId')
  async save(
    @CurrentUserId() userId: string,
    @Param('tryId') tryId: string,
    @Body() body: unknown,
  ): Promise<TryStateDto> {
    return this.quiz.save(userId, tryId, validateBody<SaveTryInput>(SAVE_SCHEMA, body));
  }

  @Post('quiz-tries/:tryId/listens')
  @HttpCode(200)
  listen(@CurrentUserId() userId: string, @Param('tryId') tryId: string): Promise<TryStateDto> {
    return this.quiz.listen(userId, tryId);
  }

  @Post('quiz-tries/:tryId/short-plays')
  @HttpCode(200)
  async shortPlay(
    @CurrentUserId() userId: string,
    @Param('tryId') tryId: string,
    @Body() body: unknown,
  ): Promise<TryStateDto> {
    const { startS } = validateBody<{ startS: number }>(SHORT_PLAY_SCHEMA, body);
    return this.quiz.shortPlay(userId, tryId, startS);
  }

  @Post('quiz-tries/:tryId/submit')
  @HttpCode(200)
  async submit(
    @CurrentUserId() userId: string,
    @Param('tryId') tryId: string,
    @Body() body: unknown,
  ): Promise<TryResultDto> {
    const { confirmBlank } = validateBody<{ confirmBlank: boolean }>(SUBMIT_SCHEMA, body);
    return this.quiz.submit(userId, tryId, confirmBlank);
  }

  @Put('videos/:videoId/tab')
  @HttpCode(204)
  async setTab(
    @CurrentUserId() userId: string,
    @Param('videoId') videoId: string,
    @Body() body: unknown,
  ): Promise<void> {
    const { tab } = validateBody<{ tab: LessonTab }>(TAB_SCHEMA, body);
    await this.quiz.setTab(userId, videoId, tab);
  }

  /** A new quiz for an own lesson (FR-037). */
  @Post('videos/:videoId/quiz/recreate')
  @HttpCode(204)
  recreate(@CurrentUserId() userId: string, @Param('videoId') videoId: string): Promise<void> {
    return this.editor.recreateOwn(userId, videoId);
  }

  @Post('quiz-questions/:questionId/report')
  @HttpCode(204)
  report(
    @CurrentUserId() userId: string,
    @Param('questionId') questionId: string,
    @Body() body: unknown,
  ): Promise<void> {
    return this.reports.report(userId, questionId, body);
  }
}
