import { type MiddlewareConsumer, Module, type NestModule, RequestMethod } from '@nestjs/common';
import compression from 'compression';
import { AuthModule } from '../auth/auth.module';
import { LessonsController } from './lessons.controller';
import { LessonsService } from './lessons.service';
import { SegmentsController } from './segments.controller';

@Module({
  imports: [AuthModule],
  controllers: [LessonsController, SegmentsController],
  providers: [LessonsService],
})
export class LessonsModule implements NestModule {
  /** The lesson is the one large learner response: gzip it (research R15, NFR-07). */
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(compression()).forRoutes({ path: 'videos/:id/lesson', method: RequestMethod.GET });
  }
}
