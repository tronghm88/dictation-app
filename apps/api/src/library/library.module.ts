import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { VideosModule } from '../videos/videos.module';
import { LibraryController } from './library.controller';

/** Learner side of the master library and per-user limits (spec 004). */
@Module({
  imports: [AuthModule, VideosModule],
  controllers: [LibraryController],
})
export class LibraryModule {}
