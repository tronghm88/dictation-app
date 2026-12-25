import { Module } from '@nestjs/common';
import { AudioModule } from '../audio/audio.module';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { AdminEditorController, AdminReportsController } from '../lesson-editor/admin-editor.controller';
import { EditorAudioService } from '../lesson-editor/editor-audio.service';
import { LessonEditorModule } from '../lesson-editor/lesson-editor.module';
import { AdminAuthController } from './admin-auth.controller';
import { AdminAuthService } from './admin-auth.service';
import { AdminCategoriesController } from './admin-categories.controller';
import { AdminCategoriesService } from './admin-categories.service';
import { AdminJobsController } from './admin-jobs.controller';
import { AdminJobsService } from './admin-jobs.service';
import { AdminLibraryController, AdminTagsController } from './admin-library.controller';
import { AdminLibraryService } from './admin-library.service';
import { AdminSeeder } from './admin-seeder';
import { AdminSessionGuard } from './admin-session.guard';
import { AdminSessionsModule } from './admin-sessions.module';
import { AdminSessionsReaper } from './admin-sessions-reaper';
import { AdminSuggestionsController } from './admin-suggestions.controller';
import { AdminSuggestionsService } from './admin-suggestions.service';
import { AdminUsersController } from './admin-users.controller';
import { AdminUsersService } from './admin-users.service';

/**
 * Admin area (spec 003 US3–US7) under /api/admin. Imports AuthModule only for the shared
 * LoginRateLimiter; AuthModule never imports this module.
 */
@Module({
  imports: [AuditModule, AdminSessionsModule, AuthModule, AudioModule, LessonEditorModule],
  controllers: [
    AdminAuthController,
    AdminUsersController,
    AdminLibraryController,
    // spec 004 US4, US6
    AdminTagsController,
    AdminCategoriesController,
    AdminSuggestionsController,
    // spec 005 US5: the lesson editor and reports for the admin (LessonEditorModule services)
    AdminEditorController,
    AdminReportsController,
    // fast 20261225-073446: the job queue page
    AdminJobsController,
  ],
  providers: [
    // fast 20261225-074000: the admin of ADMIN_EMAIL, created at start-up
    AdminSeeder,
    AdminAuthService,
    AdminSessionGuard,
    AdminUsersService,
    AdminSessionsReaper,
    AdminLibraryService,
    // spec 004 US4, US6
    AdminCategoriesService,
    AdminSuggestionsService,
    // spec 005 US5
    EditorAudioService,
    // fast 20261225-073446
    AdminJobsService,
  ],
  // spec 006: the playlist import module puts its admin routes behind the same session guard
  exports: [AdminAuthService, AdminSessionGuard],
})
export class AdminModule {}
