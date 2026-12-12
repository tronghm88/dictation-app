import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { UserStatus } from '@prisma/client';
import type { Request } from 'express';
import { validateBody } from '../common/http/validate';
import type { AdminIdentity } from './admin-auth.service';
import { AdminSessionGuard, CurrentAdmin } from './admin-session.guard';
import { AdminUsersService, type AdminUserDto, type AdminUserPageDto } from './admin-users.service';

const LIST_QUERY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    q: { type: 'string', minLength: 1, maxLength: 320 },
    status: { enum: ['pending', 'active', 'disabled'] },
    page: { type: 'string', pattern: '^[1-9][0-9]{0,5}$' },
  },
} as const;

const PASSWORD_SCHEMA = {
  type: 'object',
  required: ['password'],
  additionalProperties: false,
  properties: { password: { type: 'string', minLength: 8, maxLength: 256 } },
} as const;

/** User management api (contracts/admin-api.md). Admin session only. */
@Controller('admin/users')
@UseGuards(AdminSessionGuard)
export class AdminUsersController {
  constructor(private readonly users: AdminUsersService) {}

  @Get()
  list(@Query() query: unknown): Promise<AdminUserPageDto> {
    const q = validateBody<{ q?: string; status?: UserStatus; page?: string }>(LIST_QUERY_SCHEMA, query, 422);
    return this.users.list({ q: q.q, status: q.status, page: q.page ? Number(q.page) : 1 });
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
