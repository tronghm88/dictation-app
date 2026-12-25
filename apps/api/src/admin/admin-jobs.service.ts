import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { libraryAccountId } from '../common/db/lesson-access';
import { PrismaService } from '../common/db/prisma.service';
import { CLOCK, type Clock } from '../common/time/clock';
import { quotaDayDate } from '../common/time/quota-day';

/** `AdminJob` of packages/contracts/openapi.yaml. */
export interface AdminJob {
  id: string;
  type: string;
  owner: 'library' | 'learner';
  title: string | null;
  stage: string | null;
  attempts: number;
  playlist: boolean;
  deviceName: string | null;
  createdAt: string;
  lockedAt: string | null;
}

/** `AdminJobQueue` of packages/contracts/openapi.yaml. */
export interface AdminJobQueue {
  processing: AdminJob[];
  queued: AdminJob[];
  queuedTotal: number;
  /** `cap` null = no daily cap. */
  today: { claimed: number; cap: number | null };
}

interface JobRowSql {
  id: string;
  type: string;
  library: boolean;
  title: string | null;
  stage: string | null;
  attempts: number;
  playlist: boolean;
  deviceName: string | null;
  createdAt: Date;
  lockedAt: Date | null;
}

/** A display limit for the page, not a business threshold. */
const QUEUED_SHOWN = 100;

/**
 * The worker job queue for the admin (fast change 20261225-073446), read-only.
 * The queued list uses the claim query's order and active-user join (`JobsService.claimIn`), so
 * position 1 is the job the worker gets next. A learner's job carries no title, error or account
 * (Constitution III): only library jobs get a title, from the library lesson or the import.
 */
@Injectable()
export class AdminJobsService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async queue(): Promise<AdminJobQueue> {
    const libraryId = await libraryAccountId(this.prisma);
    const day = quotaDayDate(this.clock.now(), this.config.quota.timeZone);
    const select = Prisma.sql`
      SELECT j.id::text AS id, j.type::text AS type, (j.user_id = ${libraryId}::uuid) AS library,
             CASE WHEN j.type = 'list_youtube_source' THEN coalesce(p.title, p.source_id)
                  ELSE coalesce(v.title, v.youtube_id) END AS title,
             j.stage, j.attempts, (j.playlist_item_id IS NOT NULL) AS playlist,
             CASE WHEN j.status = 'processing' THEN d.name END AS "deviceName",
             j.created_at AS "createdAt", j.locked_at AS "lockedAt"
      FROM jobs j
      LEFT JOIN videos v ON j.type <> 'list_youtube_source' AND v.id = j.ref_id
                        AND v.user_id = j.user_id AND j.user_id = ${libraryId}::uuid
      LEFT JOIN playlist_imports p ON j.type = 'list_youtube_source' AND p.id = j.ref_id
                                  AND p.user_id = j.user_id AND j.user_id = ${libraryId}::uuid
      LEFT JOIN devices d ON d.id = j.device_id`;
    const activeOwner = Prisma.sql`JOIN users u ON u.id = j.user_id AND u.status = 'active'`;

    const [processing, queued, [count], [today]] = await Promise.all([
      this.prisma.$queryRaw<JobRowSql[]>`
        ${select}
        WHERE j.status = 'processing'
        ORDER BY j.locked_at, j.id`,
      this.prisma.$queryRaw<JobRowSql[]>`
        ${select}
        ${activeOwner}
        WHERE j.status = 'queued'
        ORDER BY (j.playlist_item_id IS NOT NULL), j.created_at, j.id
        LIMIT ${QUEUED_SHOWN}`,
      this.prisma.$queryRaw<Array<{ total: number }>>`
        SELECT count(*)::int AS total FROM jobs j ${activeOwner} WHERE j.status = 'queued'`,
      this.prisma.$queryRaw<Array<{ claimed: number }>>`
        SELECT claimed FROM worker_day_counts WHERE day = ${day}::date`,
    ]);
    return {
      processing: processing.map(toAdminJob),
      queued: queued.map(toAdminJob),
      queuedTotal: count?.total ?? 0,
      today: { claimed: today?.claimed ?? 0, cap: this.config.worker.dailyJobCap },
    };
  }
}

function toAdminJob(row: JobRowSql): AdminJob {
  return {
    id: row.id,
    type: row.type,
    owner: row.library ? 'library' : 'learner',
    title: row.library ? row.title : null,
    stage: row.stage,
    attempts: row.attempts,
    playlist: row.playlist,
    deviceName: row.deviceName,
    createdAt: row.createdAt.toISOString(),
    lockedAt: row.lockedAt?.toISOString() ?? null,
  };
}
