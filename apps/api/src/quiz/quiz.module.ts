import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { AdminQuizController } from './admin-quiz.controller';
import { ModerationQuizController } from './moderation-quiz.controller';
import { QuizEditorService } from './quiz-editor.service';
import { QuizReportsService } from './quiz-reports.service';
import { QuizSweeper } from './quiz-sweeper';
import { QuizController } from './quiz.controller';
import { QuizService } from './quiz.service';

/**
 * Listening quiz (spec 007): the learner, moderator and admin routes and the backfill sweeper.
 * AdminModule is imported for the admin session guard.
 */
@Module({
  imports: [AuthModule, AuditModule, AdminModule],
  controllers: [QuizController, ModerationQuizController, AdminQuizController],
  providers: [QuizService, QuizEditorService, QuizReportsService, QuizSweeper],
})
export class QuizModule {}
