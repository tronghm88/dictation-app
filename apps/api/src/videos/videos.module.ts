import { Module } from '@nestjs/common';
import { AudioModule } from '../audio/audio.module';
import { AuthModule } from '../auth/auth.module';
import { VideosController } from './videos.controller';
import { VideosService } from './videos.service';

@Module({
  imports: [AuthModule, AudioModule],
  controllers: [VideosController],
  providers: [VideosService],
})
export class VideosModule {}
