import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { dayToDate, localDay } from '../../src/common/time/local-day';
import { expectMatchesContract } from '../contract/openapi-validator';
import { createCategory, libraryDevice, seedImport, ytId } from './playlist-fixture';
import {
  adminLogin,
  createAdmin,
  createTestApp,
  disconnectTestPrisma,
  libraryAccountIdForTest,
  loginAs,
  testPrisma,
  truncateAll,
} from './setup';

const MIN = 60_000;

/**
 * Spec 006 T066 (FR-037, research R7, contracts/admin-api.md): `GET /admin/dashboard/warnings`.
 * WORKER_OFFLINE_WARN_MIN is 30 (default); a processing lock is fresh for `jobs.stuckAfterH` (2 h).
 */
describe('GET /admin/dashboard/warnings (spec 006 US3)', () => {
  let app: INestApplication;
  let cookie: string;
  const prisma = testPrisma();
  const warnings = () => request(app.getHttpServer()).get('/api/admin/dashboard/warnings').set('Cookie', cookie);

  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    await truncateAll();
    await createAdmin();
    cookie = await adminLogin(app);
  });

  /** A library device last seen `minutesAgo` minutes ago (`null` = never). */
  async function seen(minutesAgo: number | null, extra: { revokedAt?: Date } = {}) {
    const d = await libraryDevice(prisma);
    await prisma.device.update({
      where: { id: d.deviceId },
      data: { lastSeenAt: minutesAgo === null ? null : new Date(Date.now() - minutesAgo * MIN), ...extra },
    });
    return d;
  }

  it('ai_app_limit when the calls of all users today reached the limit of the app (spec 013 FR-036)', async () => {
    const limited = await createTestApp({ AI_APP_CALLS_PER_DAY: '2' });
    try {
      const d = await libraryDevice(prisma);
      await prisma.device.update({ where: { id: d.deviceId }, data: { lastSeenAt: new Date() } });
      const session = await adminLogin(limited);
      const read = () => request(limited.getHttpServer()).get('/api/admin/dashboard/warnings').set('Cookie', session);
      const { userId } = await loginAs(limited);
      const today = dayToDate(localDay(new Date(), 'Asia/Ho_Chi_Minh'));
      const call = (origin: 'user' | 'operator') =>
        prisma.aiCall.create({
          data: {
            id: uuidv7(),
            userId: origin === 'user' ? userId : null,
            origin,
            feature: 'report_comments',
            useId: uuidv7(),
            provider: 'openai',
            requestedModel: 'm',
            result: 'ok',
            day: today,
          },
        });
      await call('user');
      await call('operator');
      expect((await read()).body.items).toEqual([]);

      await call('user');
      const res = await read();
      expectMatchesContract(res, 'GET', '/admin/dashboard/warnings');
      expect(res.body.items).toEqual([{ kind: 'ai_app_limit', limit: 2, until: expect.stringMatching(/T00:00:00\+07:00$/) }]);
    } finally {
      await limited.close();
    }
  });

  it('is empty when all is well', async () => {
    await seen(5);
    const res = await warnings();
    expect(res.status).toBe(200);
    expectMatchesContract(res, 'GET', '/admin/dashboard/warnings');
    expect(res.body).toEqual({ items: [] });
  });

  it('worker_offline with lastSeenAt: null when no library device ever called (or none exists)', async () => {
    expect((await warnings()).body.items).toEqual([{ kind: 'worker_offline', lastSeenAt: null }]);
    await seen(null);
    const res = await warnings();
    expectMatchesContract(res, 'GET', '/admin/dashboard/warnings');
    expect(res.body.items).toEqual([{ kind: 'worker_offline', lastSeenAt: null }]);
  });

  it('worker_offline with the latest lastSeenAt of a non-revoked library device seen more than 30 min ago', async () => {
    const d = await seen(45);
    // a revoked device or a device that does not serve the library does not count
    await seen(1, { revokedAt: new Date() });
    const plain = await libraryDevice(prisma, false);
    await prisma.device.update({ where: { id: plain.deviceId }, data: { lastSeenAt: new Date() } });
    const res = await warnings();
    const lastSeenAt = (await prisma.device.findUniqueOrThrow({ where: { id: d.deviceId } })).lastSeenAt!.toISOString();
    expect(res.body.items).toEqual([{ kind: 'worker_offline', lastSeenAt }]);
  });

  it('no worker_offline while a long job holds a fresh lock; shown again when the lock is old', async () => {
    const d = await seen(45);
    const libraryId = await libraryAccountIdForTest();
    const jobId = uuidv7();
    await prisma.job.create({
      data: { id: jobId, userId: libraryId, type: 'transcribe', refId: uuidv7(), status: 'processing', deviceId: d.deviceId, lockedAt: new Date(Date.now() - 50 * MIN) },
    });
    expect((await warnings()).body.items).toEqual([]);
    await prisma.job.update({ where: { id: jobId }, data: { lockedAt: new Date(Date.now() - 3 * 60 * MIN) } });
    expect((await warnings()).body.items.map((w: { kind: string }) => w.kind)).toEqual(['worker_offline']);
  });

  it('youtube_cooldown with until while a library device is cooling down', async () => {
    const d = await seen(1);
    const until = new Date(Date.now() + 5 * 60 * MIN);
    await prisma.device.update({ where: { id: d.deviceId }, data: { youtubeCooldownUntil: until } });
    const res = await warnings();
    expectMatchesContract(res, 'GET', '/admin/dashboard/warnings');
    expect(res.body.items).toEqual([{ kind: 'youtube_cooldown', until: until.toISOString() }]);
    await prisma.device.update({ where: { id: d.deviceId }, data: { youtubeCooldownUntil: new Date(Date.now() - MIN) } });
    expect((await warnings()).body.items).toEqual([]);
  });

  it('import_failures only for failures after failures_seen_at', async () => {
    await seen(1);
    const categoryId = await createCategory(prisma, 'Business');
    const failedAt = new Date(Date.now() - 10 * MIN);
    const unseen = await seedImport(prisma, {
      categoryId,
      state: 'running',
      confirmedAt: new Date(),
      title: 'Talks',
      items: [
        { youtubeId: ytId('a', 1), state: 'failed', reasonCode: 'not_english', finishedAt: failedAt },
        { youtubeId: ytId('a', 2), state: 'failed', reasonCode: 'no_speech', finishedAt: failedAt },
        { youtubeId: ytId('a', 3), state: 'left_out', reasonCode: 'live' },
      ],
    });
    await seedImport(prisma, {
      categoryId,
      state: 'done',
      failuresSeenAt: new Date(Date.now() - 5 * MIN),
      items: [{ youtubeId: ytId('b', 1), state: 'failed', reasonCode: 'not_english', finishedAt: failedAt }],
    });
    const res = await warnings();
    expectMatchesContract(res, 'GET', '/admin/dashboard/warnings');
    expect(res.body.items).toEqual([{ kind: 'import_failures', importId: unseen.importId, title: 'Talks', failed: 2 }]);
  });

  it('is admin only', async () => {
    expect((await request(app.getHttpServer()).get('/api/admin/dashboard/warnings')).status).toBe(401);
    const learner = await loginAs(app, 'learner@example.com');
    const res = await request(app.getHttpServer())
      .get('/api/admin/dashboard/warnings')
      .set('Authorization', `Bearer ${learner.accessToken}`);
    expect(res.status).toBe(401);
  });
});
