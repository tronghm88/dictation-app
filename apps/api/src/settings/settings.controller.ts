import { Body, Controller, Get, Patch, UseGuards } from '@nestjs/common';
import { CurrentUserId, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { validateBody } from '../common/http/validate';
import { NAME_SCHEMA, trimName } from '../common/name';
import { type Locale, LOCALES } from './locale';
import { type MySettingsDto, SettingsService } from './settings.service';

const PATCH_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  minProperties: 1,
  properties: { locale: { type: 'string', enum: LOCALES }, name: NAME_SCHEMA },
} as const;

/** The learner's own settings (FR-066c, FR-071) and name (fast 20261219-113633). Invalid body → 400 problem. */
@Controller('me/settings')
@UseGuards(JwtAuthGuard)
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get()
  get(@CurrentUserId() userId: string): Promise<MySettingsDto> {
    return this.settings.get(userId);
  }

  @Patch()
  update(@CurrentUserId() userId: string, @Body() body: unknown): Promise<MySettingsDto> {
    return this.settings.update(userId, validateBody<{ locale?: Locale; name?: string }>(PATCH_SCHEMA, trimName(body)));
  }
}
