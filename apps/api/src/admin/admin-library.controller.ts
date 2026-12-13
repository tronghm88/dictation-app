import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Cefr, VideoStatus } from '@prisma/client';
import type { Request } from 'express';
import { ProblemException } from '../common/http/problem';
import { validateBody } from '../common/http/validate';
import { parseYoutubeId } from '../videos/youtube-id';
import {
  type AdminLibraryDetailDto,
  type AdminLibraryItemDto,
  type AdminLibraryPageDto,
  AdminLibraryService,
} from './admin-library.service';
import type { AdminIdentity } from './admin-auth.service';
import { AdminSessionGuard, CurrentAdmin } from './admin-session.guard';

const LIST_QUERY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    q: { type: 'string', minLength: 1, maxLength: 200 },
    categoryId: { type: 'string', format: 'uuid' },
    level: { enum: ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] },
    tag: { type: 'string', minLength: 1, maxLength: 40 },
    status: { enum: ['queued', 'processing', 'ready', 'failed'] },
    removed: { enum: ['true', 'false'] },
    page: { type: 'string', pattern: '^[1-9][0-9]{0,5}$' },
  },
} as const;

const ADD_YOUTUBE_SCHEMA = {
  type: 'object',
  required: ['url'],
  additionalProperties: false,
  properties: { url: { type: 'string', maxLength: 2048 } },
} as const;

interface ListQuery {
  q?: string;
  categoryId?: string;
  level?: Cefr;
  tag?: string;
  status?: VideoStatus;
  removed?: 'true' | 'false';
  page?: string;
}

/**
 * Library lessons for the admin (spec 004 contracts/admin-api-delta.md). Admin session only;
 * `AdminSessionGuard` also checks the Origin of every change. Works with the library on or off.
 */
@Controller('admin/library')
@UseGuards(AdminSessionGuard)
export class AdminLibraryController {
  constructor(private readonly library: AdminLibraryService) {}

  @Get()
  list(@Query() query: unknown): Promise<AdminLibraryPageDto> {
    const q = validateBody<ListQuery>(LIST_QUERY_SCHEMA, query, 400);
    return this.library.list({
      q: q.q,
      categoryId: q.categoryId,
      level: q.level,
      tag: q.tag,
      status: q.status,
      removed: q.removed === 'true',
      page: q.page ? Number(q.page) : 1,
    });
  }

  /** 201 library lesson queued (`origin: admin_link`); 409 already_in_library; 422 invalid link. */
  @Post('youtube')
  addYoutube(
    @Body() body: unknown,
    @CurrentAdmin() admin: AdminIdentity,
    @Req() req: Request,
  ): Promise<AdminLibraryItemDto> {
    const { url } = validateBody<{ url: string }>(ADD_YOUTUBE_SCHEMA, body, 422);
    const youtubeId = parseYoutubeId(url);
    if (!youtubeId) {
      throw new ProblemException(422, { code: 'invalid_youtube_url', detail: 'This is not a valid YouTube video link' });
    }
    return this.library.addYoutube(youtubeId, { adminId: admin.adminId, ip: req.ip });
  }

  @Get(':id')
  get(@Param('id') id: string): Promise<AdminLibraryDetailDto> {
    return this.library.get(id);
  }
}
