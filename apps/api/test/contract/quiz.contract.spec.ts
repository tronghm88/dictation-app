/* eslint-disable @typescript-eslint/no-explicit-any -- the fake Prisma client is untyped on purpose */
import { type AppConfig, loadConfig } from '../../src/common/config/config';
import type { PrismaService } from '../../src/common/db/prisma.service';
import { ProblemException } from '../../src/common/http/problem';
import { QuizController } from '../../src/quiz/quiz.controller';
import type { QuizEditorService } from '../../src/quiz/quiz-editor.service';
import type { QuizReportsService } from '../../src/quiz/quiz-reports.service';
import { QuizService } from '../../src/quiz/quiz.service';
import { validateResponse } from './openapi-validator';

/**
 * Spec 007 T037: the learner quiz routes against packages/contracts/openapi.yaml, and FR-021: no
 * answer before submit contains a correct answer or evidence. The answers are produced by the real
 * controller and service over a small in-memory fake of the Prisma client; quiz-tries.spec.ts
 * checks the same routes on a real database. All text is made up.
 */

const LIBRARY = '0193b6a0-0000-7000-8000-00000000000a';
const LEARNER = '0193b6a0-0000-7000-8000-00000000000c';
const VIDEO = '0193b6a0-0000-7000-8000-000000000101';
const QUIZ = '0193b6a0-0000-7000-8000-000000000501';
const QUESTIONS = [0, 1, 2].map((i) => ({
  id: `0193b6a0-0000-7000-8000-00000000060${i}`,
  quizId: QUIZ,
  position: i,
  type: ['main', 'detail', 'inference'][i]!,
  text: `Sample question ${i}?`,
  options: ['one', 'two', 'three'],
  answerIdx: i,
  evidence: [{ text: 'A sample sentence.', start: 0, end: 4 }],
  supersededAt: null,
  removedAt: null,
}));

const config: AppConfig = loadConfig({
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  JWT_ACCESS_SECRET: 'contract-test-secret-0123456789abcdef',
  QUIZ_ENABLED: 'true',
  QUIZ_SHORT_PART_MIN_S: '5',
  QUIZ_SHORT_PART_MAX_S: '10',
});

function fakePrisma(): PrismaService {
  const tries: any[] = [];
  const video = {
    id: VIDEO,
    userId: LEARNER,
    title: 'A sample lesson',
    source: 'youtube',
    youtubeId: 'sampleVideo',
    durationS: 12,
    status: 'ready',
    quizState: 'ready',
    quizRecreateCount: 0,
    cefrLevel: null,
    levelEstimate: null,
  };
  const matches = (row: any, where: any): boolean =>
    Object.entries(where ?? {}).every(([key, want]: [string, any]) => {
      if (want === null) return row[key] === null;
      if (typeof want === 'object' && 'not' in want) return row[key] !== want.not;
      if (typeof want === 'object' && 'in' in want) return want.in.includes(row[key]);
      return row[key] === want;
    });
  const sorted = (rows: any[], orderBy: any) =>
    orderBy?.number ? [...rows].sort((a, b) => (orderBy.number === 'asc' ? a.number - b.number : b.number - a.number)) : rows;
  const withQuiz = (row: any) => (row ? { ...row, quiz: { retiredAt: null } } : null);
  const client: any = {
    user: {
      findUnique: async () => ({ kind: 'learner', status: 'active', libraryAccess: true, isModerator: false }),
      findFirst: async () => ({ id: LIBRARY }),
    },
    video: { findFirst: async () => video },
    lessonProgress: { findMany: async () => [] },
    practiceSession: { findMany: async () => [] },
    lessonTabUse: { findFirst: async () => ({ tab: 'quiz' }) },
    quizQuestionReport: { findMany: async () => [] },
    segment: {
      findMany: async () => [
        { idx: 0, start: 0, end: 4, text: 'A sample sentence.', editedText: null },
        { idx: 1, start: 5, end: 12, text: 'Another one.', editedText: 'Another sentence.' },
      ],
    },
    quiz: { findFirst: async () => ({ id: QUIZ, questions: QUESTIONS }) },
    quizQuestion: { findMany: async ({ where }: any) => QUESTIONS.filter((q) => where.id.in.includes(q.id)) },
    quizTry: {
      findFirst: async ({ where, orderBy }: any) => withQuiz(sorted(tries.filter((t) => matches(t, where)), orderBy)[0]),
      findMany: async ({ where, orderBy }: any) => sorted(tries.filter((t) => matches(t, where)), orderBy),
      create: async ({ data }: any) => {
        const row = {
          firstAnswers: null,
          listensStarted: 0,
          listensFinished: 0,
          shortPlaysUsed: 0,
          positionS: 0,
          submittedAt: null,
          ...data,
        };
        tries.push(row);
        return row;
      },
      updateMany: async ({ where, data }: any) => {
        const rows = tries.filter((t) => matches(t, where));
        for (const row of rows) Object.assign(row, data);
        return { count: rows.length };
      },
      deleteMany: async () => ({ count: 0 }),
    },
    $queryRaw: async (strings: TemplateStringsArray) =>
      strings.join(' ').includes('FROM videos') ? [{ quizState: video.quizState }] : [{ id: 'locked' }],
    $transaction: async (run: (tx: any) => unknown) => run(client),
  };
  return client as PrismaService;
}

const service = new QuizService(fakePrisma(), config, { now: () => new Date('2026-12-24T08:00:00Z') });
// the report and recreate routes are checked in quiz-reports.spec.ts and quiz-editor.spec.ts
const controller = new QuizController(service, {} as QuizEditorService, {} as QuizReportsService);

/** The body as it goes over the wire. */
const wire = (body: unknown): unknown => JSON.parse(JSON.stringify(body));
function expectContract(method: string, path: string, body: unknown, status = 200, type?: string): void {
  const result = validateResponse(method, path, status, wire(body), type);
  expect(result.errors).toEqual([]);
}
const expectNoAnswers = (body: unknown) => expect(JSON.stringify(body)).not.toMatch(/answerIdx|"correct"|evidence/);

async function problem(call: Promise<unknown>, method: string, path: string, status: number): Promise<void> {
  const err = await call.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(ProblemException);
  expect((err as ProblemException).getStatus()).toBe(status);
  expectContract(method, path, (err as ProblemException).toProblem(), status, 'application/problem+json');
}

describe('quiz learner routes (spec 007 contracts/learner-api.md)', () => {
  let tryId: string;
  let parts: Array<{ startS: number }>;

  it('the read before a try, and the new try', async () => {
    const read = await controller.read(LEARNER, VIDEO);
    expectContract('GET', '/videos/{videoId}/quiz', read);
    expectNoAnswers(read);
    expect(read.questions).toHaveLength(3);

    const state = await controller.start(LEARNER, VIDEO);
    tryId = state.id;
    expectContract('POST', '/videos/{videoId}/quiz/tries', state);
    expectNoAnswers(state);
  });

  it('listens, saves and short plays', async () => {
    const answered = await controller.save(LEARNER, tryId, { answers: { [QUESTIONS[0]!.id]: 0 } });
    expectContract('PATCH', '/quiz-tries/{tryId}', answered);
    for (const listen of [1, 2]) {
      const started = await controller.listen(LEARNER, tryId);
      expectContract('POST', '/quiz-tries/{tryId}/listens', started);
      expect(started.listensStarted).toBe(listen);
      const ended = await controller.save(LEARNER, tryId, { listenEnded: true });
      expectContract('PATCH', '/quiz-tries/{tryId}', ended);
      expectNoAnswers(ended);
      parts = ended.shortParts;
    }
    expect(parts.length).toBeGreaterThan(0);
    const played = await controller.shortPlay(LEARNER, tryId, { startS: parts[0]!.startS });
    expectContract('POST', '/quiz-tries/{tryId}/short-plays', played);
    expectNoAnswers(played);
    await problem(controller.listen(LEARNER, tryId), 'POST', '/quiz-tries/{tryId}/listens', 409);

    const read = await controller.read(LEARNER, VIDEO);
    expectContract('GET', '/videos/{videoId}/quiz', read);
    expectNoAnswers(read);
  });

  it('a refused submit with blanks, then the result', async () => {
    await problem(controller.submit(LEARNER, tryId, { confirmBlank: false }), 'POST', '/quiz-tries/{tryId}/submit', 409);
    await problem(controller.result(LEARNER, tryId), 'GET', '/quiz-tries/{tryId}', 409);

    const submitted = await controller.submit(LEARNER, tryId, { confirmBlank: true });
    expectContract('POST', '/quiz-tries/{tryId}/submit', submitted);
    const result = await controller.result(LEARNER, tryId);
    expectContract('GET', '/quiz-tries/{tryId}', result);
    expect(result).toEqual(submitted);

    const read = await controller.read(LEARNER, VIDEO);
    expectContract('GET', '/videos/{videoId}/quiz', read);
    expectNoAnswers(read);
    expect(read.results.latest?.tryId).toBe(tryId);
  });
});
