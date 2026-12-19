import { Module } from '@nestjs/common';
import { AudioModule } from '../audio/audio.module';
import { AuthModule } from '../auth/auth.module';
import { LessonEditorModule } from '../lesson-editor/lesson-editor.module';
import { AudioUploadController } from './audio-upload.controller';
import { QuotaService } from './quota.service';
import { VideosController } from './videos.controller';
import { VideosService } from './videos.service';

@Module({
  imports: [AuthModule, AudioModule, LessonEditorModule],
  controllers: [AudioUploadController, VideosController],
  providers: [VideosService, QuotaService],
  exports: [QuotaService, VideosService],
})
export class VideosModule {}
