import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { Clock } from '../../src/common/time/clock';
import { expectMatchesContract } from '../contract/openapi-validator';
import { createTestApp, disconnectTestPrisma, loginAs, testPrisma, truncateAll } from './setup';

/** Spec 001 T127: `POST /activity`. The other counters are tested in practice-activity.spec.ts. */
describe('POST /activity (FR-070, FR-071, FR-073)', () => {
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
    now = new Date('2026-12-15T03:00:00Z'); // 10:00 in Asia/Ho_Chi_Minh
  });

  const client = async (email?: string) => {
    const { userId, accessToken } = await loginAs(app, email);
    const post = (body: unknown) =>
      request(app.getHttpServer()).post('/api/activity').set('Authorization', `Bearer ${accessToken}`).send(body as object);
    /** Time passes, then the client reports it, as a real client does. */
    const study = async (seconds: number, kind = 'dictation') => {
      now = new Date(now.getTime() + seconds * 1000);
      expect((await post({ activeSeconds: seconds, kind })).status).toBe(204);
    };
    const days = async () =>
      (await prisma.dailyActivity.findMany({ where: { userId }, orderBy: { date: 'asc' } })).map((d) => [
        d.date.toISOString().slice(0, 10),
        d.activeSeconds,
        d.qualified,
      ]);
    return { userId, post, study, days };
  };

  it('adds dictation and flashcard seconds to one day and answers 204', async () => {
    const { post, study, days } = await client();
    const res = await post({ activeSeconds: 60, kind: 'dictation' });
    expect(res.status).toBe(204);
    expectMatchesContract(res, 'POST', '/activity');
    await study(45, 'flashcards');
    expect(await days()).toEqual([['2026-12-15', 105, false]]);
  });

  it('counts shadowing seconds like the other kinds (spec 008 FR-013)', async () => {
    const { post, days } = await client();
    const res = await post({ activeSeconds: 90, kind: 'shadowing' });
    expect(res.status).toBe(204);
    expectMatchesContract(res, 'POST', '/activity');
    expect(await days()).toEqual([['2026-12-15', 90, false]]);
  });

  it('uses the local day of the learner at receipt', async () => {
    const { userId, study, days } = await client();
    now = new Date('2026-12-15T16:58:00Z'); // 23:58 in Asia/Ho_Chi_Minh
    await study(60);
    await study(60); // received at 00:00
    expect(await days()).toEqual([['2026-12-15', 60, false], ['2026-12-16', 60, false]]);

    await prisma.user.update({ where: { id: userId }, data: { timezone: 'America/New_York' } });
    await study(30); // 12:00 of the day before in New York
    expect((await days())[0]).toEqual(['2026-12-15', 90, false]);
  });

  it('9:59 is not a study day, 10:00 is (spec 010 FR-016)', async () => {
    const { study, days } = await client();
    for (let i = 0; i < 4; i++) await study(120);
    await study(119);
    expect(await days()).toEqual([['2026-12-15', 599, false]]);
    await study(1);
    expect(await days()).toEqual([['2026-12-15', 600, true]]);
  });

  it('records no more than the time that really passed (two tabs, repeated calls)', async () => {
    const { post, days } = await client();
    const all = await Promise.all(Array.from({ length: 20 }, () => post({ activeSeconds: 120, kind: 'dictation' })));
    expect(all.every((r) => r.status === 204)).toBe(true);
    expect(await days()).toEqual([['2026-12-15', 120, false]]);
    now = new Date(now.getTime() + 60_000);
    await post({ activeSeconds: 60, kind: 'dictation' });
    await post({ activeSeconds: 60, kind: 'flashcards' });
    expect(await days()).toEqual([['2026-12-15', 180, false]]);
  });

  it.each([
    ['zero seconds', { activeSeconds: 0, kind: 'dictation' }],
    ['more than 120 seconds', { activeSeconds: 121, kind: 'dictation' }],
    ['a fraction', { activeSeconds: 1.5, kind: 'dictation' }],
    ['a string', { activeSeconds: '60', kind: 'dictation' }],
    ['an unknown kind', { activeSeconds: 60, kind: 'video' }],
    ['no kind', { activeSeconds: 60 }],
    ['a date of the client', { activeSeconds: 60, kind: 'dictation', date: '2026-01-01' }],
    ['an empty body', {}],
  ])('answers 400 to %s', async (_name, body) => {
    const { post, days } = await client();
    expect((await post(body)).status).toBe(400);
    expect(await days()).toEqual([]);
  });

  it('needs a signed-in learner', async () => {
    const res = await request(app.getHttpServer()).post('/api/activity').send({ activeSeconds: 60, kind: 'dictation' });
    expect(res.status).toBe(401);
  });

  it('counts only for the learner who sent it', async () => {
    const a = await client('a@example.com');
    const b = await client('b@example.com');
    await a.study(60);
    expect(await b.days()).toEqual([]);
    await b.post({ activeSeconds: 30, kind: 'dictation' });
    expect(await a.days()).toEqual([['2026-12-15', 60, false]]);
    expect(await b.days()).toEqual([['2026-12-15', 30, false]]);
  });
});
