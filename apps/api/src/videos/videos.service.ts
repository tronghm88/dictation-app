import { Inject, Injectable } from '@nestjs/common';
import { Prisma, type Video } from '@prisma/client';
import { uuidv7 } from 'uuidv7';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { loadViewer, readableVideoWhere } from '../common/db/lesson-access';
import { PrismaService } from '../common/db/prisma.service';
import { ProblemException } from '../common/http/problem';
import { userScoped } from '../common/db/user-scoped';

/** `Video` of the public contract; a lesson built from a YouTube video or an audio file (spec 002). */
export interface VideoDto {
  id: string;
  source: Video['source'];
  /** null for audio lessons */
  youtubeId: string | null;
  title: string | null;
  durationS: number | null;
  status: Video['status'];
  lastError: string | null;
  createdAt: string;
  /** spec 004 FR-005: `library` for every lesson not owned by the viewer (also one moved from them) */
  origin: 'mine' | 'library';
  /** spec 004 FR-030a: only own lessons can be corrected */
  canCorrect: boolean;
}

/** The public `Video` as seen by `viewerId` (origin and correct rights depend on the viewer). */
export function toVideoDto(v: Video, viewerId: string): VideoDto {
  const mine = v.userId === viewerId;
  return {
    id: v.id,
    source: v.source,
    youtubeId: v.youtubeId,
    title: v.title,
    durationS: v.durationS,
    status: v.status,
    lastError: v.lastError,
    createdAt: v.createdAt.toISOString(),
    origin: mine ? 'mine' : 'library',
    canCorrect: mine,
  };
}

/** `GET /videos?origin=`: own lessons only, or readable library lessons only. */
export type VideoOriginFilter = 'mine' | 'library';

/**
 * The learner's videos (F-01..F-03). Writes are scoped by the learner's id; reads go through
 * `readableVideoWhere` (spec 004 research R2).
 */
@Injectable()
export class VideosService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /**
   * Adds a video and queues one `transcribe` job. If the learner already has this video, the
   * existing video is returned and no job is created (F-02), whatever its status.
   */
  async add(userId: string, youtubeId: string): Promise<{ video: Video; created: boolean }> {
    const existing = await userScoped(this.prisma.video, userId).findFirst({ where: { youtubeId } });
    if (existing) return { video: existing, created: false };
    try {
      const video = await this.prisma.$transaction(async (tx) => {
        // spec 003 FR-043: at most N videos waiting (queued or processing) per learner, so one
        // learner cannot fill the shared worker. The advisory lock serialises parallel adds of
        // the same learner until commit.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${userId}))`;
        const limit = this.config.defaults.videos.maxWaitingPerUser;
        const waiting = await userScoped(tx.video, userId).count({ where: { status: { in: ['queued', 'processing'] } } });
        if (waiting >= limit) {
          throw new ProblemException(409, {
            code: 'too_many_waiting',
            detail: `At most ${limit} videos can wait for preparation. Try again when one is ready.`,
            limit,
          });
        }
        const v = await userScoped(tx.video, userId).create({ data: { id: uuidv7(), youtubeId, status: 'queued' } });
        await userScoped(tx.job, userId).create({ data: { id: uuidv7(), type: 'transcribe', refId: v.id } });
        return v;
      });
      return { video, created: true };
    } catch (err) {
      // Two parallel adds of the same video: the unique (user_id, youtube_id) keeps one.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const video = await userScoped(this.prisma.video, userId).findFirst({ where: { youtubeId } });
        if (video) return { video, created: false };
      }
      throw err;
    }
  }

  /**
   * Own lessons and the library lessons the learner may read (spec 004 research R2), newest
   * first; `origin` keeps only one of the two groups.
   */
  async list(userId: string, origin?: VideoOriginFilter): Promise<Video[]> {
    const viewer = await loadViewer(this.prisma, userId);
    const only: Prisma.VideoWhereInput[] =
      origin === 'mine' ? [{ userId: viewer.userId }] : origin === 'library' ? [{ userId: { not: viewer.userId } }] : [];
    return this.prisma.video.findMany({
      where: { AND: [readableVideoWhere(viewer, this.config), ...only] },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }
}
