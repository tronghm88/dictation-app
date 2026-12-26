import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { seedFixtureLesson } from '../../prisma/seed-fixture-lesson';
import { expectMatchesContract } from '../contract/openapi-validator';
import { seedQuiz, seedTry } from './quiz-fixture';
import {
  createTestApp,
  disconnectTestPrisma,
  libraryAccountIdForTest,
  loginAs,
  testPrisma,
  truncateAll,
} from './setup';

/**
 * Spec 007 T056 (US3): the last used tab of a lesson (FR-032) and the state of both exercises on
 * the lesson lists (FR-034). Practice data is per learner, also on a shared library lesson.
 */
describe('lesson tabs and tile status (spec 007 US3, api)', () => {
  let app: INestApplication;
  const prisma = testPrisma();
  const http = () => request(app.getHttpServer());

  type Learner = { userId: string; accessToken: string };
  const auth = (l: Learner) => `Bearer ${l.accessToken}`;
  const read = (l: Learner, videoId: string) => http().get(`/api/videos/${videoId}/quiz`).set('Authorization', auth(l));
  const setTab = (l: Learner, videoId: string, body: object) =>
    http().put(`/api/videos/${videoId}/tab`).set('Authorization', auth(l)).send(body);

  async function learner(email = 'owner@example.com'): Promise<Learner> {
    const me = await loginAs(app, email);
    await prisma.user.update({ where: { id: me.userId }, data: { libraryAccess: true } });
    return me;
  }

  async function lesson(userId: string, youtubeId: string, options: { quiz?: boolean } = {}) {
    const seeded = await seedFixtureLesson(prisma, userId, youtubeId);
    const quizId = options.quiz ? await seedQuiz(seeded.videoId) : '';
    const rows = await prisma.quizQuestion.findMany({ where: { quizId: quizId || uuidv7() }, orderBy: { position: 'asc' } });
    return { ...seeded, quizId, q: rows.map((r) => r.id) };
  }

  /** A submitted try with these answers (question `i` of a seeded quiz has the correct option `i`). */
  async function submittedTry(userId: string, l: { videoId: string; quizId: string; q: string[] }, number: number, right: number) {
    const answers = Object.fromEntries(l.q.slice(0, right).map((id, i) => [id, i]));
    await prisma.quizTry.create({
      data: {
        id: uuidv7(),
        userId,
        videoId: l.videoId,
        quizId: l.quizId,
        number,
        questionIds: l.q,
        answers,
        firstAnswers: answers,
        submittedAt: new Date(),
      },
    });
  }

  async function dictationAttempt(l: Learner, videoId: string, segmentId: string): Promise<void> {
    const session = await http().post('/api/sessions').set('Authorization', auth(l)).send({ videoId });
    expect(session.status).toBe(201);
    const attempt = await http()
      .post('/api/attempts')
      .set('Authorization', auth(l))
      .send({ sessionId: session.body.id, segmentId });
    expect(attempt.status).toBe(201);
  }

  async function practiceOf(l: Learner) {
    const res = await http().get('/api/videos').set('Authorization', auth(l));
    expect(res.status).toBe(200);
    expectMatchesContract(res, 'GET', '/videos');
    return Object.fromEntries((res.body as Array<{ id: string; practice?: unknown }>).map((v) => [v.id, v.practice]));
  }

  describe('with the quiz on', () => {
    beforeAll(async () => {
      app = await createTestApp({ QUIZ_ENABLED: 'true', LIBRARY_ENABLED: 'true' });
    });
    afterAll(async () => {
      await app.close();
    });
    beforeEach(async () => {
      await truncateAll();
    });

    describe('PUT /videos/{videoId}/tab', () => {
      it('remembers the tab of each learner on each lesson', async () => {
        const a = await learner('a@example.com');
        const b = await learner('b@example.com');
        const lib = await lesson(await libraryAccountIdForTest(), 'libLesson01', { quiz: true });
        const other = await lesson(await libraryAccountIdForTest(), 'libLesson02');
        expect((await read(a, lib.videoId)).body.lastTab).toBeNull();

        const res = await setTab(a, lib.videoId, { tab: 'dictation' });
        expect(res.status).toBe(204);
        expectMatchesContract(res, 'PUT', '/videos/{videoId}/tab');
        expect((await read(a, lib.videoId)).body.lastTab).toBe('dictation');
        expect((await setTab(a, lib.videoId, { tab: 'quiz' })).status).toBe(204);
        expect((await read(a, lib.videoId)).body.lastTab).toBe('quiz');
        expect((await read(b, lib.videoId)).body.lastTab).toBeNull();
        expect((await read(a, other.videoId)).body.lastTab).toBeNull();
        expect(await prisma.lessonTabUse.findMany({ select: { userId: true, tab: true } })).toEqual([
          { userId: a.userId, tab: 'quiz' },
        ]);
      });

      it('remembers the shadowing tab (spec 008 FR-015)', async () => {
        const a = await learner('a@example.com');
        const own = await lesson(a.userId, 'ownLesson01', { quiz: true });
        const res = await setTab(a, own.videoId, { tab: 'shadowing' });
        expect(res.status).toBe(204);
        expectMatchesContract(res, 'PUT', '/videos/{videoId}/tab');
        const after = await read(a, own.videoId);
        expect(after.body.lastTab).toBe('shadowing');
        expectMatchesContract(after, 'GET', '/videos/{videoId}/quiz');
      });

      it('follows the access rules of the lesson', async () => {
        const a = await learner('a@example.com');
        const stranger = await learner('stranger@example.com');
        const own = await lesson(a.userId, 'ownLesson01');
        expect((await setTab(stranger, own.videoId, { tab: 'quiz' })).status).toBe(404);
        expect((await setTab(a, 'not-an-id', { tab: 'quiz' })).status).toBe(404);
        expect((await http().put(`/api/videos/${own.videoId}/tab`).send({ tab: 'quiz' })).status).toBe(401);
        for (const body of [{}, { tab: 'other' }, { tab: 'quiz', extra: 1 }]) {
          const res = await setTab(a, own.videoId, body);
          expect(res.status).toBe(400);
          expectMatchesContract(res, 'PUT', '/videos/{videoId}/tab');
        }
        await prisma.video.update({ where: { id: own.videoId }, data: { status: 'processing' } });
        expect((await setTab(a, own.videoId, { tab: 'quiz' })).body.code).toBe('video_not_ready');
        expect(await prisma.lessonTabUse.count()).toBe(0);
      });
    });

    describe('practice on GET /videos', () => {
      it('gives the state of both exercises for own and library lessons', async () => {
        const a = await learner('a@example.com');
        const b = await learner('b@example.com');
        const libraryId = await libraryAccountIdForTest();
        const fresh = await lesson(a.userId, 'freshOne111', { quiz: true });
        const working = await lesson(a.userId, 'workingOne1', { quiz: true });
        await dictationAttempt(a, working.videoId, working.segmentIds[0]!);
        await seedTry(a.userId, working.videoId, working.quizId, 1, false);
        const done = await lesson(libraryId, 'libDone0001', { quiz: true });
        await prisma.lessonCompletion.create({
          data: { userId: a.userId, videoId: done.videoId, completedAt: new Date(), localDate: new Date() },
        });
        await submittedTry(a.userId, done, 1, 3);
        await submittedTry(a.userId, done, 2, 1);
        // a retake that is still open does not hide the latest score
        await seedTry(a.userId, done.videoId, done.quizId, 3, false);
        const none = await lesson(libraryId, 'libNoQuiz01');
        const progressOnly = await lesson(a.userId, 'progress111');
        await prisma.lessonProgress.create({
          data: { userId: a.userId, videoId: progressOnly.videoId, currentSegmentIdx: 2 },
        });
        const queued = await lesson(a.userId, 'queuedOne11');
        await prisma.video.update({ where: { id: queued.videoId }, data: { status: 'queued' } });

        const practice = await practiceOf(a);
        const state = (dictation: string, quiz: string, quizScore: number | null = null) => ({ dictation, quiz, quizScore });
        expect(practice[fresh.videoId]).toEqual(state('not_started', 'not_started'));
        expect(practice[working.videoId]).toEqual(state('in_progress', 'in_progress'));
        expect(practice[done.videoId]).toEqual(state('done', 'done', 33));
        expect(practice[none.videoId]).toEqual(state('not_started', 'unavailable'));
        expect(practice[progressOnly.videoId]).toEqual(state('in_progress', 'unavailable'));
        expect(practice[queued.videoId]).toEqual(state('not_started', 'unavailable'));
        // another learner sees nothing of this on the same library lessons
        const others = await practiceOf(b);
        expect(others[done.videoId]).toEqual(state('not_started', 'not_started'));
        expect(others[none.videoId]).toEqual(state('not_started', 'unavailable'));
      });

      it('ignores an open try on a replaced quiz, and counts no quiz below the minimum of questions', async () => {
        const a = await learner();
        const replaced = await lesson(a.userId, 'replaced111', { quiz: true });
        await seedTry(a.userId, replaced.videoId, replaced.quizId, 1, false);
        await prisma.quiz.update({ where: { id: replaced.quizId }, data: { retiredAt: new Date() } });
        await seedQuiz(replaced.videoId);
        const short = await lesson(a.userId, 'tooShort111', { quiz: true });
        await prisma.quizQuestion.update({ where: { id: short.q[0]! }, data: { removedAt: new Date() } });
        const scored = await lesson(a.userId, 'scoredOne11', { quiz: true });
        await submittedTry(a.userId, scored, 1, 1);
        await prisma.quizQuestion.updateMany({ where: { quizId: scored.quizId }, data: { removedAt: new Date() } });

        const practice = await practiceOf(a);
        expect(practice[replaced.videoId]).toMatchObject({ quiz: 'not_started' });
        expect(practice[short.videoId]).toMatchObject({ quiz: 'unavailable' });
        // the past try stays `done`; with no counted question it has no score
        expect(practice[scored.videoId]).toMatchObject({ quiz: 'done', quizScore: null });
      });

      it('an attempt without a saved position is dictation progress too, also for the default tab', async () => {
        const a = await learner();
        const own = await lesson(a.userId, 'attempt1111', { quiz: true });
        await dictationAttempt(a, own.videoId, own.segmentIds[0]!);
        await prisma.lessonProgress.deleteMany();
        expect((await read(a, own.videoId)).body.hasDictationProgress).toBe(true);
        expect((await practiceOf(a))[own.videoId]).toMatchObject({ dictation: 'in_progress' });
      });
    });
  });

  describe('with QUIZ_ENABLED=false', () => {
    beforeAll(async () => {
      app = await createTestApp();
    });
    afterAll(async () => {
      await app.close();
      await disconnectTestPrisma();
    });
    beforeEach(async () => {
      await truncateAll();
    });

    it('lessons have no practice field (the lists look as before); the tab is still remembered', async () => {
      const a = await learner();
      const own = await lesson(a.userId, 'ownLesson01', { quiz: true });
      expect((await practiceOf(a))[own.videoId]).toBeUndefined();
      expect((await setTab(a, own.videoId, { tab: 'dictation' })).status).toBe(204);
      expect((await read(a, own.videoId)).body).toMatchObject({ state: 'off', lastTab: 'dictation' });
      // spec 008 FR-015: the shadowing tab exists with the quiz off
      expect((await setTab(a, own.videoId, { tab: 'shadowing' })).status).toBe(204);
      expect((await read(a, own.videoId)).body).toMatchObject({ state: 'off', lastTab: 'shadowing' });
    });
  });
});
