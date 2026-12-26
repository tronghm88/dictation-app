/**
 * The learner's quiz facts of lessons (spec 007 FR-034, spec 010), with a fixed number of
 * queries for any number of lessons. Each caller turns them into its own states.
 */
import type { PrismaClient, QuizTry, Video } from '@prisma/client';
import { userScoped } from '../common/db/user-scoped';

export interface QuizLessonState {
  /** The latest submitted try. */
  submitted: QuizTry | null;
  /** A try that is not submitted, on a quiz that was not replaced. */
  open: QuizTry | null;
  /** The lesson has a quiz that can be started. */
  startable: boolean;
  /** The last change of a try. */
  lastAt: Date | null;
}

type Db = Pick<PrismaClient, 'quizTry' | 'quiz'>;

/** `videos` must already be readable by `userId`. */
export async function quizLessonStates(
  db: Db,
  userId: string,
  videos: ReadonlyArray<Pick<Video, 'id' | 'status' | 'quizState'>>,
  minQuestions: number,
): Promise<Map<string, QuizLessonState>> {
  const where = { videoId: { in: videos.map((v) => v.id) } };
  const [tries, quizzes] = await Promise.all([
    userScoped(db.quizTry, userId).findMany({
      where,
      orderBy: { number: 'desc' },
      include: { quiz: { select: { retiredAt: true } } },
    }) as Promise<Array<QuizTry & { quiz: { retiredAt: Date | null } }>>,
    db.quiz.findMany({
      where: { ...where, retiredAt: null },
      select: {
        videoId: true,
        _count: { select: { questions: { where: { supersededAt: null, removedAt: null } } } },
      },
    }),
  ]);
  const enough = new Set(quizzes.filter((q) => q._count.questions >= minQuestions).map((q) => q.videoId));
  const states = new Map<string, QuizLessonState>(
    videos.map((v) => [
      v.id,
      { submitted: null, open: null, startable: v.status === 'ready' && v.quizState === 'ready' && enough.has(v.id), lastAt: null },
    ]),
  );
  // highest number first, so the first match of each kind is the latest
  for (const { quiz, ...t } of tries) {
    const state = states.get(t.videoId);
    if (!state) continue;
    if (t.submittedAt) state.submitted ??= t;
    else if (!quiz.retiredAt) state.open ??= t;
    if (!state.lastAt || t.updatedAt > state.lastAt) state.lastAt = t.updatedAt;
  }
  return states;
}
