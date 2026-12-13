import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { SuggestionStatus } from '@prisma/client';
import type { Request } from 'express';
import { validateBody } from '../common/http/validate';
import type { AdminIdentity } from './admin-auth.service';
import { LIBRARY_META_SCHEMA } from './admin-library.controller';
import type { LibraryMetaInput } from './admin-library.service';
import { AdminSessionGuard, CurrentAdmin } from './admin-session.guard';
import {
  type AdminSuggestionDetailDto,
  type AdminSuggestionPageDto,
  AdminSuggestionsService,
  type ApproveResultDto,
} from './admin-suggestions.service';

const LIST_QUERY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: { status: { enum: ['pending', 'approved', 'rejected'] } },
} as const;

/**
 * Learner suggestions for the library (spec 004 US4, contracts/admin-api-delta.md). Admin
 * session only; `AdminSessionGuard` also checks the Origin of every change.
 */
@Controller('admin/suggestions')
@UseGuards(AdminSessionGuard)
export class AdminSuggestionsController {
  constructor(private readonly suggestions: AdminSuggestionsService) {}

  @Get()
  list(@Query() query: unknown): Promise<AdminSuggestionPageDto> {
    const { status } = validateBody<{ status?: SuggestionStatus }>(LIST_QUERY_SCHEMA, query, 400);
    return this.suggestions.list(status);
  }

  @Get(':id')
  get(@Param('id') id: string): Promise<AdminSuggestionDetailDto> {
    return this.suggestions.get(id);
  }

  /** 200; 404; 409 status_changed / already_in_library; 422 invalid_tags; 502 audio store down. */
  @Post(':id/approve')
  @HttpCode(200)
  approve(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentAdmin() admin: AdminIdentity,
    @Req() req: Request,
  ): Promise<ApproveResultDto> {
    const meta = validateBody<LibraryMetaInput>(LIBRARY_META_SCHEMA, body, 422);
    return this.suggestions.approve(id, meta, { adminId: admin.adminId, ip: req.ip });
  }

  /** 200; 404; 409 status_changed. */
  @Post(':id/reject')
  @HttpCode(200)
  async reject(@Param('id') id: string, @CurrentAdmin() admin: AdminIdentity, @Req() req: Request): Promise<void> {
    await this.suggestions.reject(id, { adminId: admin.adminId, ip: req.ip });
  }
}
