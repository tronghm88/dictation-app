import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { Clock } from '../../src/common/time/clock';
import { addDays, dayToDate } from '../../src/common/time/local-day';
import { expectMatchesContract } from '../contract/openapi-validator';
import { createTestApp, disconnectTestPrisma, loginAs, testPrisma, truncateAll } from './setup';

/** Spec 001 T131, spec 010 T024: `GET /streak`. */
describe('GET /streak (spec 010 FR-016 to FR-021)', () => {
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

  const get = async (token: string) => {
    const res = await request(app.getHttpServer()).get('/api/streak').set('Authorization', `Bearer ${token}`);
    if (res.status === 200) expectMatchesContract(res, 'GET', '/streak');
    return res;
  };
  const addDay = (userId: string, date: string, over: { activeSeconds?: number; qualified?: boolean; lessonsCompleted?: number } = {}) =>
    prisma.dailyActivity.create({
      data: { userId, date: dayToDate(date), activeSeconds: 660, sentencesDone: 5, qualified: true, ...over },
    });
  const study = async (token: string, seconds: number) => {
    // time passes, then the client reports it (at most 120 s a call)
    for (let left = seconds; left > 0; left -= 120) {
      const part = Math.min(left, 120);
      now = new Date(now.getTime() + part * 1000);
      const res = await request(app.getHttpServer())
        .post('/api/activity')
        .set('Authorization', `Bearer ${token}`)
        .send({ activeSeconds: part, kind: 'dictation' });
      expect(res.status).toBe(204);
    }
  };

  // 2026-12-15 is a Tuesday
  const week = (studied: string[] = []) =>
    ['14', '15', '16', '17', '18', '19', '20'].map((d) => ({ date: `2026-12-${d}`, qualified: studied.includes(d) }));

  it('returns zeros for a new learner', async () => {
    const { accessToken } = await loginAs(app);
    const res = await get(accessToken);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      today: '2026-12-15',
      dayCount: 0,
      fire: 0,
      todayQualified: false,
      missedDays: 0,
      todayActiveMinutes: 0,
      minActiveMinutes: 10,
      minLessons: 1,
      welcomeAfterMissedDays: 3,
      goalMinutes: 30,
      goalChoices: [15, 30, 45],
      week: week(),
      heatmap: [],
    });
  });

  it('counts every study day, the heatmap one year, and marks this week', async () => {
    const { userId, accessToken } = await loginAs(app);
    for (const d of ['2024-03-01', '2024-03-02', '2024-03-03']) await addDay(userId, d);
    const firstShown = addDays('2026-12-15', -364);
    await addDay(userId, addDays(firstShown, -1));
    await addDay(userId, firstShown, { activeSeconds: 599, qualified: false });
    for (const d of ['2026-12-13', '2026-12-14']) await addDay(userId, d);

    const res = await get(accessToken);
    expect(res.body).toMatchObject({ dayCount: 6, todayQualified: false, missedDays: 0, fire: 19, week: week(['14']) });
    expect(res.body.heatmap.map((d: { date: string }) => d.date)).toEqual([firstShown, '2026-12-13', '2026-12-14']);
    expect(res.body.heatmap[1]).toEqual({
      date: '2026-12-13',
      activeMinutes: 11,
      lessonsCompleted: 0,
      sentencesDone: 5,
      cardsReviewed: 0,
      qualified: true,
    });
  });

  it('counts an earlier day of 12 minutes that did not count under the old rule (FR-020)', async () => {
    const { userId, accessToken } = await loginAs(app);
    await addDay(userId, '2026-12-14', { activeSeconds: 720, qualified: false });
    const res = await get(accessToken);
    expect(res.body).toMatchObject({ dayCount: 1, fire: 10, week: week(['14']) });
    expect(res.body.heatmap[0]).toMatchObject({ qualified: true });
  });

  it('counts today after 10 active minutes, not after 9, and only once', async () => {
    const { accessToken } = await loginAs(app);
    now = new Date('2026-12-15T03:00:00Z');
    await study(accessToken, 540);
    expect((await get(accessToken)).body).toMatchObject({ dayCount: 0, todayQualified: false, todayActiveMinutes: 9 });
    await study(accessToken, 60);
    expect((await get(accessToken)).body).toMatchObject({ dayCount: 1, todayQualified: true, fire: 10 });
    await study(accessToken, 120);
    expect((await get(accessToken)).body).toMatchObject({ dayCount: 1, todayActiveMinutes: 12 });
  });

  it('after 10 missed days the fire is out and the day count stays', async () => {
    const { userId, accessToken } = await loginAs(app);
    for (const d of ['2026-12-03', '2026-12-04']) await addDay(userId, d);
    expect((await get(accessToken)).body).toMatchObject({ dayCount: 2, fire: 0, missedDays: 10 });
  });

  it('changes only the goal when the learner changes the goal (spec 010 FR-026)', async () => {
    const { userId, accessToken } = await loginAs(app);
    for (const d of ['2026-12-13', '2026-12-14']) await addDay(userId, d);
    const before = (await get(accessToken)).body;
    await prisma.user.update({ where: { id: userId }, data: { settings: { dailyGoalMinutes: 15 } } });
    expect((await get(accessToken)).body).toEqual({ ...before, goalMinutes: 15 });
  });

  it('uses the local day of the learner', async () => {
    const { userId, accessToken } = await loginAs(app);
    await addDay(userId, '2026-12-15');
    now = new Date('2026-12-15T17:30:00Z'); // 00:30 the next day
    expect((await get(accessToken)).body).toMatchObject({ today: '2026-12-16', dayCount: 1, todayQualified: false });
    await prisma.user.update({ where: { id: userId }, data: { timezone: 'America/New_York' } });
    expect((await get(accessToken)).body).toMatchObject({ today: '2026-12-15', dayCount: 1, todayQualified: true });
  });

  it('shows only the days of the signed-in learner, and needs one', async () => {
    const a = await loginAs(app, 'a@example.com');
    const b = await loginAs(app, 'b@example.com');
    await addDay(a.userId, '2026-12-15');
    expect((await get(b.accessToken)).body).toMatchObject({ dayCount: 0, fire: 0, heatmap: [] });
    expect((await request(app.getHttpServer()).get('/api/streak')).status).toBe(401);
  });
});
