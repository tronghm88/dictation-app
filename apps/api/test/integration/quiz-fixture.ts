import { uuidv7 } from 'uuidv7';
import { testPrisma } from './setup';

/**
 * Spec 007 test helpers: quiz results as the worker sends them, and quiz rows as the api stores
 * them. All text is made up; evidence numbers are the sentence `idx` of the seeded lesson.
 */

export const quizQuestion = (change: Record<string, unknown> = {}) => ({
  type: 'detail',
  text: 'What colour is the sample box?',
  options: ['Red', 'Green', 'Blue'],
  answerIdx: 0,
  evidence: [0],
  ...change,
});

/** A `QuizResult` with one question per evidence list, given in the order the worker would send. */
export function quizResult(evidence: number[][] = [[0], [1], [0, 1]], change: Record<string, unknown> = {}) {
  return {
    level: 'B1',
    promptVersion: 'quiz-v1',
    model: 'test-model',
    questions: evidence.map((e, i) => quizQuestion({ text: `Sample question ${i}?`, evidence: e })),
    ...change,
  };
}

/** A stored active quiz with three active questions (and optionally old versions of them). */
export async function seedQuiz(videoId: string, options: { withOldVersions?: boolean } = {}): Promise<string> {
  const prisma = testPrisma();
  const quizId = uuidv7();
  await prisma.quiz.create({
    data: { id: quizId, videoId, level: 'B1', promptVersion: 'quiz-v1', model: 'seed-model', timelineVersion: 0 },
  });
  const row = (position: number, text: string) => ({
    id: uuidv7(),
    quizId,
    position,
    type: 'detail' as const,
    text,
    options: ['one', 'two', 'three'],
    answerIdx: position,
    evidence: [{ text: `Seed sentence ${position}.`, start: position, end: position + 1 }],
  });
  await prisma.quizQuestion.createMany({ data: [row(0, 'Seed 0?'), row(1, 'Seed 1?'), row(2, 'Seed 2?')] });
  if (options.withOldVersions) {
    await prisma.quizQuestion.create({ data: { ...row(0, 'Superseded?'), supersededAt: new Date() } });
    await prisma.quizQuestion.create({ data: { ...row(1, 'Removed?'), removedAt: new Date() } });
  }
  await prisma.video.update({ where: { id: videoId }, data: { quizState: 'ready' } });
  return quizId;
}

/** An open (`submittedAt` null) or submitted try on a quiz. */
export async function seedTry(userId: string, videoId: string, quizId: string, number: number, submitted: boolean) {
  return testPrisma().quizTry.create({
    data: {
      id: uuidv7(),
      userId,
      videoId,
      quizId,
      number,
      questionIds: [],
      answers: {},
      submittedAt: submitted ? new Date() : null,
    },
  });
}
