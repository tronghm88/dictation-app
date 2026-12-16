import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { Clock } from '../../src/common/time/clock';
import { addDays, dayToDate } from '../../src/common/time/local-day';
import { expectMatchesContract } from '../contract/openapi-validator';
import { createTestApp, disconnectTestPrisma, loginAs, testPrisma, truncateAll } from './setup';

/** Spec 001 T131: `GET /streak`. */
describe('GET /streak (FR-074)', () => {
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

  const get = (token: string) => request(app.getHttpServer()).get('/api/streak').set('Authorization', `Bearer ${token}`);
  const addDay = (userId: string, date: string, qualified: boolean) =>
    prisma.dailyActivity.create({
      data: { userId, date: dayToDate(date), activeSeconds: qualified ? 1860 : 600, sentencesDone: 5, qualified },
    });

  it('returns zeros for a new learner', async () => {
    const { accessToken } = await loginAs(app);
    const res = await get(accessToken);
    expect(res.status).toBe(200);
    expectMatchesContract(res, 'GET', '/streak');
    expect(res.body).toEqual({
      today: '2026-12-15',
      current: 0,
      longest: 0,
      todayQualified: false,
      minActiveMinutes: 30,
      minLessons: 1,
      heatmap: [],
    });
  });

  it('keeps the streak of yesterday until today counts; the longest one uses all days, the heatmap one year', async () => {
    const { userId, accessToken } = await loginAs(app);
    for (const d of ['2024-03-01', '2024-03-02', '2024-03-03']) await addDay(userId, d, true);
    const firstShown = addDays('2026-12-15', -364);
    await addDay(userId, addDays(firstShown, -1), true);
    await addDay(userId, firstShown, false);
    for (const d of ['2026-12-13', '2026-12-14']) await addDay(userId, d, true);

    const before = await get(accessToken);
    expectMatchesContract(before, 'GET', '/streak');
    expect(before.body).toMatchObject({ current: 2, longest: 3, todayQualified: false });
    expect(before.body.heatmap.map((d: { date: string }) => d.date)).toEqual([firstShown, '2026-12-13', '2026-12-14']);
    expect(before.body.heatmap[1]).toEqual({
      date: '2026-12-13',
      activeMinutes: 31,
      lessonsCompleted: 0,
      sentencesDone: 5,
      cardsReviewed: 0,
      qualified: true,
    });

    await addDay(userId, '2026-12-15', true);
    expect((await get(accessToken)).body).toMatchObject({ current: 3, longest: 3, todayQualified: true });
  });

  it('uses the local day of the learner', async () => {
    const { userId, accessToken } = await loginAs(app);
    await addDay(userId, '2026-12-15', true);
    now = new Date('2026-12-15T17:30:00Z'); // 00:30 the next day
    expect((await get(accessToken)).body).toMatchObject({ today: '2026-12-16', current: 1, todayQualified: false });
    await prisma.user.update({ where: { id: userId }, data: { timezone: 'America/New_York' } });
    expect((await get(accessToken)).body).toMatchObject({ today: '2026-12-15', current: 1, todayQualified: true });
  });

  it('shows only the days of the signed-in learner, and needs one', async () => {
    const a = await loginAs(app, 'a@example.com');
    const b = await loginAs(app, 'b@example.com');
    await addDay(a.userId, '2026-12-15', true);
    expect((await get(b.accessToken)).body).toMatchObject({ current: 0, longest: 0, heatmap: [] });
    expect((await request(app.getHttpServer()).get('/api/streak')).status).toBe(401);
  });
});
