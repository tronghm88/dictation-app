import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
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
  type LibraryMetaInput,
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

/** spec 004 FR-009a: 1–100 lesson ids of one learner. */
const MOVE_SCHEMA = {
  type: 'object',
  required: ['userId', 'videoIds'],
  additionalProperties: false,
  properties: {
    userId: { type: 'string', format: 'uuid' },
    videoIds: { type: 'array', minItems: 1, maxItems: 100, uniqueItems: true, items: { type: 'string', format: 'uuid' } },
  },
} as const;

/** fast 20261216-212457: 1–100 library lesson ids; `categoryId: null` clears the category. */
const SET_CATEGORY_SCHEMA = {
  type: 'object',
  required: ['videoIds', 'categoryId'],
  additionalProperties: false,
  properties: {
    videoIds: { type: 'array', minItems: 1, maxItems: 100, uniqueItems: true, items: { type: 'string', format: 'uuid' } },
    categoryId: { type: ['string', 'null'], format: 'uuid' },
  },
} as const;

/** spec 004 FR-009, FR-009b */
const REMOVE_SCHEMA = {
  type: 'object',
  required: ['mode'],
  additionalProperties: false,
  properties: { mode: { enum: ['return', 'delete'] } },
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

  // ---- spec 004 US5: move / remove / return ----

  /** 200 `{ moved }`; all or nothing: 404, 409 not_ready, 409 already_in_library. */
  @Post('move')
  @HttpCode(200)
  move(@Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @Req() req: Request): Promise<{ moved: number }> {
    const { userId, videoIds } = validateBody<{ userId: string; videoIds: string[] }>(MOVE_SCHEMA, body, 422);
    return this.library.move(userId, videoIds, { adminId: admin.adminId, ip: req.ip });
  }

  /** 200 `{ mode }`; 409 cannot_return; 502 audio_store_unavailable (nothing changed). */
  @Post(':id/remove')
  @HttpCode(200)
  remove(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentAdmin() admin: AdminIdentity,
    @Req() req: Request,
  ): Promise<{ mode: 'return' | 'delete' }> {
    const { mode } = validateBody<{ mode: 'return' | 'delete' }>(REMOVE_SCHEMA, body, 422);
    return this.library.remove(id, mode, { adminId: admin.adminId, ip: req.ip });
  }

  // ---- spec 004 US7: level estimate on request ----

  /** 202 `{ jobId }` of an `estimate_level` job; 409 not_ready. */
  @Post(':id/estimate-level')
  @HttpCode(202)
  estimateLevel(
    @Param('id') id: string,
    @CurrentAdmin() admin: AdminIdentity,
    @Req() req: Request,
  ): Promise<{ jobId: string }> {
    return this.library.estimateLevel(id, { adminId: admin.adminId, ip: req.ip });
  }

  // --- spec 004 US6 (T061) ---

  /** 200 `{ updated }`; all or nothing: 404 not_found or category_not_found. */
  @Put('category')
  setCategory(
    @Body() body: unknown,
    @CurrentAdmin() admin: AdminIdentity,
    @Req() req: Request,
  ): Promise<{ updated: number }> {
    const { videoIds, categoryId } = validateBody<{ videoIds: string[]; categoryId: string | null }>(
      SET_CATEGORY_SCHEMA,
      body,
      422,
    );
    return this.library.setCategory(videoIds, categoryId, { adminId: admin.adminId, ip: req.ip });
  }

  /** 200 item; 404 not a library lesson or `category_not_found`; 422 `invalid_tags`. */
  @Put(':id/meta')
  setMeta(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentAdmin() admin: AdminIdentity,
    @Req() req: Request,
  ): Promise<AdminLibraryItemDto> {
    const meta = validateBody<LibraryMetaInput>(LIBRARY_META_SCHEMA, body, 422);
    return this.library.setMeta(id, meta, { adminId: admin.adminId, ip: req.ip });
  }
}

/**
 * `LibraryMetaRequest` (also the body of a suggestion approval). Tag count and length are checked
 * after normalising (`normaliseTags`, `422 invalid_tags`); the schema only bounds the raw input.
 */
export const LIBRARY_META_SCHEMA = {
  type: 'object',
  required: ['categoryId', 'cefrLevel', 'tags'],
  additionalProperties: false,
  properties: {
    categoryId: { type: ['string', 'null'], format: 'uuid' },
    cefrLevel: { enum: ['A1', 'A2', 'B1', 'B2', 'C1', 'C2', null] },
    tags: { type: 'array', maxItems: 100, items: { type: 'string', maxLength: 200 } },
  },
} as const;

const TAGS_QUERY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: { prefix: { type: 'string', maxLength: 40 } },
} as const;

/** `GET /admin/tags?prefix=`: tag suggestions of library lessons (spec 004 FR-034). */
@Controller('admin/tags')
@UseGuards(AdminSessionGuard)
export class AdminTagsController {
  constructor(private readonly library: AdminLibraryService) {}

  @Get()
  async list(@Query() query: unknown): Promise<{ items: string[] }> {
    const { prefix } = validateBody<{ prefix?: string }>(TAGS_QUERY_SCHEMA, query, 400);
    return { items: await this.library.tags(prefix) };
  }
}
