import { Body, Controller, Delete, Get, HttpCode, Param, Post, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { CurrentUserId, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ProblemException } from '../common/http/problem';
import { validateBody } from '../common/http/validate';
import { toVideoDto, type VideoDto, VideosService } from './videos.service';
import { parseYoutubeId } from './youtube-id';

const ADD_SCHEMA = {
  type: 'object',
  required: ['url'],
  properties: { url: { type: 'string', maxLength: 2048 } },
} as const;

/** `POST /videos`, `GET /videos` and `DELETE /videos/{id}` (contracts/public-api.openapi.yaml). */
@Controller('videos')
@UseGuards(JwtAuthGuard)
export class VideosController {
  constructor(private readonly videos: VideosService) {}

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
    return toVideoDto(video, states.get(video.id));
  }

  @Get()
  async list(@CurrentUserId() userId: string): Promise<VideoDto[]> {
    const videos = await this.videos.list(userId);
    const states = await this.videos.lessonStates(userId, videos);
    return videos.map((v) => toVideoDto(v, states.get(v.id)));
  }

  /** 204 deleted or cancelled; 404 not own; 409 already_started; 502 audio store down (spec 004 FR-028a, 002 FR-027). */
  @Delete(':id')
  @HttpCode(204)
  async delete(@CurrentUserId() userId: string, @Param('id') id: string): Promise<void> {
    await this.videos.delete(userId, id);
  }
}
