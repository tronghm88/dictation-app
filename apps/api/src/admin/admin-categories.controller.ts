import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { validateBody } from '../common/http/validate';
import type { AdminIdentity } from './admin-auth.service';
import { type AdminCategoryDto, AdminCategoriesService } from './admin-categories.service';
import { AdminSessionGuard, CurrentAdmin } from './admin-session.guard';

const NAME_SCHEMA = {
  type: 'object',
  required: ['name'],
  additionalProperties: false,
  properties: { name: { type: 'string', minLength: 1, maxLength: 200 } },
} as const;

const ORDER_SCHEMA = {
  type: 'object',
  required: ['ids'],
  additionalProperties: false,
  properties: { ids: { type: 'array', maxItems: 1000, items: { type: 'string', format: 'uuid' } } },
} as const;

/**
 * Library categories for the admin (spec 004 FR-032, contracts/admin-api-delta.md). Admin
 * session only; `AdminSessionGuard` also checks the Origin of every change.
 */
@Controller('admin/categories')
@UseGuards(AdminSessionGuard)
export class AdminCategoriesController {
  constructor(private readonly categories: AdminCategoriesService) {}

  @Get()
  async list(): Promise<{ items: AdminCategoryDto[] }> {
    return { items: await this.categories.list() };
  }

  /** 201; 409 category_exists; 422 empty or too long name. */
  @Post()
  add(@Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @Req() req: Request): Promise<AdminCategoryDto> {
    const { name } = validateBody<{ name: string }>(NAME_SCHEMA, body, 422);
    return this.categories.add(name, { adminId: admin.adminId, ip: req.ip });
  }

  /** 200 the new order; 422 order_mismatch. */
  @Put('order')
  async reorder(
    @Body() body: unknown,
    @CurrentAdmin() admin: AdminIdentity,
    @Req() req: Request,
  ): Promise<{ items: AdminCategoryDto[] }> {
    const { ids } = validateBody<{ ids: string[] }>(ORDER_SCHEMA, body, 422);
    return { items: await this.categories.reorder(ids, { adminId: admin.adminId, ip: req.ip }) };
  }

  /** 200; 404; 409 category_exists. */
  @Patch(':id')
  rename(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentAdmin() admin: AdminIdentity,
    @Req() req: Request,
  ): Promise<AdminCategoryDto> {
    const { name } = validateBody<{ name: string }>(NAME_SCHEMA, body, 422);
    return this.categories.rename(id, name, { adminId: admin.adminId, ip: req.ip });
  }

  /** 204; 404; 409 category_in_use with lessonCount. */
  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id') id: string, @CurrentAdmin() admin: AdminIdentity, @Req() req: Request): Promise<void> {
    await this.categories.remove(id, { adminId: admin.adminId, ip: req.ip });
  }
}
