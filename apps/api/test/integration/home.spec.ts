import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { seedFixtureLesson } from '../../prisma/seed-fixture-lesson';
import { expectMatchesContract } from '../contract/openapi-validator';
import { seedQuiz, seedTry } from './quiz-fixture';
import {
  createTestApp,
  createUser,
  disconnectTestPrisma,
  libraryAccountIdForTest,
  loginAs,
  testPrisma,
  truncateAll,
} from './setup';

/** Spec 010 T009, T010: `GET /home` against the real database and the OpenAPI contract. */
describe('GET /home', () => {
  let app: INestApplication;
  const prisma = testPrisma();
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createTestApp({ QUIZ_ENABLED: 'true', LIBRARY_ENABLED: 'true' });
  });
  afterAll(async () => {
    await app.close();
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    await truncateAll();
  });

  async function learner(email?: string) {
    const { userId, accessToken } = await loginAs(app, email);
    const get = async (query = '?dictation=true') => {
      const res = await http().get(`/api/home${query}`).set('Authorization', `Bearer ${accessToken}`);
      if (res.status === 200) expectMatchesContract(res, 'get', '/home');
      return res;
    };
    return { userId, accessToken, get };
  }

  const lessonOf = (ownerId: string, youtubeId = 'fixtureLes1') => seedFixtureLesson(prisma, ownerId, youtubeId);

  /** Attempts of `userId` on the first `done` sentences, plus one in progress. */
  async function practise(userId: string, videoId: string, segmentIds: string[], done: number, at = '2026-12-01T01:00:00Z') {
    const session = await prisma.practiceSession.create({ data: { id: uuidv7(), userId, videoId } });
    const start = new Date(at).getTime();
    await prisma.segmentAttempt.createMany({
      data: segmentIds.slice(0, done + 1).map((segmentId, i) => ({
        id: uuidv7(),
        sessionId: session.id,
        segmentId,
        status: i < done ? ('completed' as const) : ('in_progress' as const),
        startedAt: new Date(start + i * 1000),
      })),
    });
  }

  const card = (userId: string, segmentId: string, text: string, dueAt: Date) =>
    prisma.notebookEntry.create({
      data: { id: uuidv7(), userId, segmentId, text, card: { create: { id: uuidv7(), dueAt } } },
    });

  it('gives the unfinished dictation with finished and all sentences', async () => {
    const { userId, get } = await learner();
    const { videoId, segmentIds } = await lessonOf(userId);
    await practise(userId, videoId, segmentIds, 3);
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      main: {
        videoId,
        title: expect.any(String),
        youtubeId: 'fixtureLes1',
        source: 'youtube',
        exercise: 'dictation',
        done: 3,
        total: segmentIds.length,
      },
      waitingDictation: null,
      more: null,
      cardsDue: 0,
      newLearner: true,
      preparing: false,
    });
  });

  it('gives no main task for a lesson that was only opened', async () => {
    const { userId, get } = await learner();
    const { videoId } = await lessonOf(userId);
    await prisma.lessonProgress.create({ data: { userId, videoId, currentSegmentIdx: 2 } });
    expect((await get()).body).toEqual({ main: null, more: null, waitingDictation: null, cardsDue: 0, newLearner: true, preparing: false });
  });

  it('offers an open quiz try, and on a phone names the dictation that waits', async () => {
    const { userId, get } = await learner();
    const dictation = await lessonOf(userId);
    await practise(userId, dictation.videoId, dictation.segmentIds, 1);
    const quizLesson = await lessonOf(userId, 'fixtureLes2');
    const quizId = await seedQuiz(quizLesson.videoId);
    await seedTry(userId, quizLesson.videoId, quizId, 1, false);

    const computer = (await get()).body;
    expect(computer.main).toMatchObject({ videoId: quizLesson.videoId, exercise: 'quiz' });
    const phone = (await get('?dictation=false')).body;
    expect(phone.main).toMatchObject({ videoId: quizLesson.videoId, exercise: 'quiz' });
    expect(phone.waitingDictation).toMatchObject({ videoId: dictation.videoId });
  });

  it('never gives a removed or not ready lesson, or a library lesson without access', async () => {
    const { userId, get } = await learner();
    const removed = await lessonOf(userId, 'removedOne1');
    const preparing = await lessonOf(userId, 'preparing11');
    const library = await lessonOf(await libraryAccountIdForTest(), 'libraryOne1');
    for (const l of [removed, preparing, library]) await practise(userId, l.videoId, l.segmentIds, 1);
    await prisma.video.update({ where: { id: removed.videoId }, data: { removedAt: new Date() } });
    await prisma.video.update({ where: { id: preparing.videoId }, data: { status: 'processing' } });
    expect((await get()).body.main).toBeNull();

    await prisma.user.update({ where: { id: userId }, data: { libraryAccess: true } });
    expect((await get()).body.main).toMatchObject({ videoId: library.videoId });
  });

  it('never gives another learner’s work', async () => {
    const { get } = await learner();
    const other = await createUser('other@example.com');
    const theirs = await lessonOf(other.id);
    await practise(other.id, theirs.videoId, theirs.segmentIds, 2);
    expect((await get()).body).toEqual({ main: null, more: null, waitingDictation: null, cardsDue: 0, newLearner: true, preparing: false });
  });

  it('offers one more exercise and counts only the learner’s cards that are due', async () => {
    const { userId, get } = await learner();
    const first = await lessonOf(userId);
    await practise(userId, first.videoId, first.segmentIds, 1, '2026-12-01T01:00:00Z');
    const second = await lessonOf(userId, 'fixtureLes2');
    await practise(userId, second.videoId, second.segmentIds, 2, '2026-12-02T01:00:00Z');
    const other = await createUser('other@example.com');
    await card(userId, first.segmentIds[0]!, 'due now', new Date(Date.now() - 1000));
    await card(userId, first.segmentIds[0]!, 'due yesterday', new Date(Date.now() - 86_400_000));
    await card(userId, first.segmentIds[0]!, 'due tomorrow', new Date(Date.now() + 86_400_000));
    await card(other.id, first.segmentIds[0]!, 'theirs', new Date(Date.now() - 1000));

    const res = (await get()).body;
    expect(res.main).toMatchObject({ videoId: second.videoId });
    expect(res.more).toMatchObject({ videoId: first.videoId, exercise: 'dictation', done: 1 });
    expect(res.cardsDue).toBe(2);
    expect((await get('?dictation=false')).body.more).toBeNull();
  });

  it('is a new learner only without any study activity', async () => {
    const { userId, get } = await learner();
    expect((await get()).body.newLearner).toBe(true);
    await prisma.dailyActivity.create({ data: { userId, date: new Date('2026-12-01'), activeSeconds: 30 } });
    expect((await get()).body.newLearner).toBe(false);
  });

  it('says that the only lesson is being prepared', async () => {
    const { userId, get } = await learner();
    const status = (videoId: string, to: 'queued' | 'processing' | 'ready' | 'failed') =>
      prisma.video.update({ where: { id: videoId }, data: { status: to } });
    expect((await get()).body.preparing).toBe(false); // no lesson at all
    const first = await lessonOf(userId);
    await status(first.videoId, 'processing');
    expect((await get()).body.preparing).toBe(true);
    const failed = await lessonOf(userId, 'fixtureLes2');
    await status(failed.videoId, 'failed');
    expect((await get()).body.preparing).toBe(true); // a failed lesson does not count
    await status(failed.videoId, 'ready');
    expect((await get()).body.preparing).toBe(false);
  });

  it('answers quickly for a learner with 200 worked lessons (spec 010 T059)', async () => {
    const { userId, get } = await learner();
    for (let i = 0; i < 200; i++) {
      const l = await lessonOf(userId, `many${String(i).padStart(7, '0')}`);
      await practise(userId, l.videoId, l.segmentIds, 1, new Date(Date.UTC(2026, 10, 1, 0, i)).toISOString());
    }
    const started = performance.now();
    const res = await get();
    const took = performance.now() - started;
    expect(res.body.main).toMatchObject({ done: 1 });
    expect(took).toBeLessThan(500);
  }, 120_000);

  it('moves a lesson up when the learner replays a sentence without finishing it', async () => {
    const { userId, accessToken, get } = await learner();
    const older = await lessonOf(userId);
    await practise(userId, older.videoId, older.segmentIds, 1, '2026-12-01T01:00:00Z');
    const newer = await lessonOf(userId, 'fixtureLes2');
    await practise(userId, newer.videoId, newer.segmentIds, 1, '2026-12-02T01:00:00Z');
    expect((await get()).body.main).toMatchObject({ videoId: newer.videoId });

    const open = await prisma.segmentAttempt.findFirstOrThrow({
      where: { status: 'in_progress', session: { videoId: older.videoId } },
    });
    const saved = await http()
      .patch(`/api/attempts/${open.id}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ replaysFull: 1 });
    expect(saved.status).toBeLessThan(300);
    expect((await get()).body.main).toMatchObject({ videoId: older.videoId });
  });

  it('requires the dictation parameter and a signed-in learner', async () => {
    const { get } = await learner();
    expect((await get('')).status).toBe(400);
    expect((await get('?dictation=yes')).status).toBe(400);
    expect((await http().get('/api/home?dictation=true')).status).toBe(401);
  });
});
