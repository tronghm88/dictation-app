import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { seedFixtureLesson } from '../../prisma/seed-fixture-lesson';
import { QuizSweeper } from '../../src/quiz/quiz-sweeper';
import { expectMatchesContract } from '../contract/openapi-validator';
import { FakeAudioStore } from './fake-audio-store';
import { quizResult, seedQuiz, seedTry } from './quiz-fixture';
import {
  TEST_ORIGIN,
  adminLogin,
  createAdmin,
  createDeviceToken,
  createTestApp,
  createUser,
  disconnectTestPrisma,
  libraryAccountIdForTest,
  loginAs,
  testPrisma,
  truncateAll,
} from './setup';

/**
 * Spec 007 T015 (US2): the backfill sweeper, and what happens to quizzes and quiz jobs when a
 * lesson is moved, returned, copied from a suggestion or deleted (data-model §8).
 */
describe('quiz and lesson operations (spec 007 US2)', () => {
  const store = new FakeAudioStore();
  let app: INestApplication;
  let cookie: string;
  const prisma = testPrisma();
  const http = () => request(app.getHttpServer());
  const adminPost = (path: string, body: object = {}) =>
    http().post(`/api/admin${path}`).set('Origin', TEST_ORIGIN).set('Cookie', cookie).send(body);
  const ingest = (token: string, path: string, body: object) =>
    http().post(`/api/ingest${path}`).set('Authorization', `Bearer ${token}`).set('X-Ingest-Contract', '1').send(body);
  const next = (token: string) => ingest(token, '/jobs/next', { types: ['create_quiz'] });
  const sweep = () => app.get(QuizSweeper).sweep();

  const state = async (id: string) => (await prisma.video.findUniqueOrThrow({ where: { id } })).quizState;
  const quizJobs = (videoId: string) => prisma.job.findMany({ where: { refId: videoId, type: 'create_quiz' } });

  /** A ready lesson of `userId`; `youtubeId` must be 11 characters. */
  async function lesson(userId: string, youtubeId: string, data: Record<string, unknown> = {}): Promise<string> {
    const { videoId } = await seedFixtureLesson(prisma, userId, youtubeId);
    await prisma.video.update({ where: { id: videoId }, data });
    return videoId;
  }

  async function libraryDevice() {
    const owner = await createUser(`operator${uuidv7()}@example.com`);
    const d = await createDeviceToken(owner.id);
    await prisma.device.update({ where: { id: d.deviceId }, data: { servesLibrary: true } });
    return d;
  }

  beforeAll(async () => {
    app = await createTestApp({ QUIZ_ENABLED: 'true', LIBRARY_ENABLED: 'true' }, { audioStore: store });
  });
  afterAll(async () => {
    await app.close();
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    await truncateAll();
    store.reset();
    await createAdmin();
    cookie = await adminLogin(app);
  });

  describe('sweeper', () => {
    it('queues each ready lesson once, oldest lesson first, and skips removed, unfinished and tried ones', async () => {
      const learner = await createUser('learner@example.com');
      const libraryId = await libraryAccountIdForTest();
      const newer = await lesson(learner.id, 'readyNewer1', { createdAt: new Date('2026-01-02') });
      const older = await lesson(libraryId, 'readyOlder1', { createdAt: new Date('2026-01-01'), origin: 'admin_link' });
      const skipped = [
        await lesson(libraryId, 'removedOne1', { origin: 'admin_link', removedAt: new Date() }),
        await lesson(learner.id, 'processing1', { status: 'processing' }),
        await lesson(learner.id, 'failedOne11', { status: 'failed' }),
        await lesson(learner.id, 'readyQuiz11', { quizState: 'ready' }),
        await lesson(learner.id, 'noQuizAble1', { quizState: 'unavailable' }),
      ];

      expect(await sweep()).toBe(2);
      expect(await sweep()).toBe(0);

      const jobs = await prisma.job.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
      expect(jobs.map((j) => [j.type, j.refId, j.userId, j.status])).toEqual([
        ['create_quiz', older, libraryId, 'queued'],
        ['create_quiz', newer, learner.id, 'queued'],
      ]);
      expect([await state(older), await state(newer)]).toEqual(['queued', 'queued']);
      expect(await Promise.all(skipped.map(state))).toEqual([null, null, null, 'ready', 'unavailable']);
      expect(await prisma.lessonQuotaUse.count()).toBe(0);
    });

    it('two runs at the same time queue a lesson once', async () => {
      const learner = await createUser('learner@example.com');
      const id = await lesson(learner.id, 'readyLesson');
      const counts = await Promise.all([sweep(), sweep()]);
      expect(counts.sort()).toEqual([0, 1]);
      expect(await quizJobs(id)).toHaveLength(1);
    });
  });

  describe('admin move and return', () => {
    /** A learner's lesson with a claimed (`processing`) job, and one with a `queued` job. */
    async function twoQueuedLessons(ownerId: string, deviceToken: string, data: Record<string, unknown> = {}) {
      const processing = await lesson(ownerId, 'processing1', { ...data, createdAt: new Date('2026-01-01') });
      const queued = await lesson(ownerId, 'queuedOne11', { ...data, createdAt: new Date('2026-01-02') });
      await sweep();
      const claim = await next(deviceToken);
      expect(claim.status).toBe(200);
      const held = await prisma.job.findUniqueOrThrow({ where: { id: claim.body.jobId } });
      expect(held.refId).toBe(processing);
      return { processing, queued, heldJobId: held.id };
    }

    it('move drops queued and processing quiz jobs and sets `queued` back to null, so the sweeper queues again', async () => {
      const learner = await createUser('learner@example.com');
      const device = await createDeviceToken(learner.id);
      const { processing, queued, heldJobId } = await twoQueuedLessons(learner.id, device.token);
      const done = await lesson(learner.id, 'alreadyDone');
      await seedQuiz(done);
      // a recreation waiting for a lesson that has a quiz keeps `ready`
      await prisma.job.create({ data: { id: uuidv7(), userId: learner.id, type: 'create_quiz', refId: done } });
      const untouched = await lesson(learner.id, 'stayingHere');
      await sweep();

      const res = await adminPost('/library/move', { userId: learner.id, videoIds: [processing, queued, done] });
      expect(res.status).toBe(200);
      expectMatchesContract(res, 'POST', '/admin/library/move');

      expect(await prisma.job.count({ where: { refId: { in: [processing, queued, done] } } })).toBe(0);
      expect([await state(processing), await state(queued), await state(done)]).toEqual([null, null, 'ready']);
      expect(await prisma.quiz.count({ where: { videoId: done } })).toBe(1);
      expect(await quizJobs(untouched)).toHaveLength(1);
      // the worker that still has the dropped job is told it is gone
      const late = await ingest(device.token, `/jobs/${heldJobId}/result`, { quiz: quizResult() });
      expect(late.status).toBe(404);

      expect(await sweep()).toBe(2);
      const libraryId = await libraryAccountIdForTest();
      expect((await quizJobs(processing)).map((j) => j.userId)).toEqual([libraryId]);
    });

    it('return does the same for a lesson that goes back to its learner', async () => {
      const learner = await createUser('learner@example.com');
      const libraryId = await libraryAccountIdForTest();
      const d = await libraryDevice();
      const moved = { origin: 'moved', movedFromUserId: learner.id };
      const { processing, queued } = await twoQueuedLessons(libraryId, d.token, moved);

      expect((await adminPost(`/library/${processing}/remove`, { mode: 'return' })).status).toBe(200);
      expect((await adminPost(`/library/${queued}/remove`, { mode: 'return' })).status).toBe(200);

      expect(await prisma.job.count()).toBe(0);
      expect([await state(processing), await state(queued)]).toEqual([null, null]);
      expect(await sweep()).toBe(2);
      expect((await quizJobs(queued)).map((j) => j.userId)).toEqual([learner.id]);
    });

    it('a refused move changes nothing', async () => {
      const learner = await createUser('learner@example.com');
      const ready = await lesson(learner.id, 'readyLesson');
      await sweep();
      const busy = await lesson(learner.id, 'processing1', { status: 'processing' });
      const res = await adminPost('/library/move', { userId: learner.id, videoIds: [ready, busy] });
      expect(res.status).toBe(409);
      expect(await quizJobs(ready)).toHaveLength(1);
      expect(await state(ready)).toBe('queued');
    });
  });

  describe('suggestion approval', () => {
    async function approveSuggestionOf(videoId: string, userId: string): Promise<string> {
      const id = uuidv7();
      await prisma.librarySuggestion.create({ data: { id, userId, videoId } });
      const res = await adminPost(`/suggestions/${id}/approve`, { categoryId: null, cefrLevel: 'B1', tags: [] });
      expect(res.status).toBe(200);
      return res.body.libraryVideoId as string;
    }

    it('copies the active quiz and its active questions with new ids, and the state; no tries', async () => {
      const learner = await createUser('learner@example.com');
      const own = await lesson(learner.id, 'sharedVideo');
      const oldId = await seedQuiz(own);
      await prisma.quiz.update({ where: { id: oldId }, data: { retiredAt: new Date() } });
      const quizId = await seedQuiz(own, { withOldVersions: true });
      await seedTry(learner.id, own, quizId, 1, true);

      const copy = await approveSuggestionOf(own, learner.id);

      expect(await state(copy)).toBe('ready');
      const copied = await prisma.quiz.findMany({
        where: { videoId: copy },
        include: { questions: { orderBy: { position: 'asc' } } },
      });
      expect(copied).toHaveLength(1);
      expect(copied[0]!.id).not.toBe(quizId);
      expect(copied[0]).toMatchObject({ level: 'B1', model: 'seed-model', timelineVersion: 0, retiredAt: null });
      const source = await prisma.quizQuestion.findMany({
        where: { quizId, supersededAt: null, removedAt: null },
        orderBy: { position: 'asc' },
      });
      const content = (q: (typeof source)[number]) => [q.position, q.type, q.text, q.options, q.answerIdx, q.evidence];
      expect(copied[0]!.questions.map(content)).toEqual(source.map(content));
      expect(copied[0]!.questions.map((q) => q.id).filter((id) => source.some((s) => s.id === id))).toEqual([]);
      expect(await prisma.quizTry.count({ where: { videoId: copy } })).toBe(0);
      expect(await prisma.quiz.count({ where: { videoId: own } })).toBe(2);
    });

    it('copies `unavailable`, but not `queued`: the copy has no job, so the sweeper must see it', async () => {
      const learner = await createUser('learner@example.com');
      const none = await lesson(learner.id, 'noQuizAble1', { quizState: 'unavailable' });
      expect(await state(await approveSuggestionOf(none, learner.id))).toBe('unavailable');
      const waiting = await lesson(learner.id, 'waitingOne1', { quizState: 'queued' });
      expect(await state(await approveSuggestionOf(waiting, learner.id))).toBeNull();
    });
  });

  it('deleting an own lesson removes its quiz, questions, tries and quiz job', async () => {
    const learner = await loginAs(app, 'learner@example.com');
    const id = await lesson(learner.userId, 'readyLesson');
    const quizId = await seedQuiz(id);
    await seedTry(learner.userId, id, quizId, 1, true);
    await prisma.job.create({ data: { id: uuidv7(), userId: learner.userId, type: 'create_quiz', refId: id } });

    const res = await http().delete(`/api/videos/${id}`).set('Authorization', `Bearer ${learner.accessToken}`);
    expect(res.status).toBe(204);
    expect([
      await prisma.quiz.count(),
      await prisma.quizQuestion.count(),
      await prisma.quizTry.count(),
      await prisma.job.count(),
    ]).toEqual([0, 0, 0, 0]);
  });
});
