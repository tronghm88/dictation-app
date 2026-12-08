import { Body, Controller, HttpCode, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { normalizeTokens } from '@dictation/grading';
import type { SegmentReportKind } from '@prisma/client';
import { CurrentUserId, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ProblemException } from '../common/http/problem';
import { validateBody } from '../common/http/validate';
import { type LessonSegmentDto, LessonsService } from './lessons.service';

const CORRECT_SCHEMA = {
  type: 'object',
  required: ['editedText'],
  additionalProperties: false,
  properties: { editedText: { type: ['string', 'null'], maxLength: 1000 } },
} as const;

const REPORT_SCHEMA = {
  type: 'object',
  required: ['kind'],
  additionalProperties: false,
  properties: {
    kind: { type: 'string', enum: ['wrong_answer', 'wrong_proper_noun'] },
    note: { type: 'string', maxLength: 500 },
  },
} as const;

/** `PATCH /segments/{id}` (F-16, FR-030) and `POST /segments/{id}/report` (F-15, H-09). */
@Controller('segments')
@UseGuards(JwtAuthGuard)
export class SegmentsController {
  constructor(private readonly lessons: LessonsService) {}

  /**
   * Corrects the expected answer of the learner's own copy; any number of words. `null`
   * removes the correction. A correction with no words after normalisation is refused (400).
   */
  @Patch(':id')
  correct(@CurrentUserId() userId: string, @Param('id') id: string, @Body() body: unknown): Promise<LessonSegmentDto> {
    const { editedText } = validateBody<{ editedText: string | null }>(CORRECT_SCHEMA, body);
    const text = editedText === null ? null : editedText.trim();
    if (text !== null && normalizeTokens(text).length === 0) {
      throw new ProblemException(400, {
        code: 'validation_error',
        title: 'Invalid request body',
        errors: [{ path: '/editedText', message: 'must contain at least one word' }],
      });
    }
    return this.lessons.correctSegment(userId, id, text);
  }

  @Post(':id/report')
  @HttpCode(204)
  async report(@CurrentUserId() userId: string, @Param('id') id: string, @Body() body: unknown): Promise<void> {
    const { kind, note } = validateBody<{ kind: SegmentReportKind; note?: string }>(REPORT_SCHEMA, body);
    const trimmed = note?.trim();
    await this.lessons.reportSegment(userId, id, kind, trimmed ? trimmed : null);
  }
}
