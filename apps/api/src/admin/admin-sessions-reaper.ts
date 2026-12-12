import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { PrismaService } from '../common/db/prisma.service';

export const ADMIN_SESSIONS_REAPER_INTERVAL = 'admin-sessions-reaper';

/**
 * Deletes admin sessions that ended more than one day ago: revoked, idle past the timeout, or
 * older than the maximum age (spec 003 data-model §5). Runs on the job reaper's interval. The
 * audit log keeps the sign-in history; a session row has no value after it ends.
 */
@Injectable()
export class AdminSessionsReaper implements OnModuleInit {
  private readonly logger = new Logger(AdminSessionsReaper.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly scheduler: SchedulerRegistry,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onModuleInit(): void {
    const timer = setInterval(() => {
      this.deleteEnded().catch((err: unknown) => {
        const e = err instanceof Error ? err : new Error(String(err));
        this.logger.error(`Admin session cleanup failed: ${e.name}: ${e.message}`);
      });
    }, this.config.defaults.jobs.reaperIntervalMin * 60_000);
    timer.unref();
    this.scheduler.addInterval(ADMIN_SESSIONS_REAPER_INTERVAL, timer);
  }

  async deleteEnded(now = new Date()): Promise<number> {
    const day = 24 * 3_600_000;
    const { idleTimeoutMin, maxSessionH } = this.config.admin;
    const res = await this.prisma.adminSession.deleteMany({
      where: {
        OR: [
          { revokedAt: { lt: new Date(now.getTime() - day) } },
          { lastSeenAt: { lt: new Date(now.getTime() - idleTimeoutMin * 60_000 - day) } },
          { createdAt: { lt: new Date(now.getTime() - maxSessionH * 3_600_000 - day) } },
        ],
      },
    });
    return res.count;
  }
}
