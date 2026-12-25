import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { quotaDayDate } from '../../src/common/time/quota-day';
import { createDeviceToken, createTestApp, createUser, disconnectTestPrisma, TestClock, testPrisma, truncateAll } from './setup';

/**
 * Spec 004 T035 (US2, SC-006): the global daily worker cap (research R7). Every claim counts,
 * across devices and accounts, retries too; when the cap is used up `/ingest/jobs/next` answers
 * 204 with `X-Daily-Cap-Reached: 1`; the next quota day claims continue in `created_at` order.
 */
describe('worker daily job cap (spec 004 US2)', () => {
  let app: INestApplication;
  const clock = new TestClock();
  const http = () => request(app.getHttpServer());
  const ingest = (token: string, path: string, body: unknown) =>
    http()
      .post(`/api/ingest${path}`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Ingest-Contract', '1')
      .send(body as object);
  const next = (token: string) => ingest(token, '/jobs/next', { types: ['transcribe'] });

  let n = 0;
  /** A shared device of a new learner (spec 003: claims across accounts in `created_at` order). */
  async function sharedDevice(): Promise<{ userId: string; deviceId: string; token: string }> {
    n += 1;
    const user = await createUser(`owner${n}@example.com`);
    const device = await createDeviceToken(user.id, `Mac ${n}`);
    await testPrisma().device.update({ where: { id: device.deviceId }, data: { isShared: true } });
    return { userId: user.id, ...device };
  }

  /** `count` queued lessons with their jobs, `created_at` one second apart, owners round-robin. */
  async function queueJobs(owners: string[], count: number): Promise<string[]> {
    const start = Date.now() - count * 1000 - 60_000;
    const jobIds: string[] = [];
    for (let i = 0; i < count; i += 1) {
      const userId = owners[i % owners.length]!;
      const videoId = uuidv7();
      const createdAt = new Date(start + i * 1000);
      await testPrisma().video.create({
        data: { id: videoId, userId, youtubeId: `c${String(i).padStart(10, '0')}`, status: 'queued', createdAt },
      });
      const jobId = uuidv7();
      await testPrisma().job.create({ data: { id: jobId, userId, type: 'transcribe', refId: videoId, createdAt } });
      jobIds.push(jobId);
    }
    return jobIds;
  }

  /** Frees the device: the job is done (as if the result was stored). */
  const finish = (jobId: string) => testPrisma().job.update({ where: { id: jobId }, data: { status: 'done' } });
  const claimedToday = async () => (await testPrisma().workerDayCount.findMany()).reduce((s, r) => s + r.claimed, 0);

  afterEach(async () => {
    await app.close();
  });
  afterAll(async () => {
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    clock.reset();
    await truncateAll();
  });

  it('cap 50 with 60 queued jobs over several devices: 50 claims in created_at order, then 204 + X-Daily-Cap-Reached; next day continues', async () => {
    app = await createTestApp({ SHARED_WORKER_ENABLED: 'true' }, { clock });
    const devices = [await sharedDevice(), await sharedDevice(), await sharedDevice()];
    const jobIds = await queueJobs(
      devices.map((d) => d.userId),
      60,
    );

    const claimed: string[] = [];
    for (let i = 0; i < 50; i += 1) {
      const res = await next(devices[i % devices.length]!.token);
      expect(res.status).toBe(200);
      expect(res.headers['x-daily-cap-reached']).toBeUndefined();
      claimed.push(res.body.jobId as string);
      await finish(res.body.jobId as string);
    }
    expect(claimed).toEqual(jobIds.slice(0, 50));

    for (const d of devices) {
      const full = await next(d.token);
      expect(full.status).toBe(204);
      expect(full.headers['x-daily-cap-reached']).toBe('1');
    }
    expect(await claimedToday()).toBe(50);
    // nothing was claimed by the refused calls
    expect(await testPrisma().job.count({ where: { status: 'queued' } })).toBe(10);
    expect(await testPrisma().job.count({ where: { status: 'processing' } })).toBe(0);

    clock.advanceHours(24);
    const tomorrow = await next(devices[0]!.token);
    expect(tomorrow.status).toBe(200);
    expect(tomorrow.body.jobId).toBe(jobIds[50]);
    const rows = await testPrisma().workerDayCount.findMany({ orderBy: { day: 'asc' } });
    expect(rows.map((r) => r.claimed)).toEqual([50, 1]);
  });

  it('fast 20261225-121500: WORKER_DAILY_JOB_CAP empty → no cap; claims are still counted', async () => {
    app = await createTestApp({ SHARED_WORKER_ENABLED: 'true', WORKER_DAILY_JOB_CAP: '' }, { clock });
    const device = await sharedDevice();
    const [jobId] = await queueJobs([device.userId], 1);
    await testPrisma().workerDayCount.create({ data: { day: quotaDayDate(clock.now(), 'Asia/Ho_Chi_Minh'), claimed: 60 } });

    const res = await next(device.token);
    expect(res.status).toBe(200);
    expect(res.headers['x-daily-cap-reached']).toBeUndefined();
    expect(res.body.jobId).toBe(jobId);
    expect(await claimedToday()).toBe(61);
  });

  it('a retried job counts again; a repeated next for a held job does not', async () => {
    app = await createTestApp({ WORKER_DAILY_JOB_CAP: '2', PLAYLIST_DAILY_BUDGET: '2' }, { clock });
    const user = await createUser();
    const device = await createDeviceToken(user.id);
    const [jobId] = await queueJobs([user.id], 1);

    const first = await next(device.token);
    expect(first.body).toMatchObject({ jobId, attempt: 1 });
    expect((await next(device.token)).body.jobId).toBe(jobId); // held job returned again
    expect(await claimedToday()).toBe(1);

    await ingest(device.token, `/jobs/${jobId}/fail`, { error: 'network', retryable: true });
    const retry = await next(device.token);
    expect(retry.body).toMatchObject({ jobId, attempt: 2 });
    expect(await claimedToday()).toBe(2);

    await ingest(device.token, `/jobs/${jobId}/fail`, { error: 'network', retryable: true });
    const full = await next(device.token);
    expect(full.status).toBe(204);
    expect(full.headers['x-daily-cap-reached']).toBe('1');
    expect((await testPrisma().job.findUniqueOrThrow({ where: { id: jobId } })).status).toBe('queued');
  });

  it('no queued job → plain 204 without the cap header', async () => {
    app = await createTestApp({}, { clock });
    const user = await createUser();
    const device = await createDeviceToken(user.id);
    const res = await next(device.token);
    expect(res.status).toBe(204);
    expect(res.headers['x-daily-cap-reached']).toBeUndefined();
  });

  it('parallel claims from 10 devices with cap 5 → exactly 5 jobs claimed', async () => {
    app = await createTestApp({ SHARED_WORKER_ENABLED: 'true', WORKER_DAILY_JOB_CAP: '5', PLAYLIST_DAILY_BUDGET: '5' }, { clock });
    const devices = [];
    for (let i = 0; i < 10; i += 1) devices.push(await sharedDevice());
    await queueJobs(
      devices.map((d) => d.userId),
      12,
    );
    const results = await Promise.all(devices.map((d) => next(d.token)));
    expect(results.filter((r) => r.status === 200)).toHaveLength(5);
    const refused = results.filter((r) => r.status === 204);
    expect(refused).toHaveLength(5);
    for (const r of refused) expect(r.headers['x-daily-cap-reached']).toBe('1');
    expect(await claimedToday()).toBe(5);
    expect(await testPrisma().job.count({ where: { status: 'processing' } })).toBe(5);
  });
});
