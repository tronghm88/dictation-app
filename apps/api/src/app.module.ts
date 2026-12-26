import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { AdminModule } from './admin/admin.module';
import { AudioModule } from './audio/audio.module';
import { AudioSweepModule } from './audio/audio-sweeper';
import { AuthModule } from './auth/auth.module';
import { ConfigModule } from './common/config/config.module';
import { PrismaModule } from './common/db/prisma.service';
import { DevicesModule } from './devices/devices.module';
import { HealthController } from './health.controller';
import { IngestModule } from './ingest/ingest.module';
import { JobsModule } from './jobs/jobs.module';
import { LessonEditorModule } from './lesson-editor/lesson-editor.module';
import { LessonsModule } from './lessons/lessons.module';
import { LibraryModule } from './library/library.module';
import { MeModule } from './me/me.module';
import { MetaModule } from './meta/meta.module';
import { NotebookModule } from './notebook/notebook.module';
import { PlaylistImportsModule } from './playlist-imports/playlist-imports.module';
import { PracticeModule } from './practice/practice.module';
import { HomeModule } from './home/home.module';
import { QuizModule } from './quiz/quiz.module';
import { AiUsageModule } from './ai-usage/ai-usage.module';
import { AiStepModule } from './reports/ai-step.module';
import { ReportsModule } from './reports/reports.module';
import { SettingsModule } from './settings/settings.module';
import { StatsModule } from './stats/stats.module';
import { StreakModule } from './streak/streak.module';
import { VideosModule } from './videos/videos.module';

@Module({
  imports: [
    ConfigModule,
    PrismaModule,
    ScheduleModule.forRoot(),
    AudioModule,
    AudioSweepModule,
    AuthModule,
    DevicesModule,
    JobsModule,
    VideosModule,
    LibraryModule,
    IngestModule,
    LessonsModule,
    PracticeModule,
    NotebookModule,
    StatsModule,
    StreakModule,
    ReportsModule,
    AiStepModule,
    SettingsModule,
    MeModule,
    LessonEditorModule,
    MetaModule,
    AdminModule,
    // spec 006 Story 3: playlist imports and the Dashboard warnings
    PlaylistImportsModule,
    // spec 007: listening quiz (backfill sweeper)
    QuizModule,
    // spec 010: learner home page
    HomeModule,
    // spec 013: the gate of online AI calls
    AiUsageModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
