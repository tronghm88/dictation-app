import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { CurrentUserId, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ProblemException } from '../common/http/problem';
import { validateBody } from '../common/http/validate';
import { SegmentReportsService } from '../lesson-editor/reports.service';
import { normaliseTags } from '../library/tags';
import {
  type AudioUrlDto,
  type LibraryListFilter,
  toVideoDto,
  type VideoDto,
  type VideoOriginFilter,
  VideosService,
} from './videos.service';
import { parseYoutubeId } from './youtube-id';

const ADD_SCHEMA = {
  type: 'object',
  required: ['url'],
  properties: { url: { type: 'string', maxLength: 2048 } },
} as const;

/**
 * `GET /videos` query: `origin` and the library filters `categoryId`, `level`, `tag` (repeatable;
 * a single `tag` arrives as a string) of spec 004 US6.
 */
const LIST_QUERY_SCHEMA = {
  type: 'object',
  properties: {
    origin: { enum: ['mine', 'library'] },
    categoryId: { anyOf: [{ type: 'string', format: 'uuid' }, { const: 'none' }] },
    level: { enum: ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] },
    tag: {
      oneOf: [
        { type: 'string', minLength: 1, maxLength: 40 },
        { type: 'array', maxItems: 10, items: { type: 'string', minLength: 1, maxLength: 40 } },
      ],
    },
  },
} as const;

interface ListQuery {
  origin?: VideoOriginFilter;
  categoryId?: string;
  level?: LibraryListFilter['level'];
  tag?: string | string[];
}

/** `POST /videos`, `GET /videos` and `DELETE /videos/{id}` (contracts/public-api.openapi.yaml). */
@Controller('videos')
@UseGuards(JwtAuthGuard)
export class VideosController {
  constructor(
    private readonly videos: VideosService,
    private readonly reports: SegmentReportsService,
  ) {}

  /** 201 new video queued; 200 the learner already has it (no new job, F-02); 422 invalid link. */
  @Post()
  async add(
    @CurrentUserId() userId: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<VideoDto> {
    const { url } = validateBody<{ url: string }>(ADD_SCHEMA, body, 422);
    const youtubeId = parseYoutubeId(url);
    if (!youtubeId) {
      throw new ProblemException(422, {
        code: 'invalid_youtube_url',
        detail: 'This is not a valid YouTube video link',
      });
    }
    const { video, created } = await this.videos.add(userId, youtubeId);
    res.status(created ? 201 : 200);
    const states = await this.videos.lessonStates(userId, [video]);
    return toVideoDto(video, userId, states.get(video.id));
  }

  @Get()
  async list(@CurrentUserId() userId: string, @Query() query: unknown): Promise<VideoDto[]> {
    const q = validateBody<ListQuery>(LIST_QUERY_SCHEMA, query, 422);
    const tags = q.tag === undefined ? [] : normaliseTags(typeof q.tag === 'string' ? [q.tag] : q.tag);
    const videos = await this.videos.list(userId, q.origin, { categoryId: q.categoryId, level: q.level, tags });
    const [states, openReports, practice] = await Promise.all([
      this.videos.lessonStates(userId, videos),
      this.reports.openReportsForModerator(userId, videos),
      this.videos.practice(userId, videos),
    ]);
    // spec 005 FR-009: `openReports` on library lessons, for moderators only
    // spec 007 FR-034: the state of both exercises, while the quiz is on
    return videos.map((v) => {
      const state = practice?.get(v.id);
      const dto = { ...toVideoDto(v, userId, states.get(v.id)), ...(state ? { practice: state } : {}) };
      const open = openReports?.get(v.id);
      return open === undefined ? dto : { ...dto, openReports: open };
    });
  }

  /** Short-lived play link of an audio lesson (spec 002 FR-024b); never cached. */
  @Get(':id/audio')
  @Header('Cache-Control', 'no-store')
  audio(@CurrentUserId() userId: string, @Param('id') id: string): Promise<AudioUrlDto> {
    return this.videos.audioUrl(userId, id);
  }

  /** 201 `{ status: pending }`; 404 not own or no library; 409 not_ready / already_suggested / already_in_library (spec 004 FR-014). */
  @Post(':id/suggest')
  suggest(@CurrentUserId() userId: string, @Param('id') id: string): Promise<{ status: 'pending' }> {
    return this.videos.suggest(userId, id);
  }

  /** 204 deleted or cancelled; 404 not own; 409 already_started; 502 audio store down (spec 004 FR-028a, 002 FR-027). */
  @Delete(':id')
  @HttpCode(204)
  async delete(@CurrentUserId() userId: string, @Param('id') id: string): Promise<void> {
    await this.videos.delete(userId, id);
  }
}
