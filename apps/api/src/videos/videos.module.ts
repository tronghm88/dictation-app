import { Module } from '@nestjs/common';
import { AudioModule } from '../audio/audio.module';
import { AuthModule } from '../auth/auth.module';
import { LessonEditorModule } from '../lesson-editor/lesson-editor.module';
import { AudioUploadController } from './audio-upload.controller';
import { MyCategoriesController } from './my-categories.controller';
import { MyCategoriesService } from './my-categories.service';
import { QuotaService } from './quota.service';
import { VideosController } from './videos.controller';
import { VideosService } from './videos.service';

@Module({
  imports: [AuthModule, AudioModule, LessonEditorModule],
  controllers: [AudioUploadController, VideosController, MyCategoriesController],
  providers: [VideosService, QuotaService, MyCategoriesService],
  exports: [QuotaService, VideosService],
})
export class VideosModule {}
