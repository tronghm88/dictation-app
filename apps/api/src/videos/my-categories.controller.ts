import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, UseGuards } from '@nestjs/common';
import { CurrentUserId, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { validateBody } from '../common/http/validate';
import { type MyCategoryDto, MyCategoriesService } from './my-categories.service';

const NAME_SCHEMA = {
  type: 'object',
  required: ['name'],
  additionalProperties: false,
  // the real limit (1–60 after trimming) is checked by the service
  properties: { name: { type: 'string', maxLength: 200 } },
} as const;

const ASSIGN_SCHEMA = {
  type: 'object',
  required: ['categoryId'],
  additionalProperties: false,
  properties: { categoryId: { anyOf: [{ type: 'string', format: 'uuid' }, { type: 'null' }] } },
} as const;

/** Learners' own categories and the category of an own lesson (fast 20261226-062710). */
@Controller()
@UseGuards(JwtAuthGuard)
export class MyCategoriesController {
  constructor(private readonly categories: MyCategoriesService) {}

  @Get('me/categories')
  async list(@CurrentUserId() userId: string): Promise<{ categories: MyCategoryDto[] }> {
    return { categories: await this.categories.list(userId) };
  }

  @Post('me/categories')
  add(@CurrentUserId() userId: string, @Body() body: unknown): Promise<MyCategoryDto> {
    const { name } = validateBody<{ name: string }>(NAME_SCHEMA, body, 422);
    return this.categories.add(userId, name);
  }

  @Patch('me/categories/:id')
  rename(@CurrentUserId() userId: string, @Param('id') id: string, @Body() body: unknown): Promise<MyCategoryDto> {
    const { name } = validateBody<{ name: string }>(NAME_SCHEMA, body, 422);
    return this.categories.rename(userId, id, name);
  }

  @Delete('me/categories/:id')
  @HttpCode(204)
  async remove(@CurrentUserId() userId: string, @Param('id') id: string): Promise<void> {
    await this.categories.remove(userId, id);
  }

  @Put('videos/:id/category')
  @HttpCode(204)
  async assign(@CurrentUserId() userId: string, @Param('id') id: string, @Body() body: unknown): Promise<void> {
    const { categoryId } = validateBody<{ categoryId: string | null }>(ASSIGN_SCHEMA, body, 422);
    await this.categories.assign(userId, id, categoryId);
  }
}
