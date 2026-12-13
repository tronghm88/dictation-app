import { Inject, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { uuidv7 } from 'uuidv7';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { PrismaService } from '../common/db/prisma.service';
import { userScoped } from '../common/db/user-scoped';
import { ProblemException } from '../common/http/problem';
import { CLOCK, type Clock } from '../common/time/clock';
import { formatInZone, nextQuotaReset, quotaDayDate } from '../common/time/quota-day';

/** `GET /api/me/limits` (contracts/public-api-delta.md). */
export interface MyLimitsDto {
  /** null = no limit */
  dailyLessonQuota: number | null;
  usedToday: number;
  resetsAt: string;
  libraryAccess: boolean;
  libraryEnabled: boolean;
  maxYoutubeMin: number;
  maxAudioMb: number;
  maxAudioMin: number;
}

type QuotaUser = { dailyLessonQuota: number | null; dailyLessonQuotaUnlimited: boolean };

/** The learner's quota for today: null = unlimited (the flag wins over the number), NULL number = default. */
export function effectiveQuota(user: QuotaUser, config: Pick<AppConfig, 'quota'>): number | null {
  if (user.dailyLessonQuotaUnlimited) return null;
  return user.dailyLessonQuota ?? config.quota.dailyDefault;
}

/**
 * Gives the quota slot of a lesson back (research R6): the job failed for good, the worker refused
 * the file, or the learner cancelled while waiting. Idempotent. Library lessons have no use.
 * Call it before the lesson row is deleted (the use's `video_id` becomes NULL on delete).
 */
export async function releaseQuotaUse(tx: Prisma.TransactionClient, userId: string, videoId: string): Promise<void> {
  await userScoped(tx.lessonQuotaUse, userId).updateMany({
    where: { videoId, releasedAt: null },
    data: { releasedAt: new Date() },
  });
}

/**
 * Daily lesson quota per learner (spec 004 FR-020..FR-024, research R6). A ledger of uses: one
 * row per accepted lesson, counted per quota day while not released. Only learner adds call it;
 * library links, folder imports and re-estimates write no use (FR-029).
 */
@Injectable()
export class QuotaService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /**
   * Inside the add transaction, after the lesson row exists: takes the learner's advisory lock
   * (the same one as the 003 waiting limit, so parallel adds are serialised until commit),
   * refuses with `409 quota_reached { quota, resetsAt }` when today's unreleased uses reach the
   * quota, else records a use for `videoId`. The caller's transaction rolls back on refusal.
   */
  async assertAndUse(tx: Prisma.TransactionClient, userId: string, videoId: string): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${userId}))`;
    const day = await this.assertNotReached(tx, userId);
    await userScoped(tx.lessonQuotaUse, userId).create({ data: { id: uuidv7(), videoId, day } });
  }

  /**
   * Read-only pre-check with the same `409 quota_reached` answer, without a lock or a use. The
   * audio upload calls it before reading the body (spec 002 FR-014, T062); `assertAndUse` in
   * the final transaction stays the real check.
   */
  async check(userId: string): Promise<void> {
    await this.assertNotReached(this.prisma, userId);
  }

  /** Throws `409 quota_reached` when today's unreleased uses reach the quota; returns today's quota day. */
  private async assertNotReached(db: Prisma.TransactionClient, userId: string): Promise<Date> {
    const user = await db.user.findUniqueOrThrow({
      where: { id: userId },
      select: { dailyLessonQuota: true, dailyLessonQuotaUnlimited: true },
    });
    const quota = effectiveQuota(user, this.config);
    const now = this.clock.now();
    const day = quotaDayDate(now, this.config.quota.timeZone);
    if (quota !== null) {
      const used = await userScoped(db.lessonQuotaUse, userId).count({ where: { day, releasedAt: null } });
      if (used >= quota) {
        throw new ProblemException(409, {
          code: 'quota_reached',
          detail: `You can add ${quota} new lesson(s) per day. Try again after the reset.`,
          quota,
          resetsAt: this.resetsAt(now),
        });
      }
    }
    return day;
  }

  release(tx: Prisma.TransactionClient, userId: string, videoId: string): Promise<void> {
    return releaseQuotaUse(tx, userId, videoId);
  }

  async limitsFor(userId: string): Promise<MyLimitsDto> {
    const now = this.clock.now();
    const day = quotaDayDate(now, this.config.quota.timeZone);
    const [user, usedToday] = await Promise.all([
      this.prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: { dailyLessonQuota: true, dailyLessonQuotaUnlimited: true, libraryAccess: true },
      }),
      userScoped(this.prisma.lessonQuotaUse, userId).count({ where: { day, releasedAt: null } }),
    ]);
    const { limits } = this.config;
    return {
      dailyLessonQuota: effectiveQuota(user, this.config),
      usedToday,
      resetsAt: this.resetsAt(now),
      libraryAccess: user.libraryAccess,
      libraryEnabled: this.config.library.enabled,
      maxYoutubeMin: limits.youtubeMaxDurationMin,
      maxAudioMb: limits.learnerAudioMaxMb,
      maxAudioMin: limits.learnerAudioMaxDurationMin,
    };
  }

  private resetsAt(now: Date): string {
    const tz = this.config.quota.timeZone;
    return formatInZone(nextQuotaReset(now, tz), tz);
  }
}
