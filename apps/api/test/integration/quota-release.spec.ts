import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { SERVER_DEFAULTS } from '../../src/common/config/config';
import { JobsReaper } from '../../src/jobs/jobs-reaper';
import { createDeviceToken, createTestApp, disconnectTestPrisma, loginAs, testPrisma, truncateAll } from './setup';
import { sampleResult } from './sample-result';

/**
 * Spec 004 T034 (US2): when the quota slot is given back (research R6, R8, FR-023, FR-028a).
 * Released: final failure, final fail codes, cancel while waiting. Not released: delete after
 * the lesson is ready, a retryable failure with attempts left.
 */
describe('quota release and cancel (spec 004 US2)', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());
  const ingest = (token: string, path: string, body: unknown) =>
    http()
      .post(`/api/ingest${path}`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Ingest-Contract', '1')
      .send(body as object);
  const next = (token: string) => ingest(token, '/jobs/next', { types: ['transcribe'] });
  const del = (accessToken: string, id: string) =>
    http().delete(`/api/videos/${id}`).set('Authorization', `Bearer ${accessToken}`);

  let learner: { userId: string; accessToken: string };
  let device: { deviceId: string; token: string };

  async function addVideo(youtubeId: string): Promise<string> {
    const res = await http()
      .post('/api/videos')
      .set('Authorization', `Bearer ${learner.accessToken}`)
      .send({ url: `https://youtu.be/${youtubeId}` });
    expect(res.status).toBe(201);
    return res.body.id as string;
  }
  const use = (videoId: string) => testPrisma().lessonQuotaUse.findFirst({ where: { userId: learner.userId, videoId } });
  const liveUses = () => testPrisma().lessonQuotaUse.count({ where: { userId: learner.userId, releasedAt: null } });

  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    await truncateAll();
    learner = await loginAs(app);
    device = await createDeviceToken(learner.userId);
  });

  it('a final failure (no retry) releases the slot; the learner can add again the same day', async () => {
    const videoId = await addVideo('aaaaaaaaaaa');
    const { jobId } = (await next(device.token)).body as { jobId: string };
    expect((await ingest(device.token, `/jobs/${jobId}/fail`, { error: 'Video is private', retryable: false })).status).toBe(204);
    expect((await use(videoId))?.releasedAt).toBeInstanceOf(Date);
    expect(await liveUses()).toBe(0);
    await addVideo('bbbbbbbbbbb');
  });

  it('a retryable failure with attempts left keeps the slot', async () => {
    const videoId = await addVideo('aaaaaaaaaaa');
    const { jobId } = (await next(device.token)).body as { jobId: string };
    await ingest(device.token, `/jobs/${jobId}/fail`, { error: 'network', retryable: true, code: 'download_failed' });
    expect((await testPrisma().job.findUniqueOrThrow({ where: { id: jobId } })).status).toBe('queued');
    expect((await use(videoId))?.releasedAt).toBeNull();
  });

  it('fail code too_long on the first attempt → failed at once, released, errorCode shown', async () => {
    const videoId = await addVideo('aaaaaaaaaaa');
    const { jobId } = (await next(device.token)).body as { jobId: string };
    const res = await ingest(device.token, `/jobs/${jobId}/fail`, {
      error: 'The video is longer than 30 minutes',
      retryable: true,
      code: 'too_long',
    });
    expect(res.status).toBe(204);
    const job = await testPrisma().job.findUniqueOrThrow({ where: { id: jobId } });
    expect(job).toMatchObject({ status: 'failed', attempts: 1, errorCode: 'too_long', stage: null });
    expect((await use(videoId))?.releasedAt).toBeInstanceOf(Date);
    const list = await http().get('/api/videos').set('Authorization', `Bearer ${learner.accessToken}`);
    expect(list.body[0]).toMatchObject({ id: videoId, status: 'failed', errorCode: 'too_long', progress: null });
  });

  it('the reaper failing a stuck job for good releases the slot', async () => {
    const videoId = await addVideo('aaaaaaaaaaa');
    const { jobId } = (await next(device.token)).body as { jobId: string };
    await testPrisma().job.update({
      where: { id: jobId },
      data: {
        attempts: SERVER_DEFAULTS.jobs.maxAttempts,
        lockedAt: new Date(Date.now() - (SERVER_DEFAULTS.jobs.stuckAfterH + 1) * 3_600_000),
      },
    });
    expect(await app.get(JobsReaper).reapStuckJobs()).toEqual({ requeued: 0, failed: 1 });
    expect((await use(videoId))?.releasedAt).toBeInstanceOf(Date);
  });

  it('DELETE of a queued lesson → 204: lesson and job gone, slot released (the use stays, video_id NULL)', async () => {
    const videoId = await addVideo('aaaaaaaaaaa');
    const res = await del(learner.accessToken, videoId);
    expect(res.status).toBe(204);
    expect(await testPrisma().video.count({ where: { id: videoId } })).toBe(0);
    expect(await testPrisma().job.count({ where: { refId: videoId } })).toBe(0);
    const uses = await testPrisma().lessonQuotaUse.findMany({ where: { userId: learner.userId } });
    expect(uses).toHaveLength(1);
    expect(uses[0]).toMatchObject({ videoId: null, releasedAt: expect.any(Date) });
    await addVideo('bbbbbbbbbbb');
  });

  it('DELETE of a processing lesson → 409 already_started', async () => {
    const videoId = await addVideo('aaaaaaaaaaa');
    expect((await next(device.token)).status).toBe(200);
    const res = await del(learner.accessToken, videoId);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('already_started');
    expect(await testPrisma().video.count({ where: { id: videoId } })).toBe(1);
  });

  it('cancel and claim in parallel → exactly one wins (409 already_started when the claim wins)', async () => {
    await testPrisma().user.update({ where: { id: learner.userId }, data: { dailyLessonQuotaUnlimited: true } });
    const outcomes = { cancel: 0, claim: 0 };
    for (let i = 0; i < 8; i += 1) {
      const videoId = await addVideo(`race${String(i).padStart(7, '0')}`);
      const [cancel, claim] = await Promise.all([del(learner.accessToken, videoId), next(device.token)]);
      const exists = await testPrisma().video.count({ where: { id: videoId } });
      if (cancel.status === 204) {
        outcomes.cancel += 1;
        expect(claim.status).toBe(204);
        expect(exists).toBe(0);
        expect(await testPrisma().job.count({ where: { refId: videoId } })).toBe(0);
      } else {
        outcomes.claim += 1;
        expect(cancel.status).toBe(409);
        expect(cancel.body.code).toBe('already_started');
        expect(claim.status).toBe(200);
        expect(exists).toBe(1);
        expect((await testPrisma().job.findFirstOrThrow({ where: { refId: videoId } })).status).toBe('processing');
        expect((await use(videoId))?.releasedAt).toBeNull();
        // finish it so the device is free for the next round
        await ingest(device.token, `/jobs/${claim.body.jobId as string}/result`, sampleResult());
      }
    }
    expect(outcomes.cancel + outcomes.claim).toBe(8);
  });

  it('a cancel waits for a claim that holds the job row, then answers 409 already_started', async () => {
    const videoId = await addVideo('aaaaaaaaaaa');
    const job = await testPrisma().job.findFirstOrThrow({ where: { refId: videoId } });
    let cancelStatus = 0;
    let cancelCode: unknown;
    let pending: Promise<void> | undefined;
    await testPrisma().$transaction(
      async (tx) => {
        // a claim in progress: the job row is locked and moves to processing before commit
        await tx.$queryRaw`SELECT id FROM jobs WHERE id = ${job.id}::uuid FOR UPDATE`;
        pending = del(learner.accessToken, videoId).then((r) => {
          cancelStatus = r.status;
          cancelCode = r.body.code;
        });
        await new Promise((resolve) => setTimeout(resolve, 300));
        expect(cancelStatus).toBe(0); // still waiting for the row lock
        await tx.job.update({ where: { id: job.id }, data: { status: 'processing', deviceId: device.deviceId } });
        await tx.video.update({ where: { id: videoId }, data: { status: 'processing' } });
      },
      { timeout: 20_000 },
    );
    await pending;
    expect(cancelStatus).toBe(409);
    expect(cancelCode).toBe('already_started');
    expect(await testPrisma().video.count({ where: { id: videoId } })).toBe(1);
    expect((await use(videoId))?.releasedAt).toBeNull();
  });

  it('DELETE of a ready lesson → 204 and the slot is not given back', async () => {
    const videoId = await addVideo('aaaaaaaaaaa');
    const { jobId } = (await next(device.token)).body as { jobId: string };
    expect((await ingest(device.token, `/jobs/${jobId}/result`, sampleResult())).status).toBe(204);
    expect((await del(learner.accessToken, videoId)).status).toBe(204);
    expect(await testPrisma().video.count({ where: { id: videoId } })).toBe(0);
    expect(await testPrisma().job.count({ where: { refId: videoId } })).toBe(0);
    expect(await liveUses()).toBe(1);
    const again = await http()
      .post('/api/videos')
      .set('Authorization', `Bearer ${learner.accessToken}`)
      .send({ url: 'https://youtu.be/bbbbbbbbbbb' });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('quota_reached');
  });

  it('DELETE of another learner\'s lesson or an unknown id → 404', async () => {
    const videoId = await addVideo('aaaaaaaaaaa');
    const other = await loginAs(app, 'other@example.com');
    expect((await del(other.accessToken, videoId)).status).toBe(404);
    expect((await del(learner.accessToken, '00000000-0000-7000-8000-000000000000')).status).toBe(404);
    expect((await del(learner.accessToken, 'not-a-uuid')).status).toBe(404);
    expect(await testPrisma().video.count({ where: { id: videoId } })).toBe(1);
  });
});
