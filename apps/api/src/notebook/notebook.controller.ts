import { Body, Controller, Get, HttpCode, Post, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { CurrentUserId, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { validateBody } from '../common/http/validate';
import { REVIEW_SCHEMA, SAVE_ENTRY_SCHEMA } from './notebook-schemas';
import { type CardDto, type NotebookEntryDto, NotebookService, type SaveInput } from './notebook.service';

/** Notebook, due cards and reviews (F-24..F-27). Invalid bodies → 400 problem. */
@Controller()
@UseGuards(JwtAuthGuard)
export class NotebookController {
  constructor(private readonly notebook: NotebookService) {}

  /** 201 new entry with a card in box 1; 200 the entry that was already saved. */
  @Post('notebook')
  async save(
    @CurrentUserId() userId: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<NotebookEntryDto> {
    const { entry, created } = await this.notebook.save(userId, validateBody<SaveInput>(SAVE_ENTRY_SCHEMA, body));
    res.status(created ? 201 : 200);
    return entry;
  }

  @Get('notebook')
  list(@CurrentUserId() userId: string): Promise<NotebookEntryDto[]> {
    return this.notebook.list(userId);
  }

  @Get('cards/due')
  due(@CurrentUserId() userId: string): Promise<CardDto[]> {
    return this.notebook.dueCards(userId);
  }

  @Post('reviews')
  @HttpCode(200)
  review(@CurrentUserId() userId: string, @Body() body: unknown): Promise<CardDto> {
    const { cardId, remembered } = validateBody<{ cardId: string; remembered: boolean }>(REVIEW_SCHEMA, body);
    return this.notebook.review(userId, cardId, remembered);
  }
}
