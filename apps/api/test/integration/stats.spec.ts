import type { INestApplication } from '@nestjs/common';
import type { WordErrorType } from '@prisma/client';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { seedFixtureLesson } from '../../prisma/seed-fixture-lesson';
import { loadConfig } from '../../src/common/config/config';
import type { Clock } from '../../src/common/time/clock';
import { practiceAggregates } from '../../src/stats/aggregates';
import { expectMatchesContract } from '../contract/openapi-validator';
import { createTestApp, disconnectTestPrisma, libraryAccountIdForTest, loginAs, testPrisma, truncateAll } from './setup';

/** Spec 001 T104, T107 (US5, FR-061 to FR-063, FR-073): `GET /stats`. */
describe('GET /stats', () => {
  let app: INestApplication;
  // Wednesday 2026-12-16, 10:00 in Asia/Ho_Chi_Minh
  const NOW = new Date('2026-12-16T03:00:00Z');
  const clock: Clock = { now: () => NOW };
  const prisma = testPrisma();

  beforeAll(async () => {
    app = await createTestApp({ LIBRARY_ENABLED: 'true' }, { clock });
  });
  afterAll(async () => {
    await app.close();
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    await truncateAll();
  });

  interface Row {
    /** Index of the fixture sentence. */
    idx: number;
    at: string;
    score?: number | null;
    acc?: number | null;
    status?: 'completed' | 'skipped' | 'revealed' | 'in_progress';
    errors?: WordErrorType[];
  }

  async function learner(email?: string) {
    const { userId, accessToken } = await loginAs(app, email);
    const stats = async (query: Record<string, string | string[]> = {}) =>
      request(app.getHttpServer()).get('/api/stats').query(query).set('Authorization', `Bearer ${accessToken}`);
    return { userId, stats };
  }

  async function lesson(ownerId: string, speechRates: Record<number, number> = {}) {
    const { videoId, segmentIds } = await seedFixtureLesson(prisma, ownerId);
    for (const [idx, speechRate] of Object.entries(speechRates)) {
      await prisma.segment.update({ where: { id: segmentIds[Number(idx)]! }, data: { speechRate } });
    }
    return { videoId, segmentIds };
  }

  async function practise(userId: string, { videoId, segmentIds }: { videoId: string; segmentIds: string[] }, rows: Row[]) {
    const sessionId = uuidv7();
    await prisma.practiceSession.create({ data: { id: sessionId, userId, videoId } });
    for (const { idx, at, score = 100, acc = 1, status = 'completed', errors = [] } of rows) {
      await prisma.segmentAttempt.create({
        data: {
          id: uuidv7(),
          sessionId,
          segmentId: segmentIds[idx]!,
          status,
          score,
          firstSubmitAccuracy: acc,
          endedAt: status === 'in_progress' ? null : new Date(at),
          wordErrors: {
            create: errors.map((errorType, wordIndex) => ({ id: uuidv7(), wordIndex, expected: 'there', typed: 'their', errorType })),
          },
        },
      });
    }
  }

  it('needs a signed-in learner', async () => {
    expect((await request(app.getHttpServer()).get('/api/stats')).status).toBe(401);
  });

  it('returns empty lists and nulls without practice, for the default window ending today', async () => {
    const { stats } = await learner();
    const res = await stats();
    expect(res.status).toBe(200);
    expectMatchesContract(res, 'get', '/stats');
    expect(res.body).toMatchObject({
      from: '2026-09-24', // 84 days, both ends included
      to: '2026-12-16',
      sentences: 0,
      avgScore: null,
      avgFirstSubmitAccuracy: null,
      errorTypeShares: [],
      hardestSentences: [],
    });
    expect(res.body.weeklyTrend).toHaveLength(13);
    expect(res.body.weeklyTrend[0]).toEqual({ weekStart: '2026-09-21', sentences: 0, avgFirstSubmitAccuracy: null });
  });

  it('returns shares, hardest sentences with speech rate and the weekly trend', async () => {
    const { userId, stats } = await learner();
    const l = await lesson(userId, { 0: 1.5, 1: 4.25, 2: 2 });
    await prisma.segment.update({ where: { id: l.segmentIds[1]! }, data: { editedText: 'Professor Whitman taught history.' } });
    await practise(userId, l, [
      { idx: 0, at: '2026-11-25T03:00:00Z', score: 90, acc: 0.9, errors: ['spelling'] },
      { idx: 1, at: '2026-12-09T03:00:00Z', score: 30, acc: 0.5, errors: ['spelling', 'extra'] },
      { idx: 1, at: '2026-12-10T03:00:00Z', score: 50, acc: 0.8, errors: ['spelling'] },
      { idx: 2, at: '2026-12-15T03:00:00Z', score: 100, acc: 1 },
      { idx: 3, at: '2026-12-15T03:01:00Z', score: null, acc: null, status: 'skipped' },
      { idx: 4, at: '', score: 0, acc: 0, status: 'in_progress', errors: ['missing'] },
    ]);

    const res = await stats({ from: '2026-11-23', to: '2026-12-16' });
    expect(res.status).toBe(200);
    expectMatchesContract(res, 'get', '/stats');
    expect(res.body).toEqual({
      from: '2026-11-23',
      to: '2026-12-16',
      sentences: 5,
      sentencesWithoutErrorDetails: 0,
      avgScore: 67.5,
      avgFirstSubmitAccuracy: 0.8,
      errorTypeShares: [
        { errorType: 'spelling', count: 3, share: 0.75 },
        { errorType: 'extra', count: 1, share: 0.25 },
      ],
      hardestSentences: [
        {
          segmentId: l.segmentIds[1],
          videoId: l.videoId,
          videoTitle: expect.any(String) as string,
          idx: 1,
          text: 'Professor Whitman taught history.',
          avgScore: 40,
          attempts: 2,
          speechRate: 4.25,
        },
        expect.objectContaining({ segmentId: l.segmentIds[0], avgScore: 90, attempts: 1, speechRate: 1.5 }),
      ],
      weeklyTrend: [
        { weekStart: '2026-11-23', sentences: 1, avgFirstSubmitAccuracy: 0.9 },
        { weekStart: '2026-11-30', sentences: 0, avgFirstSubmitAccuracy: null },
        { weekStart: '2026-12-07', sentences: 2, avgFirstSubmitAccuracy: 0.65 },
        { weekStart: '2026-12-14', sentences: 2, avgFirstSubmitAccuracy: 1 },
      ],
    });

    // the same numbers as a report of the same period (F-35)
    const { defaults } = loadConfig({ DATABASE_URL: 'x', JWT_ACCESS_SECRET: 'x'.repeat(32) });
    const window = { from: new Date('2026-11-22T17:00:00Z'), to: new Date('2026-12-16T17:00:00Z') };
    const a = await practiceAggregates(prisma, userId, window, defaults);
    expect(res.body.errorTypeShares).toEqual(a.errorTypes);
    expect(res.body.hardestSentences.map((h: { segmentId: string }) => h.segmentId)).toEqual(a.hardestSegmentIds);
  });

  it('lists at most 10 hardest sentences, lowest score first', async () => {
    const { userId, stats } = await learner();
    const one = await lesson(userId);
    const { videoId } = await prisma.video
      .create({ data: { id: uuidv7(), userId, youtubeId: 'secondLess1', title: 'Second', status: 'ready' } })
      .then((v) => ({ videoId: v.id }));
    const extra = await prisma.segment.create({
      data: { id: uuidv7(), videoId, idx: 0, start: 0, end: 1, text: 'Hardest.', wordFrom: 0, wordTo: 0, speechRate: 1 },
    });
    await practise(userId, one, one.segmentIds.map((_, idx) => ({ idx, at: '2026-12-15T03:00:00Z', score: 20 + idx })));
    await practise(userId, { videoId, segmentIds: [extra.id] }, [{ idx: 0, at: '2026-12-15T03:00:00Z', score: 5 }]);
    const { body } = await stats();
    expect(body.hardestSentences).toHaveLength(10);
    expect(body.hardestSentences[0]).toMatchObject({ segmentId: extra.id, videoId, videoTitle: 'Second', avgScore: 5 });
  });

  it('never counts the practice of another learner, also on the same library lesson', async () => {
    const me = await learner('me@example.com');
    const other = await learner('other@example.com');
    const shared = await lesson(await libraryAccountIdForTest());
    await prisma.user.updateMany({ where: { kind: 'learner' }, data: { libraryAccess: true } });
    await practise(me.userId, shared, [{ idx: 0, at: '2026-12-15T03:00:00Z', score: 80, errors: ['extra'] }]);
    await practise(other.userId, shared, [
      { idx: 0, at: '2026-12-15T03:00:00Z', score: 10, errors: ['spelling'] },
      { idx: 1, at: '2026-12-15T03:00:00Z', score: 10, errors: ['spelling'] },
    ]);
    const { body } = await me.stats();
    expect(body).toMatchObject({ sentences: 1, avgScore: 80, errorTypeShares: [{ errorType: 'extra', count: 1, share: 1 }] });
    expect(body.hardestSentences).toEqual([expect.objectContaining({ segmentId: shared.segmentIds[0], avgScore: 80, attempts: 1 })]);
    expect((await other.stats()).body).toMatchObject({ sentences: 2, avgScore: 10 });
  });

  it('uses the local days and weeks of the learner', async () => {
    const { userId, stats } = await learner();
    const l = await lesson(userId);
    await practise(userId, l, [
      { idx: 0, at: '2026-12-13T16:59:59Z' }, // Sunday 23:59:59 in Viet Nam
      { idx: 1, at: '2026-12-13T17:00:00Z' }, // Monday 00:00
      { idx: 2, at: '2026-12-14T16:59:59Z' }, // Monday 23:59:59
      { idx: 3, at: '2026-12-14T17:00:00Z' }, // Tuesday 00:00
    ]);
    expect((await stats({ from: '2026-12-14', to: '2026-12-14' })).body.sentences).toBe(2);
    const week = async () =>
      (await stats({ from: '2026-12-12', to: '2026-12-15' })).body.weeklyTrend.map((w: { weekStart: string; sentences: number }) => [
        w.weekStart,
        w.sentences,
      ]);
    expect(await week()).toEqual([
      ['2026-12-07', 1],
      ['2026-12-14', 3],
    ]);

    await prisma.user.update({ where: { id: userId }, data: { timezone: 'America/New_York' } });
    expect(await week()).toEqual([
      ['2026-12-07', 2], // 11:59 and 12:00 on Sunday in New York
      ['2026-12-14', 2],
    ]);
    // an unknown stored name falls back to the server's zone
    await prisma.user.update({ where: { id: userId }, data: { timezone: 'Not/AZone' } });
    expect(await week()).toEqual([
      ['2026-12-07', 1],
      ['2026-12-14', 3],
    ]);
  });

  it('keeps the numbers of a lesson the learner can no longer read, but not its sentences', async () => {
    const { userId, stats } = await learner();
    const library = await lesson(await libraryAccountIdForTest());
    const own = await lesson(userId);
    await prisma.user.update({ where: { id: userId }, data: { libraryAccess: true } });
    const at = '2026-12-15T03:00:00Z';
    await practise(userId, library, [{ idx: 0, at, score: 10, errors: ['extra'] }]);
    await practise(userId, own, [{ idx: 0, at, score: 50 }]);
    const ids = async () => (await stats()).body.hardestSentences.map((h: { segmentId: string }) => h.segmentId) as string[];
    expect(await ids()).toEqual([library.segmentIds[0], own.segmentIds[0]]);

    await prisma.user.update({ where: { id: userId }, data: { libraryAccess: false } });
    expect(await ids()).toEqual([own.segmentIds[0]]);
    await prisma.user.update({ where: { id: userId }, data: { libraryAccess: true } });
    await prisma.video.update({ where: { id: library.videoId }, data: { removedAt: NOW } });
    expect(await ids()).toEqual([own.segmentIds[0]]);
    expect((await stats()).body).toMatchObject({ sentences: 2, errorTypeShares: [{ errorType: 'extra', count: 1, share: 1 }] });
  });

  it('fills in one missing end of the window', async () => {
    const { stats } = await learner();
    expect((await stats({ to: '2026-03-31' })).body).toMatchObject({ from: '2026-01-07', to: '2026-03-31' });
    expect((await stats({ from: '2026-12-01' })).body).toMatchObject({ from: '2026-12-01', to: '2026-12-16' });
  });

  it.each<[string, Record<string, string | string[]>]>([
    ['not a date', { from: 'yesterday' }],
    ['a day that does not exist', { from: '2026-02-30' }],
    ['a date with a time', { to: '2026-12-01T00:00:00Z' }],
    ['an empty value', { from: '' }],
    ['a repeated parameter', { from: ['2026-12-01', '2026-12-02'] }],
    ['a year out of range', { to: '0000-01-05' }],
    ['from after to', { from: '2026-12-02', to: '2026-12-01' }],
    ['from after today', { from: '2026-12-17' }],
    ['a window of more than 366 days', { from: '2025-12-15', to: '2026-12-16' }],
  ])('refuses %s with 400', async (_name, query) => {
    const { stats } = await learner();
    const res = await stats(query);
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: 'validation_error', status: 400 });
  });

  it('accepts a window of 366 days', async () => {
    const { stats } = await learner();
    expect((await stats({ from: '2025-12-16', to: '2026-12-16' })).status).toBe(200);
  });
});
