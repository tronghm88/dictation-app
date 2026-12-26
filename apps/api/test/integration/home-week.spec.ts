import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { seedFixtureLesson } from '../../prisma/seed-fixture-lesson';
import type { Clock } from '../../src/common/time/clock';
import { dayToDate } from '../../src/common/time/local-day';
import { expectMatchesContract } from '../contract/openapi-validator';
import { createTestApp, createUser, disconnectTestPrisma, loginAs, testPrisma, truncateAll } from './setup';

/** Spec 010 T049 (FR-027, FR-028): this week against the same days of last week. */
describe('GET /home/week', () => {
  let app: INestApplication;
  let now = new Date();
  const clock: Clock = { now: () => now };
  const prisma = testPrisma();

  beforeAll(async () => {
    app = await createTestApp({}, { clock });
  });
  afterAll(async () => {
    await app.close();
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    await truncateAll();
    now = new Date('2026-12-15T05:00:00Z'); // Tuesday 12:00 in Asia/Ho_Chi_Minh
  });

  async function learner() {
    const { userId, accessToken } = await loginAs(app);
    const get = async () => {
      const res = await request(app.getHttpServer()).get('/api/home/week').set('Authorization', `Bearer ${accessToken}`);
      expect(res.status).toBe(200);
      expectMatchesContract(res, 'get', '/home/week');
      return res.body;
    };
    return { userId, get };
  }

  const day = (userId: string, date: string, sentencesDone: number, cardsReviewed: number) =>
    prisma.dailyActivity.create({ data: { userId, date: dayToDate(date), sentencesDone, cardsReviewed } });

  /** A finished attempt per accuracy, ended at `at`. */
  async function checks(userId: string, at: string, accuracies: number[], youtubeId: string) {
    const { videoId, segmentIds } = await seedFixtureLesson(prisma, userId, youtubeId);
    const session = await prisma.practiceSession.create({ data: { id: uuidv7(), userId, videoId } });
    await prisma.segmentAttempt.createMany({
      data: accuracies.map((firstSubmitAccuracy, i) => ({
        id: uuidv7(),
        sessionId: session.id,
        segmentId: segmentIds[i]!,
        status: 'completed' as const,
        firstSubmitAccuracy,
        score: 80,
        endedAt: new Date(at),
      })),
    });
  }

  it('is empty for a learner without practice', async () => {
    const { get } = await learner();
    const empty = { sentencesDone: 0, accuracy: null, cardsReviewed: 0 };
    expect(await get()).toEqual({ thisWeek: empty, lastWeek: empty });
  });

  it('on a Tuesday compares with Monday and Tuesday of last week only', async () => {
    const { userId, get } = await learner();
    await day(userId, '2026-12-14', 3, 10);
    await day(userId, '2026-12-15', 2, 0);
    await day(userId, '2026-12-07', 4, 1);
    await day(userId, '2026-12-08', 1, 2);
    await day(userId, '2026-12-09', 100, 100); // Wednesday of last week: not compared
    await day(userId, '2026-12-06', 100, 100); // the week before last week
    // average accuracy as on the Statistics page, not the share of fully correct sentences
    await checks(userId, '2026-12-14T02:00:00Z', [1, 0.8], 'fixtureLes1');
    await checks(userId, '2026-12-08T16:59:00Z', [0.5], 'fixtureLes2'); // Tuesday 23:59 local
    await checks(userId, '2026-12-08T17:01:00Z', [0.1], 'fixtureLes3'); // Wednesday 00:01 local

    expect(await get()).toEqual({
      thisWeek: { sentencesDone: 5, accuracy: 0.9, cardsReviewed: 10 },
      lastWeek: { sentencesDone: 5, accuracy: 0.5, cardsReviewed: 3 },
    });
  });

  it('counts only the signed-in learner, and needs one', async () => {
    const { get } = await learner();
    const other = await createUser('other@example.com');
    await day(other.id, '2026-12-14', 9, 9);
    await checks(other.id, '2026-12-14T02:00:00Z', [1], 'fixtureLes1');
    expect((await get()).thisWeek).toEqual({ sentencesDone: 0, accuracy: null, cardsReviewed: 0 });
    expect((await request(app.getHttpServer()).get('/api/home/week')).status).toBe(401);
  });
});
