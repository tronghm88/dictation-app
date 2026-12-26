import { Inject, Injectable } from '@nestjs/common';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { ProblemException } from '../common/http/problem';
import { PrismaService } from '../common/db/prisma.service';
import { requireUserId } from '../common/db/user-scoped';
import { dailyGoalOf } from '../streak/daily-goal';
import { type Locale, localeOf } from './locale';

export interface MySettingsDto {
  locale: Locale;
  /** The learner's chosen name (fast 20261219-113633); null when none is set. */
  name: string | null;
  /** How the web counts and sends active time (FR-071). */
  activity: { idleGapS: number; flushS: number };
  /** The longest shadowing recording (spec 008 FR-005). */
  shadowing: { maxMinutes: number };
  /** The learner's daily goal (spec 010 FR-025). */
  dailyGoalMinutes: number;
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
    return this.toDto(user.settings, user.displayName);
  }

  /** Changes the language, the name and/or the daily goal; the body was validated (at least one member). */
  async update(userId: string, change: { locale?: Locale; name?: string; dailyGoalMinutes?: number }): Promise<MySettingsDto> {
    const id = requireUserId(userId);
    const stored = {
      ...(change.locale !== undefined && { locale: change.locale }),
      ...(change.dailyGoalMinutes !== undefined && { dailyGoalMinutes: this.goal(change.dailyGoalMinutes) }),
    };
    if (Object.keys(stored).length > 0) {
      // one statement: merged in the database, so a setting written at the same time is not lost
      await this.prisma.$executeRaw`
        UPDATE users
        SET settings = CASE WHEN jsonb_typeof(settings) = 'object' THEN settings ELSE '{}'::jsonb END
                       || ${JSON.stringify(stored)}::jsonb
        WHERE id = ${id}::uuid`;
    }
    if (change.name !== undefined) {
      await this.prisma.user.update({ where: { id }, data: { displayName: change.name } });
    }
    return this.get(id);
  }

  /** A goal must be one of the configured choices. */
  private goal(minutes: number): number {
    if (!this.config.defaults.streak.goalMinutes.includes(minutes)) {
      throw new ProblemException(400, { code: 'validation_error', detail: 'This daily goal is not one of the choices' });
    }
    return minutes;
  }

  private toDto(settings: unknown, name: string | null): MySettingsDto {
    const { idleGapS, flushS } = this.config.defaults.streak;
    const { maxMinutes } = this.config.shadowing;
    const dailyGoalMinutes = dailyGoalOf(settings, this.config.defaults.streak);
    return { locale: localeOf(settings), name, activity: { idleGapS, flushS }, shadowing: { maxMinutes }, dailyGoalMinutes };
  }
}
