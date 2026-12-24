import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import type { AdminIdentity } from '../admin/admin-auth.service';
import { AdminSessionGuard, CurrentAdmin } from '../admin/admin-session.guard';
import type { EditorActor } from '../lesson-editor/editor-types';
import { type EditorQuizDto, type EditorQuizQuestionDto, QuizEditorService } from './quiz-editor.service';
import { type AdminQuizReportDto, type QuizReportPageDto, QuizReportsService } from './quiz-reports.service';

type AdminActor = Extract<EditorActor, { kind: 'admin' }>;
const actor = (admin: AdminIdentity, ip?: string): AdminActor => ({
  kind: 'admin',
  adminId: admin.adminId,
  ...(ip ? { ip } : {}),
});

/**
 * Admin quiz routes (spec 007 contracts/staff-api.md): the admin session cookie only; they work
 * while `LIBRARY_ENABLED` is off. Same service and bodies as the moderator routes, and reports
 * also carry the reporter's name and email.
 */
@Controller('admin')
@UseGuards(AdminSessionGuard)
export class AdminQuizController {
  constructor(
    private readonly editor: QuizEditorService,
    private readonly reports: QuizReportsService,
  ) {}

  @Get('library/:videoId/editor/quiz')
  read(@Param('videoId') videoId: string): Promise<EditorQuizDto> {
    return this.editor.read(videoId);
  }

  @Post('library/:videoId/editor/quiz/recreate')
  @HttpCode(202)
  recreate(
    @CurrentAdmin() admin: AdminIdentity,
    @Param('videoId') videoId: string,
    @Req() req: Request,
  ): Promise<{ jobId: string }> {
    return this.editor.recreate(actor(admin, req.ip), videoId);
  }

  @Put('quiz-questions/:questionId')
  @HttpCode(200)
  edit(
    @CurrentAdmin() admin: AdminIdentity,
    @Param('questionId') questionId: string,
    @Body() body: unknown,
    @Req() req: Request,
  ): Promise<EditorQuizQuestionDto> {
    return this.editor.edit(actor(admin, req.ip), questionId, body);
  }

  @Delete('quiz-questions/:questionId')
  @HttpCode(204)
  remove(
    @CurrentAdmin() admin: AdminIdentity,
    @Param('questionId') questionId: string,
    @Req() req: Request,
  ): Promise<void> {
    return this.editor.remove(actor(admin, req.ip), questionId);
  }

  @Get('quiz-reports')
  list(@Query() query: unknown): Promise<QuizReportPageDto<AdminQuizReportDto>> {
    return this.reports.list('admin', query);
  }

  @Put('quiz-reports/:reportId/status')
  @HttpCode(200)
  setStatus(
    @CurrentAdmin() admin: AdminIdentity,
    @Param('reportId') reportId: string,
    @Body() body: unknown,
    @Req() req: Request,
  ): Promise<AdminQuizReportDto> {
    return this.reports.setStatus(actor(admin, req.ip), reportId, body);
  }
}
