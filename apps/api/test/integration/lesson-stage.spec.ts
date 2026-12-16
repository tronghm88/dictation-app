import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { quotaDayDate } from '../../src/common/time/quota-day';
import { expectMatchesContract } from '../contract/openapi-validator';
import {
  createDeviceToken,
  createTestApp,
  createUser,
  disconnectTestPrisma,
  libraryAccountIdForTest,
  loginAs,
  testPrisma,
  truncateAll,
} from './setup';

/**
 * Spec 004 T036 (US2): the worker stage (`POST /ingest/jobs/{id}/stage`) and the lesson progress
 * in `GET /videos` (research R8, FR-028, FR-028a).
 */
describe('lesson stage and progress (spec 004 US2)', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());
  const ingest = (token: string, path: string, body: unknown) =>
    http()
      .post(`/api/ingest${path}`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Ingest-Contract', '1')
      .send(body as object);
  const next = (token: string) => ingest(token, '/jobs/next', { types: ['transcribe'] });
  const list = (accessToken: string) => http().get('/api/videos').set('Authorization', `Bearer ${accessToken}`);

  let seq = 0;
  /** A queued lesson + job inserted directly, `minutesAgo` old (claim order is `created_at`). */
  async function queued(userId: string, minutesAgo: number, status: 'queued' | 'processing' = 'queued') {
    seq += 1;
    const createdAt = new Date(Date.now() - minutesAgo * 60_000);
    const videoId = uuidv7();
    await testPrisma().video.create({
      data: { id: videoId, userId, youtubeId: `s${String(seq).padStart(10, '0')}`, status, createdAt },
    });
    const jobId = uuidv7();
    await testPrisma().job.create({ data: { id: jobId, userId, type: 'transcribe', refId: videoId, status, createdAt } });
    return { videoId, jobId };
  }

  beforeAll(async () => {
    app = await createTestApp({ LESSON_DAILY_QUOTA_DEFAULT: '100', WORKER_DAILY_JOB_CAP: '10' });
  });
  afterAll(async () => {
    await app.close();
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    await truncateAll();
  });

  describe('POST /api/ingest/jobs/{id}/stage', () => {
    it('204 for the holding device; 409 job_not_held for another device; 422 for an unknown stage', async () => {
      const learner = await loginAs(app);
      const device = await createDeviceToken(learner.userId);
      const otherDevice = await createDeviceToken(learner.userId, 'Laptop');
      await queued(learner.userId, 5);
      const { jobId } = (await next(device.token)).body as { jobId: string };

      expect((await ingest(device.token, `/jobs/${jobId}/stage`, { stage: 'downloading' })).status).toBe(204);
      expect((await testPrisma().job.findUniqueOrThrow({ where: { id: jobId } })).stage).toBe('downloading');

      const notHeld = await ingest(otherDevice.token, `/jobs/${jobId}/stage`, { stage: 'transcribing' });
      expect(notHeld.status).toBe(409);
      expect(notHeld.body.code).toBe('job_not_held');

      expect((await ingest(device.token, `/jobs/${jobId}/stage`, { stage: 'dancing' })).status).toBe(422);
      expect((await ingest(device.token, `/jobs/${jobId}/stage`, { stage: 'aligning', extra: 1 })).status).toBe(422);
      expect((await ingest(device.token, `/jobs/${jobId}/stage`, {})).status).toBe(422);
      expect((await testPrisma().job.findUniqueOrThrow({ where: { id: jobId } })).stage).toBe('downloading');

      // another learner's device cannot see the job at all
      const stranger = await createUser('stranger@example.com');
      const strangerDevice = await createDeviceToken(stranger.id, 'Stranger');
      expect((await ingest(strangerDevice.token, `/jobs/${jobId}/stage`, { stage: 'aligning' })).status).toBe(404);
    });

    it('the stage is cleared when the job is done or failed', async () => {
      const learner = await loginAs(app);
      const device = await createDeviceToken(learner.userId);
      await queued(learner.userId, 5);
      const { jobId } = (await next(device.token)).body as { jobId: string };
      await ingest(device.token, `/jobs/${jobId}/stage`, { stage: 'translating' });
      await ingest(device.token, `/jobs/${jobId}/fail`, { error: 'Video is private', retryable: false });
      expect(await testPrisma().job.findUniqueOrThrow({ where: { id: jobId } })).toMatchObject({ status: 'failed', stage: null });
      // a stage call after the end → 409
      expect((await ingest(device.token, `/jobs/${jobId}/stage`, { stage: 'aligning' })).status).toBe(409);
    });
  });

  describe('GET /api/videos progress', () => {
    it('queued: waiting with a queue position counting library and other learners\' jobs before it', async () => {
      const me = await loginAs(app);
      const other = await createUser('other@example.com');
      const pending = await createUser('pending@example.com', 'some password', 'pending');
      const libraryId = await libraryAccountIdForTest();

      await queued(libraryId, 50); // position 1
      await queued(other.id, 40); // position 2
      await queued(pending.id, 35); // not counted: the account is not active
      const mine = await queued(me.userId, 30); // position 3
      await queued(other.id, 20); // after mine: not counted
      const mineLater = await queued(me.userId, 10); // position 5

      const res = await list(me.accessToken);
      expect(res.status).toBe(200);
      expectMatchesContract(res, 'GET', '/videos');
      const byId = new Map((res.body as Array<{ id: string }>).map((v) => [v.id, v]));
      expect(res.body).toHaveLength(2); // the library lesson is not readable (library off)
      expect(byId.get(mine.videoId)).toMatchObject({
        status: 'queued',
        progress: { stage: 'waiting', queuePosition: 3, capReached: false },
        cancellable: true,
        errorCode: null,
      });
      expect(byId.get(mineLater.videoId)).toMatchObject({ progress: { stage: 'waiting', queuePosition: 5 } });
    });

    it('processing: the worker stage, no queue position, not cancellable', async () => {
      const me = await loginAs(app);
      const device = await createDeviceToken(me.userId);
      const { videoId } = await queued(me.userId, 5);
      const { jobId } = (await next(device.token)).body as { jobId: string };

      let item = (await list(me.accessToken)).body[0];
      // before the first stage call the worker is checking the source
      expect(item).toMatchObject({ id: videoId, status: 'processing', cancellable: false });
      expect(item.progress).toEqual({ stage: 'checking', queuePosition: null, capReached: false });

      await ingest(device.token, `/jobs/${jobId}/stage`, { stage: 'transcribing' });
      item = (await list(me.accessToken)).body[0];
      expect(item.progress).toEqual({ stage: 'transcribing', queuePosition: null, capReached: false });
    });

    it('capReached is true when today\'s worker cap is used up', async () => {
      const me = await loginAs(app);
      await queued(me.userId, 5);
      await testPrisma().workerDayCount.create({
        data: { day: quotaDayDate(new Date(), 'Asia/Ho_Chi_Minh'), claimed: 10 },
      });
      const item = (await list(me.accessToken)).body[0];
      expect(item.progress).toEqual({ stage: 'waiting', queuePosition: 1, capReached: true });
    });

    it('failed: errorCode from the worker; ready: no progress and no error code', async () => {
      const me = await loginAs(app);
      const device = await createDeviceToken(me.userId);
      const failed = await queued(me.userId, 10);
      const { jobId } = (await next(device.token)).body as { jobId: string };
      await ingest(device.token, `/jobs/${jobId}/fail`, { error: 'Not English', retryable: false, code: 'not_english' });
      const ready = await queued(me.userId, 5);
      await testPrisma().video.update({ where: { id: ready.videoId }, data: { status: 'ready' } });
      await testPrisma().job.update({ where: { id: ready.jobId }, data: { status: 'done' } });

      const res = await list(me.accessToken);
      expectMatchesContract(res, 'GET', '/videos');
      const byId = new Map((res.body as Array<{ id: string }>).map((v) => [v.id, v]));
      expect(byId.get(failed.videoId)).toMatchObject({
        status: 'failed',
        errorCode: 'not_english',
        progress: null,
        cancellable: false,
      });
      expect(byId.get(ready.videoId)).toMatchObject({ status: 'ready', errorCode: null, progress: null, cancellable: false });
    });

    // Changed 2026-12-14 (fast 20261214-203557): learners see library lessons only when ready, so
    // a queued library lesson (and its queue position) is no longer listed; it stays not deletable.
    it('a readable library lesson that is still queued is not listed and cannot be cancelled', async () => {
      const me = await loginAs(app);
      await testPrisma().user.update({ where: { id: me.userId }, data: { libraryAccess: true } });
      const libraryId = await libraryAccountIdForTest();
      await app.close();
      app = await createTestApp({ LESSON_DAILY_QUOTA_DEFAULT: '100', WORKER_DAILY_JOB_CAP: '10', LIBRARY_ENABLED: 'true' });
      const lib = await queued(libraryId, 5);
      const res = await list(me.accessToken);
      expect(res.status).toBe(200);
      expect((res.body as Array<{ id: string }>).map((v) => v.id)).not.toContain(lib.videoId);
      expect((await http().delete(`/api/videos/${lib.videoId}`).set('Authorization', `Bearer ${me.accessToken}`)).status).toBe(
        404,
      );
    });

    it('POST /videos answers with the same fields for a new queued lesson', async () => {
      const me = await loginAs(app);
      const res = await http()
        .post('/api/videos')
        .set('Authorization', `Bearer ${me.accessToken}`)
        .send({ url: 'https://youtu.be/dQw4w9WgXcQ' });
      expect(res.status).toBe(201);
      expectMatchesContract(res, 'POST', '/videos');
      expect(res.body).toMatchObject({
        progress: { stage: 'waiting', queuePosition: 1, capReached: false },
        cancellable: true,
        errorCode: null,
      });
    });
  });
});
