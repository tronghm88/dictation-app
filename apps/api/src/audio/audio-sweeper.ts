import { Inject, Injectable, Logger, Module, type OnModuleInit } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { PrismaService } from '../common/db/prisma.service';
import { CLOCK, type Clock } from '../common/time/clock';
import { AudioModule, NotConfiguredAudioStore } from './audio.module';
import { AUDIO_STORE, type AudioStore } from './audio-store';

export const AUDIO_SWEEPER_INTERVAL = 'audio-sweeper';

/** Only these prefixes are swept; any other object in the bucket is never touched. */
export const SWEPT_PREFIXES = ['audio/', 'uploads/'] as const;

const JOB_AUDIO_KEY = /^audio\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.m4a$/;

export interface SweepResult {
  /** Objects listed under the swept prefixes. */
  scanned: number;
  /** Objects older than the grace period that no row references. */
  orphans: number;
  /** Orphans deleted (0 in a dry run). */
  deleted: number;
  /** Orphans per prefix (deleted or, in a dry run, counted). */
  byPrefix: Record<string, number>;
  dryRun: boolean;
  /** True when the run stopped at `AUDIO_SWEEP_MAX_DELETES`. */
  limitReached: boolean;
}

/**
 * Deletes objects of the private audio store that no row references (security review
 * follow-up): a playback file of a job that failed or was cancelled after its upload, a learner
 * upload that was never stored as a lesson, a folder-import upload whose lesson was never
 * stored, or a file left when deleting a lesson could not reach the store.
 *
 * An object is kept when it is younger than `AUDIO_SWEEP_GRACE_H` (uploads in flight), or when
 * its key is `videos.audio_key` or `videos.upload_key` of any row (also removed library rows), or
 * when it is `audio/{jobId}.m4a` of a `queued` or `processing` job. The references are read for
 * each page just before deleting. Runs on its own interval like the other reapers; logs counts
 * only, never keys or URLs.
 */
@Injectable()
export class AudioSweeper implements OnModuleInit {
  private readonly logger = new Logger(AudioSweeper.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly scheduler: SchedulerRegistry,
    @Inject(AUDIO_STORE) private readonly store: AudioStore,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  onModuleInit(): void {
    const { intervalMin } = this.config.audioSweep;
    if (intervalMin === 0 || this.store instanceof NotConfiguredAudioStore) return;
    const timer = setInterval(() => {
      this.sweep().catch((err: unknown) => {
        const e = err instanceof Error ? err : new Error(String(err));
        this.logger.error(`Audio sweep failed: ${e.name}: ${e.message}`);
      });
    }, intervalMin * 60_000);
    timer.unref();
    this.scheduler.addInterval(AUDIO_SWEEPER_INTERVAL, timer);
  }

  /** One run. Returns null when a run is already in progress or the store is not configured. */
  async sweep(): Promise<SweepResult | null> {
    if (this.running || this.store instanceof NotConfiguredAudioStore) return null;
    this.running = true;
    try {
      return await this.run();
    } finally {
      this.running = false;
    }
  }

  private async run(): Promise<SweepResult> {
    const { graceH, maxDeletes, dryRun } = this.config.audioSweep;
    const cutoff = this.clock.now().getTime() - graceH * 3_600_000;
    const result: SweepResult = { scanned: 0, orphans: 0, deleted: 0, byPrefix: {}, dryRun, limitReached: false };

    for (const prefix of SWEPT_PREFIXES) {
      result.byPrefix[prefix] = 0;
      let next: string | undefined;
      do {
        const page = await this.store.list(prefix, next);
        next = page.next;
        result.scanned += page.objects.length;
        const old = page.objects.filter((o) => o.key.startsWith(prefix) && o.lastModified.getTime() < cutoff);
        for (const key of await this.unreferenced(old.map((o) => o.key))) {
          if (result.orphans >= maxDeletes) {
            result.limitReached = true;
            break;
          }
          result.orphans += 1;
          result.byPrefix[prefix] += 1;
          if (!dryRun) {
            await this.store.delete(key);
            result.deleted += 1;
          }
        }
      } while (next && !result.limitReached);
      if (result.limitReached) break;
    }

    if (result.orphans > 0 || result.limitReached) {
      const parts = Object.entries(result.byPrefix).map(([p, n]) => `${p} ${n}`);
      this.logger.log(
        `Audio sweep${dryRun ? ' (dry run)' : ''}: ${result.scanned} object(s) scanned, ` +
          `${result.orphans} orphan(s) ${dryRun ? 'found' : 'deleted'} (${parts.join(', ')})` +
          (result.limitReached ? `; stopped at the limit of ${maxDeletes}` : ''),
      );
    }
    return result;
  }

  /** The keys no row references, in the given order. */
  private async unreferenced(keys: string[]): Promise<string[]> {
    if (keys.length === 0) return [];
    const used = new Set<string>();
    const videos = await this.prisma.video.findMany({
      where: { OR: [{ audioKey: { in: keys } }, { uploadKey: { in: keys } }] },
      select: { audioKey: true, uploadKey: true },
    });
    for (const v of videos) {
      if (v.audioKey) used.add(v.audioKey);
      if (v.uploadKey) used.add(v.uploadKey);
    }
    const jobIds = keys.map((k) => JOB_AUDIO_KEY.exec(k)?.[1]).filter((id): id is string => !!id);
    if (jobIds.length > 0) {
      const jobs = await this.prisma.job.findMany({
        where: { id: { in: jobIds }, status: { in: ['queued', 'processing'] } },
        select: { id: true },
      });
      for (const j of jobs) used.add(`audio/${j.id}.m4a`);
    }
    return keys.filter((k) => !used.has(k));
  }
}

/** The orphan sweep (imported once by AppModule; AudioModule itself stays free of schedules). */
@Module({ imports: [AudioModule], providers: [AudioSweeper] })
export class AudioSweepModule {}
