import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { Clock } from '../../src/common/time/clock';
import { expectMatchesContract } from '../contract/openapi-validator';
import { createTestApp, disconnectTestPrisma, loginAs, testPrisma, truncateAll } from './setup';

/** Spec 010 T054 (FR-031, SC-007): daily totals of home page visits, for all learners together. */
describe('POST /home/events', () => {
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
    now = new Date('2026-12-15T16:30:00Z'); // 23:30 in Asia/Ho_Chi_Minh
  });

  const client = async (email?: string) => {
    const { accessToken } = await loginAs(app, email);
    return (body: object) =>
      request(app.getHttpServer()).post('/api/home/events').set('Authorization', `Bearer ${accessToken}`).send(body);
  };
  const totals = () => prisma.homeDailyTotal.findMany({ orderBy: { date: 'asc' } });

  it('adds up the visits and exercises of all learners for the day', async () => {
    const a = await client('a@example.com');
    const b = await client('b@example.com');
    const res = await a({ event: 'visit' });
    expect(res.status).toBe(204);
    expectMatchesContract(res, 'post', '/home/events');
    await b({ event: 'visit' });
    await b({ event: 'exercise' });
    now = new Date('2026-12-15T17:30:00Z'); // the next day
    await a({ event: 'visit' });
    expect(await totals()).toEqual([
      { date: new Date('2026-12-15'), visits: 2, ledToExercise: 1 },
      { date: new Date('2026-12-16'), visits: 1, ledToExercise: 0 },
    ]);
  });

  it('stores nothing about the account', async () => {
    const columns = await prisma.$queryRaw<Array<{ column_name: string }>>`
      SELECT column_name FROM information_schema.columns WHERE table_name = 'home_daily_totals' ORDER BY ordinal_position`;
    expect(columns.map((c) => c.column_name)).toEqual(['date', 'visits', 'led_to_exercise']);
  });

  it('refuses unknown events and a caller who is not signed in', async () => {
    const send = await client();
    for (const body of [{}, { event: 'click' }, { event: 'visit', userId: 'x' }]) {
      expect((await send(body)).status).toBe(400);
    }
    expect((await request(app.getHttpServer()).post('/api/home/events').send({ event: 'visit' })).status).toBe(401);
    expect(await totals()).toEqual([]);
  });

  it('takes at most 120 events in an hour from one account', async () => {
    const send = await client('many@example.com');
    for (let i = 0; i < 120; i++) expect((await send({ event: 'visit' })).status).toBe(204);
    const res = await send({ event: 'visit' });
    expect(res.status).toBe(429);
    expectMatchesContract(res, 'post', '/home/events');
    expect((await totals())[0]!.visits).toBe(120);
  });
});
