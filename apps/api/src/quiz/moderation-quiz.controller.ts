import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { CurrentUserId, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ModeratorGuard } from '../auth/moderator.guard';
import type { EditorActor } from '../lesson-editor/editor-types';
import { type EditorQuizDto, type EditorQuizQuestionDto, QuizEditorService } from './quiz-editor.service';
import { type QuizReportDto, type QuizReportPageDto, QuizReportsService } from './quiz-reports.service';

type Moderator = Extract<EditorActor, { kind: 'moderator' }>;
const moderator = (userId: string, ip?: string): Moderator => ({ kind: 'moderator', userId, ...(ip ? { ip } : {}) });

/**
 * Moderator quiz routes (spec 007 contracts/staff-api.md): a learner JWT of a moderator, checked
 * on every request; `404` while `LIBRARY_ENABLED` is off. Library lessons only.
 */
@Controller('moderation')
@UseGuards(JwtAuthGuard, ModeratorGuard)
export class ModerationQuizController {
  constructor(
    private readonly editor: QuizEditorService,
    private readonly reports: QuizReportsService,
  ) {}

  @Get('lessons/:videoId/quiz')
  read(@Param('videoId') videoId: string): Promise<EditorQuizDto> {
    return this.editor.read(videoId);
  }

  @Post('lessons/:videoId/quiz/recreate')
  @HttpCode(202)
  recreate(
    @CurrentUserId() userId: string,
    @Param('videoId') videoId: string,
    @Req() req: Request,
  ): Promise<{ jobId: string }> {
    return this.editor.recreate(moderator(userId, req.ip), videoId);
  }

  @Put('quiz-questions/:questionId')
  @HttpCode(200)
  edit(
    @CurrentUserId() userId: string,
    @Param('questionId') questionId: string,
    @Body() body: unknown,
    @Req() req: Request,
  ): Promise<EditorQuizQuestionDto> {
    return this.editor.edit(moderator(userId, req.ip), questionId, body);
  }

  @Delete('quiz-questions/:questionId')
  @HttpCode(204)
  remove(
    @CurrentUserId() userId: string,
    @Param('questionId') questionId: string,
    @Req() req: Request,
  ): Promise<void> {
    return this.editor.remove(moderator(userId, req.ip), questionId);
  }

  @Get('quiz-reports')
  list(@Query() query: unknown): Promise<QuizReportPageDto<QuizReportDto>> {
    return this.reports.list('moderator', query);
  }

  @Put('quiz-reports/:reportId/status')
  @HttpCode(200)
  setStatus(
    @CurrentUserId() userId: string,
    @Param('reportId') reportId: string,
    @Body() body: unknown,
    @Req() req: Request,
  ): Promise<QuizReportDto> {
    return this.reports.setStatus(moderator(userId, req.ip), reportId, body);
  }
}
