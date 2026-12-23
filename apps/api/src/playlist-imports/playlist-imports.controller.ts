import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { PlaylistItemState } from '@prisma/client';
import type { Request } from 'express';
import type { AdminIdentity } from '../admin/admin-auth.service';
import { AdminSessionGuard, CurrentAdmin } from '../admin/admin-session.guard';
import { validateBody } from '../common/http/validate';
import {
  type CreateImportInput,
  type PlaylistImportDetailDto,
  type PlaylistImportDto,
  type PlaylistImportListDto,
  PlaylistImportsService,
} from './playlist-imports.service';

/** contracts/admin-api.md: exactly one of categoryId and newCategoryName (checked by the service). */
const CREATE_SCHEMA = {
  type: 'object',
  required: ['url'],
  additionalProperties: false,
  properties: {
    url: { type: 'string', minLength: 1, maxLength: 500 },
    categoryId: { type: 'string', format: 'uuid' },
    newCategoryName: { type: 'string', minLength: 1, maxLength: 60 },
  },
} as const;

const ITEMS_QUERY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    state: { enum: ['waiting', 'processing', 'ready', 'failed', 'left_out', 'dropped'] },
    page: { type: 'string', pattern: '^[1-9][0-9]{0,5}$' },
  },
} as const;

/**
 * Playlist and channel imports (spec 006 Story 3, contracts/admin-api.md). Admin session only;
 * `AdminSessionGuard` also checks the Origin of every change. Learner and moderator accounts
 * never reach it (they have no admin session). Not behind LIBRARY_ENABLED: the admin builds the
 * library while it is off.
 */
@Controller('admin/playlist-imports')
@UseGuards(AdminSessionGuard)
export class PlaylistImportsController {
  constructor(private readonly imports: PlaylistImportsService) {}

  /** 201 listing; 422 not_a_list / validation; 404 category_not_found; 409 import_already_active. */
  @Post()
  create(@Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @Req() req: Request): Promise<PlaylistImportDto> {
    const input = validateBody<CreateImportInput>(CREATE_SCHEMA, body, 422);
    return this.imports.create(input, actor(admin, req));
  }

  @Get()
  list(): Promise<PlaylistImportListDto> {
    return this.imports.list();
  }

  /** 200 with a page of 50 items; 404 import_not_found. */
  @Get(':id')
  get(@Param('id') id: string, @Query() query: unknown): Promise<PlaylistImportDetailDto> {
    const q = validateBody<{ state?: PlaylistItemState; page?: string }>(ITEMS_QUERY_SCHEMA, query, 400);
    return this.imports.get(id, q.state, q.page ? Number(q.page) : 1);
  }

  @Post(':id/confirm')
  @HttpCode(200)
  confirm(@Param('id') id: string, @CurrentAdmin() admin: AdminIdentity, @Req() req: Request): Promise<PlaylistImportDto> {
    return this.imports.confirm(id, actor(admin, req));
  }

  @Post(':id/pause')
  @HttpCode(200)
  pause(@Param('id') id: string, @CurrentAdmin() admin: AdminIdentity, @Req() req: Request): Promise<PlaylistImportDto> {
    return this.imports.pause(id, actor(admin, req));
  }

  @Post(':id/resume')
  @HttpCode(200)
  resume(@Param('id') id: string, @CurrentAdmin() admin: AdminIdentity, @Req() req: Request): Promise<PlaylistImportDto> {
    return this.imports.resume(id, actor(admin, req));
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@Param('id') id: string, @CurrentAdmin() admin: AdminIdentity, @Req() req: Request): Promise<PlaylistImportDto> {
    return this.imports.cancel(id, actor(admin, req));
  }

  @Post(':id/failures-seen')
  @HttpCode(204)
  async failuresSeen(@Param('id') id: string): Promise<void> {
    await this.imports.failuresSeen(id);
  }

  /** 204 for list_failed / awaiting_confirmation; 409 invalid_state otherwise. */
  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id') id: string, @CurrentAdmin() admin: AdminIdentity, @Req() req: Request): Promise<void> {
    await this.imports.remove(id, actor(admin, req));
  }
}

function actor(admin: AdminIdentity, req: Request): { adminId: string; ip?: string } {
  return { adminId: admin.adminId, ip: req.ip };
}
