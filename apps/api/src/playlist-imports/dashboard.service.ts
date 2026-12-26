import { Inject, Injectable } from '@nestjs/common';
import { AiUsageService } from '../ai-usage/ai-usage.service';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { PrismaService } from '../common/db/prisma.service';
import { CLOCK, type Clock } from '../common/time/clock';

/** `Warning` of contracts/admin-api.md. */
export type DashboardWarning =
  | { kind: 'worker_offline'; lastSeenAt: string | null }
  | { kind: 'youtube_cooldown'; until: string }
  | { kind: 'import_failures'; importId: string; title: string | null; failed: number }
  /** spec 013 FR-036: today's AI calls of all users reached the limit; AI waits until `until`. */
  | { kind: 'ai_app_limit'; limit: number; until: string };

/**
 * Active problems for the Dashboard banners (spec 006 FR-037, research R7). Only non-revoked
 * `serves_library` devices count. Three small queries; no new table.
 */
@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly aiUsage: AiUsageService,
  ) {}

  async warnings(): Promise<DashboardWarning[]> {
    const now = this.clock.now();
    const offlineAfter = new Date(now.getTime() - this.config.dashboard.workerOfflineWarnMin * 60_000);
    const freshLock = new Date(now.getTime() - this.config.defaults.jobs.stuckAfterH * 3_600_000);
    const [[worker], [cooldown], failures] = await Promise.all([
      // worker_offline: no library device called within WORKER_OFFLINE_WARN_MIN, and none holds a
      // processing job locked within jobs.stuckAfterH (a long job is not "offline")
      this.prisma.$queryRaw<Array<{ lastSeenAt: Date | null; busy: boolean }>>`
        SELECT max(d.last_seen_at) AS "lastSeenAt",
               EXISTS (
                 SELECT 1 FROM jobs j JOIN devices jd ON jd.id = j.device_id
                 WHERE j.status = 'processing' AND j.locked_at > ${freshLock}
                   AND jd.serves_library AND jd.revoked_at IS NULL) AS busy
        FROM devices d
        WHERE d.serves_library AND d.revoked_at IS NULL`,
      this.prisma.$queryRaw<Array<{ until: Date | null }>>`
        SELECT max(youtube_cooldown_until) AS until FROM devices
        WHERE serves_library AND revoked_at IS NULL AND youtube_cooldown_until > ${now}`,
      // import_failures: an item failed after the admin last opened the import
      this.prisma.$queryRaw<Array<{ importId: string; title: string | null; failed: number }>>`
        SELECT p.id::text AS "importId", p.title, count(*)::int AS failed
        FROM playlist_imports p JOIN playlist_import_items i ON i.import_id = p.id AND i.state = 'failed'
        GROUP BY p.id
        HAVING bool_or(p.failures_seen_at IS NULL OR i.finished_at > p.failures_seen_at)
        ORDER BY min(p.created_at), p.id`,
    ]);
    const items: DashboardWarning[] = [];
    const lastSeenAt = worker?.lastSeenAt ?? null;
    if (!worker?.busy && (lastSeenAt === null || lastSeenAt < offlineAfter)) {
      items.push({ kind: 'worker_offline', lastSeenAt: lastSeenAt?.toISOString() ?? null });
    }
    if (cooldown?.until) items.push({ kind: 'youtube_cooldown', until: cooldown.until.toISOString() });
    for (const f of failures) items.push({ kind: 'import_failures', importId: f.importId, title: f.title, failed: f.failed });
    const aiLimit = await this.aiUsage.appLimitReached();
    if (aiLimit) items.push({ kind: 'ai_app_limit', ...aiLimit });
    return items;
  }
}
