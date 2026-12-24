import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { uuidv7 } from 'uuidv7';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { PrismaService } from '../common/db/prisma.service';

export const QUIZ_SWEEPER_INTERVAL = 'quiz-sweeper';

/**
 * Quiz backfill (spec 007 research R3, FR-003). Every `QUIZ_SWEEP_INTERVAL_MIN` minutes, while
 * `QUIZ_ENABLED`, queues one `create_quiz` job for each ready, non-removed lesson that never had
 * one tried (`quiz_state IS NULL`), oldest lesson first. `quiz_state = queued`, set in the same
 * transaction, is the "only once" guard. No learner quota; the worker cap counts at claim time.
 *
 * This is a system task over all users (no learner request), so it is not user-scoped; each job
 * belongs to its lesson's own `user_id`.
 */
@Injectable()
export class QuizSweeper implements OnModuleInit {
  private readonly logger = new Logger(QuizSweeper.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly scheduler: SchedulerRegistry,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onModuleInit(): void {
    if (!this.config.quiz.enabled) return;
    const timer = setInterval(() => {
      this.sweep().catch((err: unknown) => {
        const e = err instanceof Error ? err : new Error(String(err));
        this.logger.error(`Quiz sweep failed: ${e.name}: ${e.message}`);
      });
    }, this.config.quiz.sweepIntervalMin * 60_000);
    timer.unref();
    this.scheduler.addInterval(QUIZ_SWEEPER_INTERVAL, timer);
  }

  /** Returns how many jobs were queued. */
  async sweep(): Promise<number> {
    if (!this.config.quiz.enabled) return 0;
    const queued = await this.prisma.$transaction(async (tx) => {
      // the UPDATE locks each row and re-checks the condition, so two runs never take one lesson
      const lessons = await tx.$queryRaw<Array<{ id: string; userId: string; createdAt: Date }>>`
        UPDATE videos SET quiz_state = 'queued'
        WHERE status = 'ready' AND removed_at IS NULL AND quiz_state IS NULL
        RETURNING id::text, user_id::text AS "userId", created_at AS "createdAt"`;
      if (lessons.length === 0) return 0;
      // one queue, oldest first: all jobs get the same `created_at`, so the ids keep this order
      lessons.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
      await tx.job.createMany({
        data: lessons.map((l) => ({ id: uuidv7(), userId: l.userId, type: 'create_quiz' as const, refId: l.id })),
      });
      return lessons.length;
    });
    if (queued > 0) this.logger.log(`Quiz sweep: ${queued} job(s) queued`);
    return queued;
  }
}
