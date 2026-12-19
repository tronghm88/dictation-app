import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { LessonEditorService } from './lesson-editor.service';
import { ModerationController } from './moderation.controller';
import { ModerationReportsController } from './moderation-reports.controller';
import { SegmentReportsService } from './reports.service';
import { TimelineWriter } from './timeline-writer';

/**
 * The lesson editor (spec 005 US2, research R2): one actor-agnostic service. The moderator routes
 * live here; the admin editor routes (US5) import this module and call `LessonEditorService`.
 */
@Module({
  imports: [AuthModule, AuditModule],
  controllers: [ModerationController, ModerationReportsController],
  providers: [LessonEditorService, TimelineWriter, SegmentReportsService],
  exports: [LessonEditorService, SegmentReportsService],
})
export class LessonEditorModule {}
