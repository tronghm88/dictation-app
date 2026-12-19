import { Body, Controller, Get, HttpCode, Param, Put, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { CurrentUserId, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ModeratorGuard } from '../auth/moderator.guard';
import type {
  EditorActor,
  EditorLessonDto,
  EditorVideoDto,
  TimelineHistoryDto,
  TimelineSaveResultDto,
} from './editor-types';
import { LessonEditorService } from './lesson-editor.service';

/**
 * Moderator editor routes (spec 005 contracts/editor-api.md, research R2): a learner JWT of a
 * moderator, checked on every request; `404` while `LIBRARY_ENABLED` is off. The body of
 * `PUT …/timeline` is limited to 2 MB by its own parser (`app.setup.ts`, `413 payload_too_large`).
 */
@Controller('moderation/lessons')
@UseGuards(JwtAuthGuard, ModeratorGuard)
export class ModerationController {
  constructor(private readonly editor: LessonEditorService) {}

  @Get(':videoId')
  load(@CurrentUserId() userId: string, @Param('videoId') videoId: string): Promise<EditorLessonDto> {
    return this.editor.load(moderatorActor(userId), videoId);
  }

  /** Title, level, category and tags (US3); `409 info_conflict`, `422 invalid_title|invalid_tags`. */
  @Put(':videoId/info')
  @HttpCode(200)
  saveInfo(
    @CurrentUserId() userId: string,
    @Param('videoId') videoId: string,
    @Body() body: unknown,
    @Req() req: Request,
  ): Promise<EditorVideoDto> {
    return this.editor.saveInfo(moderatorActor(userId, req.ip), videoId, body);
  }

  @Put(':videoId/timeline')
  @HttpCode(200)
  saveTimeline(
    @CurrentUserId() userId: string,
    @Param('videoId') videoId: string,
    @Body() body: unknown,
    @Req() req: Request,
  ): Promise<TimelineSaveResultDto> {
    return this.editor.saveTimeline(moderatorActor(userId, req.ip), videoId, body);
  }

  @Get(':videoId/history')
  history(@CurrentUserId() userId: string, @Param('videoId') videoId: string): Promise<TimelineHistoryDto> {
    return this.editor.history(moderatorActor(userId), videoId);
  }
}

function moderatorActor(userId: string, ip?: string): EditorActor {
  return { kind: 'moderator', userId, ...(ip ? { ip } : {}) };
}
