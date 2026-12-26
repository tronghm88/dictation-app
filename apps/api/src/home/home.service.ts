import { Inject, Injectable } from '@nestjs/common';
import type { LessonSource, Video } from '@prisma/client';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { PrismaService } from '../common/db/prisma.service';
import { requireUserId } from '../common/db/user-scoped';
import { CLOCK, type Clock } from '../common/time/clock';
import { loadLessonFacts } from './lesson-facts';
import { pickSuggestions, type Suggestion } from './suggest';

export interface HomeLessonDto {
  videoId: string;
  title: string | null;
  youtubeId: string | null;
  source: LessonSource;
}

export type HomeSuggestionDto = HomeLessonDto & Omit<Suggestion, 'videoId'>;

export interface HomeNextDto {
  main: HomeSuggestionDto | null;
  more: HomeSuggestionDto | null;
  waitingDictation: HomeLessonDto | null;
  cardsDue: number;
  newLearner: boolean;
  preparing: boolean;
}

const lessonDto = (v: Video): HomeLessonDto => ({
  videoId: v.id,
  title: v.title,
  youtubeId: v.youtubeId,
  source: v.source,
});

@Injectable()
export class HomeService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** `dictation` is false on a phone. */
  async next(userId: string, dictation: boolean): Promise<HomeNextDto> {
    const id = requireUserId(userId);
    const [{ facts, videos }, cardsDue, activity, own] = await Promise.all([
      loadLessonFacts(this.prisma, this.config, id),
      // the same cards as `GET /cards/due` (F-26)
      this.prisma.card.count({ where: { dueAt: { lte: this.clock.now() }, entry: { userId: id } } }),
      this.prisma.dailyActivity.findFirst({ where: { userId: id }, select: { date: true } }),
      this.prisma.video.groupBy({ by: ['status'], where: { userId: id, removedAt: null, status: { not: 'failed' } } }),
    ]);
    const { main, more, waitingDictationId } = pickSuggestions(facts, { dictation });
    const suggestion = (s: Suggestion): HomeSuggestionDto => ({
      ...lessonDto(videos.get(s.videoId)!),
      exercise: s.exercise,
      done: s.done,
      total: s.total,
    });
    return {
      main: main && suggestion(main),
      more: more && suggestion(more),
      waitingDictation: waitingDictationId ? lessonDto(videos.get(waitingDictationId)!) : null,
      cardsDue,
      newLearner: activity === null,
      // FR-014: the learner's only lessons are not ready yet, and there is nothing else to do
      preparing: main === null && own.length > 0 && own.every((l) => l.status === 'queued' || l.status === 'processing'),
    };
  }
}
