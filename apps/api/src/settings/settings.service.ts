import { Inject, Injectable } from '@nestjs/common';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { PrismaService } from '../common/db/prisma.service';
import { requireUserId } from '../common/db/user-scoped';
import { type Locale, localeOf } from './locale';

export interface MySettingsDto {
  locale: Locale;
  /** The learner's chosen name (fast 20261219-113633); null when none is set. */
  name: string | null;
  /** How the web counts and sends active time (FR-071). */
  activity: { idleGapS: number; flushS: number };
  /** The longest shadowing recording (spec 008 FR-005). */
  shadowing: { maxMinutes: number };
}

@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async get(userId: string): Promise<MySettingsDto> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: requireUserId(userId) },
      select: { settings: true, displayName: true },
    });
    return this.toDto(localeOf(user.settings), user.displayName);
  }

  /** Changes the language and/or the name; the body was validated (at least one member). */
  async update(userId: string, change: { locale?: Locale; name?: string }): Promise<MySettingsDto> {
    const id = requireUserId(userId);
    if (change.locale !== undefined) {
      // one statement: merged in the database, so a setting written at the same time is not lost
      await this.prisma.$executeRaw`
        UPDATE users
        SET settings = CASE WHEN jsonb_typeof(settings) = 'object' THEN settings ELSE '{}'::jsonb END
                       || jsonb_build_object('locale', ${change.locale}::text)
        WHERE id = ${id}::uuid`;
    }
    if (change.name !== undefined) {
      await this.prisma.user.update({ where: { id }, data: { displayName: change.name } });
    }
    return this.get(id);
  }

  private toDto(locale: Locale, name: string | null): MySettingsDto {
    const { idleGapS, flushS } = this.config.defaults.streak;
    const { maxMinutes } = this.config.shadowing;
    return { locale, name, activity: { idleGapS, flushS }, shadowing: { maxMinutes } };
  }
}
