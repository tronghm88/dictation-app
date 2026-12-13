import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { formatInZone, nextQuotaReset } from '../../src/common/time/quota-day';
import { expectMatchesContract } from '../contract/openapi-validator';
import { createTestApp, disconnectTestPrisma, loginAs, TestClock, testPrisma, truncateAll } from './setup';

/**
 * Spec 004 T033 (US2): the daily lesson quota (FR-020..FR-024, research R6) and GET /me/limits.
 * The quota day starts at 00:00 in QUOTA_TIME_ZONE (default Asia/Ho_Chi_Minh, +07:00).
 */
describe('daily lesson quota (spec 004 US2)', () => {
  let app: INestApplication;
  const clock = new TestClock();
  const http = () => request(app.getHttpServer());
  const ids = Array.from({ length: 20 }, (_, i) => `q${String(i).padStart(10, '0')}`);
  const add = (token: string, i: number) =>
    http().post('/api/videos').set('Authorization', `Bearer ${token}`).send({ url: `https://youtu.be/${ids[i]}` });
  const limits = (token: string) => http().get('/api/me/limits').set('Authorization', `Bearer ${token}`);
  const setQuota = (userId: string, data: { dailyLessonQuota?: number | null; dailyLessonQuotaUnlimited?: boolean }) =>
    testPrisma().user.update({ where: { id: userId }, data });
  /** Lessons that are no longer waiting, so the 003 waiting limit (3) does not interfere. */
  const markReady = (userId: string) =>
    testPrisma().video.updateMany({ where: { userId, status: 'queued' }, data: { status: 'ready' } });

  beforeAll(async () => {
    app = await createTestApp({}, { clock });
  });
  afterAll(async () => {
    await app.close();
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    clock.reset();
    await truncateAll();
  });

  it('default 1: the second add the same day → 409 quota_reached with quota and resetsAt (next 00:00 +07:00)', async () => {
    const { userId, accessToken } = await loginAs(app);
    expect((await add(accessToken, 0)).status).toBe(201);
    const second = await add(accessToken, 1);
    expect(second.status).toBe(409);
    expectMatchesContract(second, 'POST', '/videos');
    expect(second.body).toMatchObject({ code: 'quota_reached', quota: 1 });
    expect(second.body.resetsAt).toBe(formatInZone(nextQuotaReset(new Date(), 'Asia/Ho_Chi_Minh'), 'Asia/Ho_Chi_Minh'));
    expect(second.body.resetsAt).toMatch(/T00:00:00\+07:00$/);
    // nothing was queued for the refused add
    expect(await testPrisma().video.count({ where: { userId } })).toBe(1);
    expect(await testPrisma().job.count({ where: { userId } })).toBe(1);
    expect(await testPrisma().lessonQuotaUse.count({ where: { userId } })).toBe(1);
  });

  it('adding a lesson the learner already has returns it and uses no quota', async () => {
    const { userId, accessToken } = await loginAs(app);
    expect((await add(accessToken, 0)).status).toBe(201);
    expect((await add(accessToken, 0)).status).toBe(200);
    expect(await testPrisma().lessonQuotaUse.count({ where: { userId } })).toBe(1);
  });

  it('10 parallel adds with quota 1 → exactly 1 accepted', async () => {
    const { userId, accessToken } = await loginAs(app);
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => add(accessToken, i)));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409 && r.body.code === 'quota_reached')).toHaveLength(9);
    expect(await testPrisma().video.count({ where: { userId } })).toBe(1);
    expect(await testPrisma().lessonQuotaUse.count({ where: { userId, releasedAt: null } })).toBe(1);
  });

  it('unlimited → no daily limit; the 003 waiting limit (3) still applies', async () => {
    const { userId, accessToken } = await loginAs(app);
    await setQuota(userId, { dailyLessonQuota: 0, dailyLessonQuotaUnlimited: true }); // the flag wins over the number
    for (let i = 0; i < 3; i += 1) expect((await add(accessToken, i)).status).toBe(201);
    const fourth = await add(accessToken, 3);
    expect(fourth.status).toBe(409);
    expect(fourth.body.code).toBe('too_many_waiting');
    await markReady(userId);
    for (let i = 3; i < 6; i += 1) expect((await add(accessToken, i)).status).toBe(201);
    expect((await limits(accessToken)).body).toMatchObject({ dailyLessonQuota: null, usedToday: 6 });
  });

  it('0 → always refused', async () => {
    const { userId, accessToken } = await loginAs(app);
    await setQuota(userId, { dailyLessonQuota: 0 });
    const res = await add(accessToken, 0);
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: 'quota_reached', quota: 0 });
    clock.advanceHours(24);
    expect((await add(accessToken, 0)).status).toBe(409);
  });

  it('custom 3 → three lessons a day, the fourth is refused', async () => {
    const { userId, accessToken } = await loginAs(app);
    await setQuota(userId, { dailyLessonQuota: 3 });
    for (let i = 0; i < 3; i += 1) expect((await add(accessToken, i)).status).toBe(201);
    await markReady(userId);
    const fourth = await add(accessToken, 3);
    expect(fourth.status).toBe(409);
    expect(fourth.body).toMatchObject({ code: 'quota_reached', quota: 3 });
  });

  it('the next quota day (clock) accepts a new lesson', async () => {
    const { userId, accessToken } = await loginAs(app);
    expect((await add(accessToken, 0)).status).toBe(201);
    expect((await add(accessToken, 1)).status).toBe(409);
    clock.advanceHours(24);
    expect((await add(accessToken, 1)).status).toBe(201);
    const days = await testPrisma().lessonQuotaUse.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } });
    expect(days).toHaveLength(2);
    expect(days[1]!.day.getTime() - days[0]!.day.getTime()).toBe(86_400_000);
  });

  it('a released use (failed lesson) frees the slot the same day', async () => {
    const { userId, accessToken } = await loginAs(app);
    expect((await add(accessToken, 0)).status).toBe(201);
    await testPrisma().lessonQuotaUse.updateMany({ where: { userId }, data: { releasedAt: new Date() } });
    expect((await add(accessToken, 1)).status).toBe(201);
  });

  describe('GET /api/me/limits', () => {
    it('returns the quota, today\'s use, the next reset and the length limits', async () => {
      const { accessToken } = await loginAs(app);
      const before = await limits(accessToken);
      expect(before.status).toBe(200);
      expectMatchesContract(before, 'GET', '/me/limits');
      expect(before.body).toEqual({
        dailyLessonQuota: 1,
        usedToday: 0,
        resetsAt: expect.stringMatching(/T00:00:00\+07:00$/),
        libraryAccess: false,
        libraryEnabled: false,
        maxYoutubeMin: 30,
        maxAudioMb: 50,
        maxAudioMin: 30,
      });
      await add(accessToken, 0);
      expect((await limits(accessToken)).body.usedToday).toBe(1);
      clock.advanceHours(24);
      expect((await limits(accessToken)).body.usedToday).toBe(0);
    });

    it('needs a learner token', async () => {
      expect((await http().get('/api/me/limits')).status).toBe(401);
    });
  });
});
