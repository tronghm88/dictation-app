import { Injectable } from '@nestjs/common';
import { Prisma, type Video } from '@prisma/client';
import { uuidv7 } from 'uuidv7';
import { PrismaService } from '../common/db/prisma.service';
import { userScoped } from '../common/db/user-scoped';

export interface VideoDto {
  id: string;
  youtubeId: string;
  title: string | null;
  durationS: number | null;
  status: Video['status'];
  lastError: string | null;
  createdAt: string;
}

export function toVideoDto(v: Video): VideoDto {
  return {
    id: v.id,
    youtubeId: v.youtubeId,
    title: v.title,
    durationS: v.durationS,
    status: v.status,
    lastError: v.lastError,
    createdAt: v.createdAt.toISOString(),
  };
}

/** The learner's videos (F-01..F-03). Every query is scoped by the learner's id. */
@Injectable()
export class VideosService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Adds a video and queues one `transcribe` job. If the learner already has this video, the
   * existing video is returned and no job is created (F-02), whatever its status.
   */
  async add(userId: string, youtubeId: string): Promise<{ video: Video; created: boolean }> {
    const existing = await userScoped(this.prisma.video, userId).findFirst({ where: { youtubeId } });
    if (existing) return { video: existing, created: false };
    try {
      const video = await this.prisma.$transaction(async (tx) => {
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

  list(userId: string): Promise<Video[]> {
    return userScoped(this.prisma.video, userId).findMany({ orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
  }
}
