import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { seedFixtureLesson } from '../../prisma/seed-fixture-lesson';
import { loadConfig } from '../../src/common/config/config';
import type { Clock } from '../../src/common/time/clock';
import { practiceAggregates } from '../../src/stats/aggregates';
import { createTestApp, createUser, disconnectTestPrisma, loginAs, testPrisma, truncateAll } from './setup';

/** Spec 001 T104 (finish part), T106, T127 (counters): what finishing a sentence records. */
describe('finish records word errors, daily activity and the first completion', () => {
  let app: INestApplication;
  let now = new Date();
  const clock: Clock = { now: () => now };
  const prisma = testPrisma();
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createTestApp({}, { clock });
  });
  afterAll(async () => {
    await app.close();
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    await truncateAll();
    now = new Date();
  });

  async function setup(email?: string) {
    const { userId, accessToken } = await loginAs(app, email);
    const { videoId, segmentIds } = await seedFixtureLesson(prisma, userId);
    const post = (url: string, body: object) => http().post(`/api${url}`).set('Authorization', `Bearer ${accessToken}`).send(body);
    const sessionId = (await post('/sessions', { videoId })).body.id as string;
    const done = async (segmentId: string, body: object = { outcome: 'completed' }) => {
      const attempt = await post('/attempts', { sessionId, segmentId });
      const res = await post(`/attempts/${attempt.body.id}/finish`, body);
      expect(res.status).toBe(200);
      return { attemptId: attempt.body.id as string, body: res.body, again: () => post(`/attempts/${attempt.body.id}/finish`, body) };
    };
    return { userId, videoId, segmentIds, done, post };
  }

  it('stores the classified errors of the first check once, also when the client repeats the call', async () => {
    const { segmentIds, done } = await setup();
    // "We are going to the store after class."
    const r = await done(segmentIds[4]!, { outcome: 'completed', firstSubmitText: 'we are go store after clas' });
    expect((await r.again()).status).toBe(200);
    const rows = await prisma.wordError.findMany({ where: { attemptId: r.attemptId }, orderBy: { wordIndex: 'asc' } });
    expect(rows.map((e) => [e.wordIndex, e.expected, e.typed, e.errorType])).toEqual([
      [2, 'going', 'go', 'inflection'],
      [3, 'to', '', 'missing_function_word'],
      [4, 'the', '', 'missing_function_word'],
      [7, 'class', 'clas', 'spelling'],
    ]);
  });

  it('stores no errors without a first check', async () => {
    const { segmentIds, done } = await setup();
    await done(segmentIds[0]!, { outcome: 'skipped' });
    expect(await prisma.wordError.count()).toBe(0);
  });

  it('counts sentences per local day and the lesson once, on the day of its last sentence (23:50 counts for that day)', async () => {
    const { userId, videoId, segmentIds, done } = await setup();
    now = new Date('2026-12-15T16:50:00Z'); // 23:50 in Asia/Ho_Chi_Minh
    let last: Awaited<ReturnType<typeof done>> | undefined;
    for (const id of segmentIds) last = await done(id);
    expect(last!.body.lessonCompleted).toBe(true);
    await last!.again();
    now = new Date('2026-12-15T17:10:00Z'); // 00:10 the next day
    await done(segmentIds[0]!);

    expect(await prisma.lessonCompletion.findMany()).toEqual([
      { userId, videoId, completedAt: new Date('2026-12-15T16:50:00Z'), localDate: new Date('2026-12-15') },
    ]);
    const days = await prisma.dailyActivity.findMany({ orderBy: { date: 'asc' } });
    expect(days.map((d) => [d.date.toISOString().slice(0, 10), d.lessonsCompleted, d.sentencesDone, d.qualified])).toEqual([
      ['2026-12-15', 1, segmentIds.length, true],
      ['2026-12-16', 0, 1, false],
    ]);
  });

  it('parallel finishes of the last sentences record the completion, and the report has all of them', async () => {
    const { segmentIds, post } = await setup();
    const { body: session } = await post('/sessions', { videoId: (await prisma.video.findFirstOrThrow()).id });
    const ids: string[] = [];
    for (const segmentId of segmentIds) ids.push((await post('/attempts', { sessionId: session.id, segmentId })).body.id);
    const results = await Promise.all(ids.map((id) => post(`/attempts/${id}/finish`, { outcome: 'completed' })));
    expect(results.map((r) => r.status)).toEqual(ids.map(() => 200));
    expect(await prisma.lessonCompletion.count()).toBe(1);
    const report = await prisma.report.findFirstOrThrow({ where: { scope: 'lesson' } });
    expect(report.input).toMatchObject({ current: { sentences: segmentIds.length } });
  });

  it('counts reviewed flashcards', async () => {
    const { userId, segmentIds, post } = await setup();
    const entry = await post('/notebook', { segmentId: segmentIds[0]!, text: 'I am' });
    expect(entry.status).toBe(201);
    expect((await post('/reviews', { cardId: entry.body.card.id, remembered: true })).status).toBeLessThan(300);
    expect(await prisma.dailyActivity.findMany({ where: { userId } })).toMatchObject([{ cardsReviewed: 1, qualified: false }]);
  });

  describe('practiceAggregates', () => {
    const { defaults } = loadConfig({ DATABASE_URL: 'x', JWT_ACCESS_SECRET: 'x'.repeat(32) });

    it('adds up only finished attempts of the learner in the window', async () => {
      const { id: userId } = await createUser('a@example.com');
      const { id: otherId } = await createUser('b@example.com');
      const add = async (uid: string, rows: Array<{ score: number; acc: number | null; at: string; rate: number; errors?: Array<[string, string, 'spelling' | 'extra']>; open?: boolean }>) => {
        const { videoId, segmentIds } = await seedFixtureLesson(prisma, uid);
        const sessionId = uuidv7();
        await prisma.practiceSession.create({ data: { id: sessionId, userId: uid, videoId } });
        for (const [i, r] of rows.entries()) {
          await prisma.segment.update({ where: { id: segmentIds[i]! }, data: { speechRate: r.rate } });
          await prisma.segmentAttempt.create({
            data: {
              id: uuidv7(),
              sessionId,
              segmentId: segmentIds[i]!,
              status: r.open ? 'in_progress' : 'completed',
              score: r.score,
              firstSubmitAccuracy: r.acc,
              endedAt: r.open ? null : new Date(r.at),
              wordErrors: { create: (r.errors ?? []).map(([expected, typed, errorType], k) => ({ id: uuidv7(), wordIndex: k, expected, typed, errorType })) },
            },
          });
        }
        return { videoId, segmentIds };
      };
      const mine = await add(userId, [
        { score: 90, acc: 0.8, at: '2026-12-10T01:00:00Z', rate: 2, errors: [['there', 'their', 'spelling']] },
        { score: 40, acc: 0.4, at: '2026-12-11T01:00:00Z', rate: 4, errors: [['there', 'their', 'spelling'], ['', 'fat', 'extra']] },
        { score: 70, acc: null, at: '2026-12-11T02:00:00Z', rate: 3 },
        { score: 80, acc: 0.6, at: '2026-12-11T03:00:00Z', rate: 2 }, // old practice: no word errors
        { score: 10, acc: 0, at: '2026-12-12T00:00:00Z', rate: 4 }, // end of the window is not included
        { score: 0, acc: 0, at: '', rate: 4, open: true },
      ]);
      await add(otherId, [{ score: 0, acc: 0, at: '2026-12-10T01:00:00Z', rate: 2, errors: [['there', 'their', 'spelling']] }]);

      const window = { from: new Date('2026-12-10T00:00:00Z'), to: new Date('2026-12-12T00:00:00Z') };
      const a = await practiceAggregates(prisma, userId, window, defaults);
      expect(a).toEqual({
        sentences: 4,
        completed: 4,
        skipped: 0,
        revealed: 0,
        avgScore: 70,
        avgFirstSubmitAccuracy: 0.6,
        errorTotal: 3,
        unclassified: 1,
        errorTypes: [
          { errorType: 'spelling', count: 2, share: 0.6667 },
          { errorType: 'extra', count: 1, share: 0.3333 },
        ],
        speech: { normal: { sentences: 2, accuracy: 0.7 }, fast: { sentences: 1, accuracy: 0.4 } },
        errorPairs: [{ expected: 'there', typed: 'their', errorType: 'spelling', count: 2 }],
        hardestSegmentIds: [1, 2, 3, 0].map((i) => mine.segmentIds[i]),
      });

      const empty = await practiceAggregates(prisma, userId, { ...window, videoId: uuidv7() }, defaults);
      expect(empty).toMatchObject({ sentences: 0, avgScore: null, avgFirstSubmitAccuracy: null, errorTypes: [], errorPairs: [] });
    });
  });
});
