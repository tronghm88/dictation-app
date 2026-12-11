import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { CurrentUserId, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { type LessonDto, LessonsService } from './lessons.service';

/** `GET /videos/{id}/lesson` — everything needed to practise a ready video (research R15). */
@Controller('videos')
@UseGuards(JwtAuthGuard)
export class LessonsController {
  constructor(private readonly lessons: LessonsService) {}

  /** 404 not the learner's video; 409 not ready. The response is gzip-compressed (LessonsModule). */
  @Get(':id/lesson')
  getLesson(@CurrentUserId() userId: string, @Param('id') id: string): Promise<LessonDto> {
    return this.lessons.getLesson(userId, id);
  }
}
