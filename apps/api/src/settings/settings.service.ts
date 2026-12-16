import { Inject, Injectable } from '@nestjs/common';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { PrismaService } from '../common/db/prisma.service';
import { requireUserId } from '../common/db/user-scoped';
import { type Locale, localeOf } from './locale';

export interface MySettingsDto {
  locale: Locale;
  /** How the web counts and sends active time (FR-071). */
  activity: { idleGapS: number; flushS: number };
}

@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async get(userId: string): Promise<MySettingsDto> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: requireUserId(userId) }, select: { settings: true } });
    return this.toDto(localeOf(user.settings));
  }

  async setLocale(userId: string, locale: Locale): Promise<MySettingsDto> {
    // one statement: merged in the database, so a setting written at the same time is not lost
    await this.prisma.$executeRaw`
      UPDATE users
      SET settings = CASE WHEN jsonb_typeof(settings) = 'object' THEN settings ELSE '{}'::jsonb END
                     || jsonb_build_object('locale', ${locale}::text)
      WHERE id = ${requireUserId(userId)}::uuid`;
    return this.toDto(locale);
  }

  private toDto(locale: Locale): MySettingsDto {
    const { idleGapS, flushS } = this.config.defaults.streak;
    return { locale, activity: { idleGapS, flushS } };
  }
}
