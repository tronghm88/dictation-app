import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import type { UserStatus } from '@prisma/client';
import type { Request } from 'express';
import type { QuotaSetting } from '../audit/audit.service';
import { ProblemException } from '../common/http/problem';
import { validateBody } from '../common/http/validate';
import type { AdminIdentity } from './admin-auth.service';
import { type AdminUserLessonDto, AdminLibraryService } from './admin-library.service';
import { AdminSessionGuard, CurrentAdmin } from './admin-session.guard';
import { AdminUsersService, type AdminUserDto, type AdminUserPageDto } from './admin-users.service';

const LIST_QUERY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    q: { type: 'string', minLength: 1, maxLength: 320 },
    status: { enum: ['pending', 'active', 'disabled'] },
    moderator: { enum: ['true', 'false'] },
    page: { type: 'string', pattern: '^[1-9][0-9]{0,5}$' },
  },
} as const;

const PASSWORD_SCHEMA = {
  type: 'object',
  required: ['password'],
  additionalProperties: false,
  properties: { password: { type: 'string', minLength: 8, maxLength: 256 } },
} as const;

const DAILY_QUOTA_SCHEMA = {
  type: 'object',
  required: ['mode'],
  additionalProperties: false,
  properties: { mode: { enum: ['default', 'custom', 'unlimited'] }, value: {} },
} as const;

/** `{ enabled: boolean }`: library access and the moderator role (spec 005). */
const ENABLED_SCHEMA = {
  type: 'object',
  required: ['enabled'],
  additionalProperties: false,
  properties: { enabled: { type: 'boolean' } },
} as const;

/** `{ mode: custom, value: 0–1000 }`, `{ mode: default }` or `{ mode: unlimited }`; else `422 invalid_quota`. */
function parseQuotaSetting(body: unknown): QuotaSetting {
  const { mode, value } = validateBody<{ mode: QuotaSetting['mode']; value?: unknown }>(DAILY_QUOTA_SCHEMA, body, 422);
  const invalid = (): never => {
    throw new ProblemException(422, {
      code: 'invalid_quota',
      detail: 'The daily quota must be a whole number from 0 to 1000, "default" or "unlimited".',
    });
  };
  if (mode !== 'custom') return value === undefined ? { mode } : invalid();
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 1000) return invalid();
  return { mode, value };
}

/** User management api (contracts/admin-api.md). Admin session only. */
@Controller('admin/users')
@UseGuards(AdminSessionGuard)
export class AdminUsersController {
  constructor(
    private readonly users: AdminUsersService,
    private readonly library: AdminLibraryService,
  ) {}

  /** spec 004 FR-009a: a learner's own lessons for "move to library"; titles and metadata only. */
  @Get(':id/lessons')
  lessons(@Param('id') id: string): Promise<{ items: AdminUserLessonDto[] }> {
    return this.library.userLessons(id);
  }

  @Get()
  list(@Query() query: unknown): Promise<AdminUserPageDto> {
    const q = validateBody<{ q?: string; status?: UserStatus; moderator?: 'true' | 'false'; page?: string }>(
      LIST_QUERY_SCHEMA,
      query,
      422,
    );
    return this.users.list({
      q: q.q,
      status: q.status,
      moderator: q.moderator === undefined ? undefined : q.moderator === 'true',
      page: q.page ? Number(q.page) : 1,
    });
  }

  @Post(':id/approve')
  @HttpCode(200)
  approve(
    @Param('id') id: string,
    @CurrentAdmin() admin: AdminIdentity,
    @Req() req: Request,
  ): Promise<AdminUserDto> {
    return this.users.approve(id, { adminId: admin.adminId, ip: req.ip });
  }

  @Post(':id/reject')
  @HttpCode(204)
  async reject(
    @Param('id') id: string,
    @CurrentAdmin() admin: AdminIdentity,
    @Req() req: Request,
  ): Promise<void> {
    await this.users.reject(id, { adminId: admin.adminId, ip: req.ip });
  }

  @Post(':id/disable')
  @HttpCode(200)
  disable(
    @Param('id') id: string,
    @CurrentAdmin() admin: AdminIdentity,
    @Req() req: Request,
  ): Promise<AdminUserDto> {
    return this.users.disable(id, { adminId: admin.adminId, ip: req.ip });
  }

  @Post(':id/enable')
  @HttpCode(200)
  enable(
    @Param('id') id: string,
    @CurrentAdmin() admin: AdminIdentity,
    @Req() req: Request,
  ): Promise<AdminUserDto> {
    return this.users.enable(id, { adminId: admin.adminId, ip: req.ip });
  }

  /** spec 004 FR-021: 200 user item; 422 invalid_quota; 404 unknown id or the library account. */
  @Put(':id/daily-quota')
  setDailyQuota(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentAdmin() admin: AdminIdentity,
    @Req() req: Request,
  ): Promise<AdminUserDto> {
    return this.users.setDailyQuota(id, parseQuotaSetting(body), { adminId: admin.adminId, ip: req.ip });
  }

  /** spec 004 FR-011: 200 user item; 404 unknown id or the library account; 409 status_changed when disabled. */
  @Put(':id/library-access')
  setLibraryAccess(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentAdmin() admin: AdminIdentity,
    @Req() req: Request,
  ): Promise<AdminUserDto> {
    const { enabled } = validateBody<{ enabled: boolean }>(ENABLED_SCHEMA, body, 422);
    return this.users.setLibraryAccess(id, enabled, { adminId: admin.adminId, ip: req.ip });
  }

  /** spec 013 FR-035: 200 user item; 404 unknown id or the library account; 422 bad body. */
  @Put(':id/ai-access')
  setAiAccess(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentAdmin() admin: AdminIdentity,
    @Req() req: Request,
  ): Promise<AdminUserDto> {
    const { enabled } = validateBody<{ enabled: boolean }>(ENABLED_SCHEMA, body, 422);
    return this.users.setAiAccess(id, enabled, { adminId: admin.adminId, ip: req.ip });
  }

  /**
   * spec 005 FR-001 to FR-004: 200 user item; 409 not_active when turning the role on for a
   * pending or disabled account; 404 unknown id or the library account; 422 bad body.
   */
  @Put(':id/moderator')
  setModerator(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentAdmin() admin: AdminIdentity,
    @Req() req: Request,
  ): Promise<AdminUserDto> {
    const { enabled } = validateBody<{ enabled: boolean }>(ENABLED_SCHEMA, body, 422);
    return this.users.setModerator(id, enabled, { adminId: admin.adminId, ip: req.ip });
  }

  @Post(':id/password')
  @HttpCode(204)
  async setPassword(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentAdmin() admin: AdminIdentity,
    @Req() req: Request,
  ): Promise<void> {
    const { password } = validateBody<{ password: string }>(PASSWORD_SCHEMA, body, 422);
    await this.users.setPassword(id, password, { adminId: admin.adminId, ip: req.ip });
  }
}
