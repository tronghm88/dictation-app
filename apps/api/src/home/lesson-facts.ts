/**
 * The facts `pickSuggestions` needs, for the lessons the learner has worked on and may still
 * practise: a fixed number of queries for any number of lessons, all scoped by the learner.
 */
import type { Video } from '@prisma/client';
import type { AppConfig } from '../common/config/config';
import { loadViewer, readableVideoWhere } from '../common/db/lesson-access';
import type { PrismaService } from '../common/db/prisma.service';
import { userScoped } from '../common/db/user-scoped';
import { dictationPassState } from '../practice/dictation-pass';
import { type QuizLessonState, quizLessonStates } from '../quiz/quiz-lesson-state';
import type { LessonFacts, QuizState } from './suggest';

type Ids = Array<{ videoId: string }>;

/** Lessons with a dictation attempt, a restart or a quiz try. Opening a lesson adds none of them. */
async function workedLessonIds(prisma: PrismaService, userId: string): Promise<string[]> {
  const found = await Promise.all([
    userScoped(prisma.practiceSession, userId).findMany({
      where: { attempts: { some: {} } },
      select: { videoId: true },
      distinct: ['videoId'],
    }) as Promise<Ids>,
    userScoped(prisma.lessonProgress, userId).findMany({
      where: { passStartedAt: { not: null } },
      select: { videoId: true },
    }) as Promise<Ids>,
    userScoped(prisma.quizTry, userId).findMany({ select: { videoId: true }, distinct: ['videoId'] }) as Promise<Ids>,
  ]);
  return [...new Set(found.flat().map((r) => r.videoId))];
}

export async function loadLessonFacts(
  prisma: PrismaService,
  config: AppConfig,
  userId: string,
): Promise<{ facts: LessonFacts[]; videos: Map<string, Video> }> {
  const ids = await workedLessonIds(prisma, userId);
  if (ids.length === 0) return { facts: [], videos: new Map() };
  const viewer = await loadViewer(prisma, userId);
  const videos = await prisma.video.findMany({
    where: { AND: [readableVideoWhere(viewer, config), { id: { in: ids }, status: 'ready' }] },
  });
  const [passes, quizzes] = await Promise.all([
    dictationPassState(prisma, userId, videos.map((v) => v.id)),
    config.quiz.enabled
      ? quizLessonStates(prisma, userId, videos, config.quiz.minQuestions)
      : new Map<string, QuizLessonState>(),
  ]);

  const facts = videos.map((v): LessonFacts => {
    const pass = passes.get(v.id)!;
    const quizState = quizzes.get(v.id);
    // an open try wins: a retake that is not submitted is unfinished
    const quiz: QuizState = quizState?.open
      ? 'open'
      : quizState?.submitted
        ? 'submitted'
        : quizState?.startable
          ? 'not_started'
          : 'none';
    const open = quizState?.open;
    return {
      videoId: v.id,
      lastDictationAt: pass.lastAt,
      lastQuizAt: quizState?.lastAt ?? null,
      dictation: pass.total > 0 && pass.done === pass.total ? 'done' : pass.started ? 'started' : 'not_started',
      dictationDone: pass.done,
      dictationTotal: pass.total,
      quiz,
      quizDone: open ? Object.keys((open.answers ?? {}) as object).length : 0,
      quizTotal: open ? open.questionIds.length : 0,
    };
  });
  return { facts, videos: new Map(videos.map((v) => [v.id, v])) };
}
