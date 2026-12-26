import type { INestApplication } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import request from 'supertest';
import { expectMatchesContract } from '../contract/openapi-validator';
import { createTestApp, disconnectTestPrisma, loginAs, testPrisma, truncateAll } from './setup';

/** Spec 001 T115, T125 (FR-066c, FR-071): `GET` and `PATCH /me/settings`. */
describe('/me/settings', () => {
  let app: INestApplication;
  const prisma = testPrisma();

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

  async function learner(email?: string) {
    const { userId, accessToken } = await loginAs(app, email);
    const auth = ['Authorization', `Bearer ${accessToken}`] as const;
    return {
      get: async () => request(app.getHttpServer()).get('/api/me/settings').set(...auth),
      patch: async (body: object) => request(app.getHttpServer()).patch('/api/me/settings').set(...auth).send(body),
      store: (settings: Prisma.InputJsonValue) => prisma.user.update({ where: { id: userId }, data: { settings } }),
      stored: async () => (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).settings,
      storedName: async () => (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).displayName,
    };
  }

  it('needs a signed-in learner', async () => {
    expect((await request(app.getHttpServer()).get('/api/me/settings')).status).toBe(401);
    expect((await request(app.getHttpServer()).patch('/api/me/settings').send({ locale: 'en' })).status).toBe(401);
  });

  it('returns vi and the active-time settings by default', async () => {
    const me = await learner();
    const res = await me.get();
    expect(res.status).toBe(200);
    expectMatchesContract(res, 'get', '/me/settings');
    expect(res.body).toEqual({ locale: 'vi', name: null, activity: { idleGapS: 120, flushS: 60 }, shadowing: { maxMinutes: 30 }, dailyGoalMinutes: 30 });
  });

  it('changes the language of this learner only', async () => {
    const me = await learner('me@example.com');
    const other = await learner('other@example.com');
    const res = await me.patch({ locale: 'en' });
    expect(res.status).toBe(200);
    expectMatchesContract(res, 'patch', '/me/settings');
    expect(res.body).toEqual({ locale: 'en', name: null, activity: { idleGapS: 120, flushS: 60 }, shadowing: { maxMinutes: 30 }, dailyGoalMinutes: 30 });
    expect((await me.get()).body.locale).toBe('en');
    expect((await other.get()).body.locale).toBe('vi');
    expect((await me.patch({ locale: 'vi' })).body.locale).toBe('vi');
  });

  it('stores a daily goal beside the other settings (spec 010 FR-025)', async () => {
    const me = await learner();
    await me.store({ locale: 'en' });
    const res = await me.patch({ dailyGoalMinutes: 15 });
    expect(res.status).toBe(200);
    expectMatchesContract(res, 'patch', '/me/settings');
    expect(res.body).toMatchObject({ locale: 'en', dailyGoalMinutes: 15 });
    expect(await me.stored()).toEqual({ locale: 'en', dailyGoalMinutes: 15 });
  });

  it.each([20, 0, -15, 15.5, '30', null])('answers 400 to a daily goal of %s', async (dailyGoalMinutes) => {
    const me = await learner();
    expect((await me.patch({ dailyGoalMinutes })).status).toBe(400);
    expect((await me.get()).body.dailyGoalMinutes).toBe(30);
  });

  it('reads a stored goal that is no longer a choice as the default', async () => {
    const me = await learner();
    await me.store({ dailyGoalMinutes: 20 });
    expect((await me.get()).body.dailyGoalMinutes).toBe(30);
  });

  it('keeps the other stored settings, also those written at the same time', async () => {
    const me = await learner();
    await me.store({ locale: 'vi', score: { replayPenalty: 3 }, leitner: { intervalsDays: [1, 2, 3, 4, 5] } });
    // an open transaction holds the row while the request waits for it
    let patched: ReturnType<typeof me.patch> | undefined;
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`UPDATE users SET settings = settings || '{"player": {"padMs": 150}}'::jsonb WHERE email = 'owner@example.com'`;
      patched = me.patch({ locale: 'en' });
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    expect((await patched!).status).toBe(200);
    expect(await me.stored()).toEqual({
      locale: 'en',
      score: { replayPenalty: 3 },
      leitner: { intervalsDays: [1, 2, 3, 4, 5] },
      player: { padMs: 150 },
    });
  });

  it.each<[string, Prisma.InputJsonValue]>([
    ['an unknown language', { locale: 'fr' }],
    ['a value of another type', { locale: 1 }],
    ['settings that are not an object', ['en']],
  ])('reads %s as vi, and a change repairs it', async (_name, settings) => {
    const me = await learner();
    await me.store(settings);
    expect((await me.get()).body.locale).toBe('vi');
    expect((await me.patch({ locale: 'en' })).body.locale).toBe('en');
    expect(await me.stored()).toEqual({ locale: 'en' });
  });

  it.each([{}, { locale: 'fr' }, { locale: null }, { locale: 'en', score: { min: 0 } }])('refuses %j with 400', async (body) => {
    const me = await learner();
    const res = await me.patch(body);
    expect(res.status).toBe(400);
    expectMatchesContract(res, 'patch', '/me/settings');
    expect(await me.stored()).toEqual({});
  });

  describe('name (fast 20261219-113633)', () => {
    it('returns the stored name', async () => {
      const me = await learner();
      await prisma.user.update({ where: { email: 'owner@example.com' }, data: { displayName: 'Windy' } });
      expect((await me.get()).body.name).toBe('Windy');
    });

    it('changes the name of this learner only, trimmed, and keeps the language', async () => {
      const me = await learner('me@example.com');
      const other = await learner('other@example.com');
      await me.patch({ locale: 'en' });
      const res = await me.patch({ name: '  Windy H ' });
      expect(res.status).toBe(200);
      expectMatchesContract(res, 'patch', '/me/settings');
      expect(res.body).toEqual({ locale: 'en', name: 'Windy H', activity: { idleGapS: 120, flushS: 60 }, shadowing: { maxMinutes: 30 }, dailyGoalMinutes: 30 });
      expect(await me.storedName()).toBe('Windy H');
      expect((await other.get()).body.name).toBeNull();
    });

    it('changes the language without touching the name', async () => {
      const me = await learner();
      await me.patch({ name: 'Mai 2' });
      expect((await me.patch({ locale: 'en' })).body).toMatchObject({ locale: 'en', name: 'Mai 2' });
    });

    it.each(['', '   ', 'a'.repeat(31), 'Hoàng', 'Windy_H', 'Windy  H', null])('refuses the name %j with 400', async (name) => {
      const me = await learner();
      await me.patch({ name: 'Windy' });
      const res = await me.patch({ name });
      expect(res.status).toBe(400);
      expectMatchesContract(res, 'patch', '/me/settings');
      expect(await me.storedName()).toBe('Windy');
    });
  });
});
