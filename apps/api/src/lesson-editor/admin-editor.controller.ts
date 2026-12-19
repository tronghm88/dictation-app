import { Body, Controller, Get, Header, HttpCode, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import type { AudioUrlDto } from '../audio/audio-link';
import type { AdminIdentity } from '../admin/admin-auth.service';
import { AdminSessionGuard, CurrentAdmin } from '../admin/admin-session.guard';
import { EditorAudioService } from './editor-audio.service';
import type {
  EditorActor,
  EditorLessonDto,
  EditorVideoDto,
  TimelineHistoryDto,
  TimelineSaveResultDto,
} from './editor-types';
import { LessonEditorService } from './lesson-editor.service';
import {
  type AdminSegmentReportDto,
  type SegmentReportCountDto,
  type SegmentReportPageDto,
  SegmentReportsService,
} from './reports.service';

type AdminActor = Extract<EditorActor, { kind: 'admin' }>;

function adminActor(admin: AdminIdentity, ip?: string): AdminActor {
  return { kind: 'admin', adminId: admin.adminId, ...(ip ? { ip } : {}) };
}

/**
 * Admin editor routes (spec 005 US5, FR-025–FR-028, contracts/editor-api.md): the admin session
 * cookie only (`AdminSessionGuard` never reads `Authorization`, so a learner token is refused);
 * they work while `LIBRARY_ENABLED` is off. Same service and answers as `/moderation/lessons/*`,
 * except that `savedBy` shows the full email or "Admin" and only the admin can restore. The bodies
 * of `PUT …/timeline` and `POST …/restore` are limited to 2 MB by their own parser (`app.setup.ts`).
 */
@Controller('admin/library/:videoId')
@UseGuards(AdminSessionGuard)
export class AdminEditorController {
  constructor(
    private readonly editor: LessonEditorService,
    private readonly audio: EditorAudioService,
  ) {}

  @Get('editor')
  load(@CurrentAdmin() admin: AdminIdentity, @Param('videoId') videoId: string): Promise<EditorLessonDto> {
    return this.editor.load(adminActor(admin), videoId);
  }

  @Put('editor/info')
  @HttpCode(200)
  saveInfo(
    @CurrentAdmin() admin: AdminIdentity,
    @Param('videoId') videoId: string,
    @Body() body: unknown,
    @Req() req: Request,
  ): Promise<EditorVideoDto> {
    return this.editor.saveInfo(adminActor(admin, req.ip), videoId, body);
  }

  @Put('editor/timeline')
  @HttpCode(200)
  saveTimeline(
    @CurrentAdmin() admin: AdminIdentity,
    @Param('videoId') videoId: string,
    @Body() body: unknown,
    @Req() req: Request,
  ): Promise<TimelineSaveResultDto> {
    return this.editor.saveTimeline(adminActor(admin, req.ip), videoId, body);
  }

  @Get('editor/history')
  history(@CurrentAdmin() admin: AdminIdentity, @Param('videoId') videoId: string): Promise<TimelineHistoryDto> {
    return this.editor.history(adminActor(admin), videoId);
  }

  /** FR-027: an earlier version saved again as a new version with `restoredFrom`. */
  @Post('editor/restore')
  @HttpCode(200)
  restore(
    @CurrentAdmin() admin: AdminIdentity,
    @Param('videoId') videoId: string,
    @Body() body: unknown,
    @Req() req: Request,
  ): Promise<TimelineSaveResultDto> {
    return this.editor.restore(adminActor(admin, req.ip), videoId, body);
  }

  /** Short-lived play link of a library audio lesson (same answer as `GET /videos/{id}/audio`); never cached. */
  @Get('audio')
  @Header('Cache-Control', 'no-store')
  audioUrl(@Param('videoId') videoId: string): Promise<AudioUrlDto> {
    return this.audio.audioUrl(videoId);
  }
}

/**
 * Admin report routes (spec 005 FR-033–FR-037): the admin session cookie only; they work while
 * `LIBRARY_ENABLED` is off. Admin answers add `reporterName` and `reporterEmail` (FR-034).
 */
@Controller('admin/reports')
@UseGuards(AdminSessionGuard)
export class AdminReportsController {
  constructor(private readonly reports: SegmentReportsService) {}

  /** `?status=open|resolved|dismissed` (default `open`), `?videoId=`, `?page=` (50 groups each). */
  @Get()
  list(@Query() query: unknown): Promise<SegmentReportPageDto<AdminSegmentReportDto>> {
    return this.reports.list('admin', query);
  }

  @Get('count')
  count(): Promise<SegmentReportCountDto> {
    return this.reports.count();
  }

  @Put(':reportId/status')
  @HttpCode(200)
  setStatus(
    @CurrentAdmin() admin: AdminIdentity,
    @Param('reportId') reportId: string,
    @Body() body: unknown,
    @Req() req: Request,
  ): Promise<AdminSegmentReportDto> {
    return this.reports.setStatus(adminActor(admin, req.ip), reportId, body);
  }
}
