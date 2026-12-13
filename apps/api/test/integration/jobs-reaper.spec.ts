import type { INestApplication } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import request from 'supertest';
import { SERVER_DEFAULTS } from '../../src/common/config/config';
import { JOBS_REAPER_INTERVAL, JobsReaper } from '../../src/jobs/jobs-reaper';
import { createDeviceToken, createTestApp, disconnectTestPrisma, loginAs, testPrisma, truncateAll } from './setup';

// T036 (US1): stuck jobs return to queued after jobs.stuckAfterH, and fail after jobs.maxAttempts
// (research R6, Principle VI, FR-018).
const HOUR = 3600_000;

describe('stuck-job reaper (US1)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createTestApp({ LESSON_DAILY_QUOTA_DEFAULT: '100' }); // spec 004 quota tested in quota.spec.ts
  });
  afterAll(async () => {
    await app.close();
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    await truncateAll();
  });

  /** Adds a video through the api and lets a device claim its job. */
  async function processingJob(youtubeId: string, token: string, accessToken: string) {
    const add = await request(app.getHttpServer())
      .post('/api/videos')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ url: `https://youtu.be/${youtubeId}` });
    const claim = await request(app.getHttpServer())
      .post('/api/ingest/jobs/next')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Ingest-Contract', '1')
      .send({ types: ['transcribe'] });
    expect(claim.status).toBe(200);
    return { videoId: add.body.id as string, jobId: claim.body.jobId as string };
  }

  async function lockedHoursAgo(jobId: string, hours: number, attempts?: number): Promise<void> {
    await testPrisma().job.update({
      where: { id: jobId },
      data: { lockedAt: new Date(Date.now() - hours * HOUR), ...(attempts !== undefined ? { attempts } : {}) },
    });
  }

  it('returns a job stuck for more than stuckAfterH to queued and shows the reason on the video', async () => {
    const learner = await loginAs(app);
    const { token } = await createDeviceToken(learner.userId);
    const { jobId, videoId } = await processingJob('aaaaaaaaaaa', token, learner.accessToken);
    await lockedHoursAgo(jobId, SERVER_DEFAULTS.jobs.stuckAfterH + 0.5);

    const outcome = await app.get(JobsReaper).reapStuckJobs();
    expect(outcome).toEqual({ requeued: 1, failed: 0 });

    const job = await testPrisma().job.findUniqueOrThrow({ where: { id: jobId } });
    expect(job).toMatchObject({ status: 'queued', attempts: 1, lockedAt: null });
    expect(job.error).toMatch(/timed out|stuck/i);
    expect(await testPrisma().video.findUniqueOrThrow({ where: { id: videoId } })).toMatchObject({
      status: 'queued',
      lastError: job.error,
    });
  });

  it('marks a stuck job failed when attempts >= maxAttempts, and the video failed', async () => {
    const learner = await loginAs(app);
    const { token } = await createDeviceToken(learner.userId);
    const { jobId, videoId } = await processingJob('aaaaaaaaaaa', token, learner.accessToken);
    await lockedHoursAgo(jobId, SERVER_DEFAULTS.jobs.stuckAfterH + 1, SERVER_DEFAULTS.jobs.maxAttempts);

    expect(await app.get(JobsReaper).reapStuckJobs()).toEqual({ requeued: 0, failed: 1 });
    const job = await testPrisma().job.findUniqueOrThrow({ where: { id: jobId } });
    expect(job.status).toBe('failed');
    expect(job.error).toBeTruthy();
    expect(await testPrisma().video.findUniqueOrThrow({ where: { id: videoId } })).toMatchObject({
      status: 'failed',
      lastError: job.error,
    });
  });

  it('leaves recent processing jobs and queued/done jobs alone, for every learner', async () => {
    const owner = await loginAs(app);
    const other = await loginAs(app, 'other@example.com');
    const ownerDevice = await createDeviceToken(owner.userId);
    const otherDevice = await createDeviceToken(other.userId, 'Other');

    const recent = await processingJob('aaaaaaaaaaa', ownerDevice.token, owner.accessToken);
    await lockedHoursAgo(recent.jobId, SERVER_DEFAULTS.jobs.stuckAfterH - 0.5);
    const stuckOther = await processingJob('bbbbbbbbbbb', otherDevice.token, other.accessToken);
    await lockedHoursAgo(stuckOther.jobId, SERVER_DEFAULTS.jobs.stuckAfterH + 3);
    await request(app.getHttpServer())
      .post('/api/videos')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ url: 'https://youtu.be/ccccccccccc' });
    await testPrisma().job.updateMany({ where: { status: 'queued' }, data: { createdAt: new Date(Date.now() - 10 * HOUR) } });

    expect(await app.get(JobsReaper).reapStuckJobs()).toEqual({ requeued: 1, failed: 0 });
    expect((await testPrisma().job.findUniqueOrThrow({ where: { id: recent.jobId } })).status).toBe('processing');
    expect((await testPrisma().job.findUniqueOrThrow({ where: { id: stuckOther.jobId } })).status).toBe('queued');
    expect(await testPrisma().job.count({ where: { status: 'queued' } })).toBe(2);
  });

  it('is registered as a scheduled interval (every jobs.reaperIntervalMin minutes)', () => {
    expect(SERVER_DEFAULTS.jobs.reaperIntervalMin).toBe(10);
    expect(app.get(SchedulerRegistry).getInterval(JOBS_REAPER_INTERVAL)).toBeDefined();
  });
});
