import type { INestApplication } from '@nestjs/common';
import type { UserStatus } from '@prisma/client';
import request from 'supertest';
import {
  createDeviceToken,
  createTestApp,
  createUser,
  disconnectTestPrisma,
  testPrisma,
  truncateAll,
} from './setup';
import { sampleResult } from './sample-result';

describe('shared worker (spec 003 US5)', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());
  const ingest = (token: string, path: string, body: unknown) =>
    http()
      .post(`/api/ingest${path}`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Ingest-Contract', '1')
      .send(body as object);
  const next = (token: string) => ingest(token, '/jobs/next', { types: ['transcribe'] });

  let n = 0;
  async function learner(status: UserStatus = 'active') {
    n += 1;
    const u = await createUser(`learner${n}@example.com`, 'learner password');
    const token = (await http().post('/api/auth/login').send({ email: u.email, password: u.password })).body
      .accessToken as string;
    return {
      ...u,
      token,
      setStatus: (s: UserStatus) => testPrisma().user.update({ where: { id: u.id }, data: { status: s } }),
      status,
    };
  }
  async function addVideo(token: string, youtubeId: string): Promise<string> {
    const res = await http()
      .post('/api/videos')
      .set('Authorization', `Bearer ${token}`)
      .send({ url: `https://youtu.be/${youtubeId}` });
    expect(res.status).toBe(201);
    return res.body.id as string;
  }
  async function sharedDevice() {
    const owner = await learner();
    const device = await createDeviceToken(owner.id, 'Owner Mac');
    await testPrisma().device.update({ where: { id: device.deviceId }, data: { isShared: true } });
    return { owner, ...device };
  }

  describe('with SHARED_WORKER_ENABLED=true', () => {
    beforeAll(async () => {
      app = await createTestApp({ SHARED_WORKER_ENABLED: 'true', LESSON_DAILY_QUOTA_DEFAULT: '100' });
    });
    afterAll(async () => {
      await app.close();
    });
    beforeEach(async () => {
      await truncateAll();
    });

    it('claims the oldest queued job across accounts and returns the same envelope keys', async () => {
      const shared = await sharedDevice();
      const a = await learner();
      const b = await learner();
      // fast 20261219-113633: the learner's name never goes to a worker (FR-042)
      await testPrisma().user.update({ where: { id: a.id }, data: { displayName: 'Zyxwvu' } });
      await addVideo(a.token, 'aaaaaaaaaaa');
      await addVideo(b.token, 'bbbbbbbbbbb');

      const first = await next(shared.token);
      expect(first.status).toBe(200);
      expect(Object.keys(first.body).sort()).toEqual(['attempt', 'jobId', 'payload', 'type']);
      expect(Object.keys(first.body.payload).sort()).toEqual(['config', 'levelEstimate', 'limits', 'quiz', 'youtubeId']);
      expect(first.body.payload.youtubeId).toBe('aaaaaaaaaaa');
      expect(JSON.stringify(first.body)).not.toContain('Zyxwvu');
      // a repeated call returns the held job
      expect((await next(shared.token)).body.jobId).toBe(first.body.jobId);
    });

    it('skips jobs of pending and disabled learners', async () => {
      const shared = await sharedDevice();
      const p = await learner();
      const d = await learner();
      const a = await learner();
      await addVideo(p.token, 'ppppppppppp');
      await addVideo(d.token, 'ddddddddddd');
      await addVideo(a.token, 'aaaaaaaaaaa');
      await p.setStatus('pending');
      await d.setStatus('disabled');

      const res = await next(shared.token);
      expect(res.body.payload.youtubeId).toBe('aaaaaaaaaaa');
    });

    it('claims a waiting video again after the learner is enabled (US6)', async () => {
      const shared = await sharedDevice();
      const d = await learner();
      await addVideo(d.token, 'ddddddddddd');
      await d.setStatus('disabled');
      expect((await next(shared.token)).status).toBe(204);
      await d.setStatus('active');
      expect((await next(shared.token)).body.payload.youtubeId).toBe('ddddddddddd');
    });

    it('stores the result only in the account of the job; the same YouTube id gives two lessons', async () => {
      const shared = await sharedDevice();
      const a = await learner();
      const b = await learner();
      const va = await addVideo(a.token, 'sameaaaaaaa');
      const vb = await addVideo(b.token, 'sameaaaaaaa');

      for (let i = 0; i < 2; i += 1) {
        const job = await next(shared.token);
        expect((await ingest(shared.token, `/jobs/${job.body.jobId}/result`, sampleResult())).status).toBe(
          204,
        );
      }
      const videos = await testPrisma().video.findMany({ orderBy: { createdAt: 'asc' } });
      expect(videos.map((v) => [v.id, v.userId, v.status])).toEqual([
        [va, a.id, 'ready'],
        [vb, b.id, 'ready'],
      ]);
      expect(await testPrisma().video.count({ where: { userId: shared.owner.id } })).toBe(0);
      expect(await testPrisma().segment.count({ where: { videoId: va } })).toBe(2);
      expect(await testPrisma().segment.count({ where: { videoId: vb } })).toBe(2);
    });

    it('can report a failure for a job of another learner', async () => {
      const shared = await sharedDevice();
      const a = await learner();
      await addVideo(a.token, 'aaaaaaaaaaa');
      const job = await next(shared.token);
      const res = await ingest(shared.token, `/jobs/${job.body.jobId}/fail`, {
        error: 'download_failed',
        retryable: true,
      });
      expect(res.status).toBe(204);
      expect((await testPrisma().job.findUniqueOrThrow({ where: { id: job.body.jobId } })).status).toBe(
        'queued',
      );
    });

    it('still stores a result when the learner is disabled during the job', async () => {
      const shared = await sharedDevice();
      const a = await learner();
      const vid = await addVideo(a.token, 'aaaaaaaaaaa');
      const job = await next(shared.token);
      await a.setStatus('disabled');
      expect((await ingest(shared.token, `/jobs/${job.body.jobId}/result`, sampleResult())).status).toBe(204);
      expect((await testPrisma().video.findUniqueOrThrow({ where: { id: vid } })).status).toBe('ready');
    });

    it('a normal device claims only its own account’s jobs, and another device cannot touch them', async () => {
      const a = await learner();
      const b = await learner();
      const devA = await createDeviceToken(a.id);
      const devB = await createDeviceToken(b.id);
      await addVideo(b.token, 'bbbbbbbbbbb');
      expect((await next(devA.token)).status).toBe(204);
      const job = await next(devB.token);
      expect((await ingest(devA.token, `/jobs/${job.body.jobId}/result`, sampleResult())).status).toBe(404);
    });

    it('a device of a disabled learner gets 401', async () => {
      const a = await learner();
      const dev = await createDeviceToken(a.id);
      await a.setStatus('disabled');
      const res = await next(dev.token);
      expect(res.status).toBe(401);
      expect(res.body.code).toBe('invalid_device_token');
    });

    it('a learner with their own worker can still use it (FR-044a)', async () => {
      const a = await learner();
      const dev = await createDeviceToken(a.id);
      await addVideo(a.token, 'aaaaaaaaaaa');
      expect((await next(dev.token)).body.payload.youtubeId).toBe('aaaaaaaaaaa');
    });
  });

  describe('with SHARED_WORKER_ENABLED=false (default)', () => {
    beforeAll(async () => {
      app = await createTestApp({ LESSON_DAILY_QUOTA_DEFAULT: '100' });
    });
    afterAll(async () => {
      await app.close();
      await disconnectTestPrisma();
    });
    beforeEach(async () => {
      await truncateAll();
    });

    it('a device marked shared claims only its own account’s jobs', async () => {
      const shared = await sharedDevice();
      const a = await learner();
      await addVideo(a.token, 'aaaaaaaaaaa');
      expect((await next(shared.token)).status).toBe(204);
      await addVideo(shared.owner.token, 'ooooooooooo');
      expect((await next(shared.token)).body.payload.youtubeId).toBe('ooooooooooo');
    });
  });
});
