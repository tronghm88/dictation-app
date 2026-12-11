import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { expectMatchesContract } from '../contract/openapi-validator';
import { createTestApp, disconnectTestPrisma, loginAs, testPrisma, truncateAll } from './setup';

// T034 (US1): POST /videos (F-01, F-02 dedupe) and GET /videos (F-03, NFR-10).
const ID = 'dQw4w9WgXcQ';

describe('videos (US1)', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());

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

  const addVideo = (accessToken: string, body: unknown) =>
    http().post('/api/videos').set('Authorization', `Bearer ${accessToken}`).send(body as object);

  describe('POST /api/videos', () => {
    it('201: creates a queued video and one queued transcribe job for the learner', async () => {
      const { userId, accessToken } = await loginAs(app);
      const res = await addVideo(accessToken, { url: `https://www.youtube.com/watch?v=${ID}` });

      expect(res.status).toBe(201);
      expectMatchesContract(res, 'POST', '/videos');
      expect(res.body).toMatchObject({ youtubeId: ID, status: 'queued', title: null, durationS: null, lastError: null });

      const video = await testPrisma().video.findFirstOrThrow({ where: { userId } });
      expect(video.id).toBe(res.body.id);
      const jobs = await testPrisma().job.findMany({ where: { userId } });
      expect(jobs).toHaveLength(1);
      expect(jobs[0]).toMatchObject({ type: 'transcribe', status: 'queued', refId: video.id, attempts: 0, deviceId: null });
    });

    it('200: the same video again (other link form) returns the existing video and creates no new job (F-02)', async () => {
      const { userId, accessToken } = await loginAs(app);
      const first = await addVideo(accessToken, { url: `https://youtu.be/${ID}` });
      expect(first.status).toBe(201);

      const again = await addVideo(accessToken, { url: `https://www.youtube.com/shorts/${ID}` });
      expect(again.status).toBe(200);
      expectMatchesContract(again, 'POST', '/videos');
      expect(again.body.id).toBe(first.body.id);
      expect(await testPrisma().video.count({ where: { userId } })).toBe(1);
      expect(await testPrisma().job.count({ where: { userId } })).toBe(1);
    });

    it('200 even after the video failed: no new job is created', async () => {
      const { userId, accessToken } = await loginAs(app);
      const first = await addVideo(accessToken, { url: `https://youtu.be/${ID}` });
      await testPrisma().video.update({ where: { id: first.body.id }, data: { status: 'failed', lastError: 'private' } });

      const again = await addVideo(accessToken, { url: `https://youtu.be/${ID}` });
      expect(again.status).toBe(200);
      expect(again.body).toMatchObject({ status: 'failed', lastError: 'private' });
      expect(await testPrisma().job.count({ where: { userId } })).toBe(1);
    });

    it('keeps learners apart: another learner adding the same video gets a separate video and job', async () => {
      const owner = await loginAs(app);
      const other = await loginAs(app, 'other@example.com');
      const a = await addVideo(owner.accessToken, { url: `https://youtu.be/${ID}` });
      const b = await addVideo(other.accessToken, { url: `https://youtu.be/${ID}` });
      expect(a.status).toBe(201);
      expect(b.status).toBe(201);
      expect(b.body.id).not.toBe(a.body.id);
      expect(await testPrisma().job.count()).toBe(2);
    });

    it('two parallel adds of the same video create one video and one job', async () => {
      const { userId, accessToken } = await loginAs(app);
      const results = await Promise.all([
        addVideo(accessToken, { url: `https://youtu.be/${ID}` }),
        addVideo(accessToken, { url: `https://youtu.be/${ID}` }),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 201]);
      expect(await testPrisma().video.count({ where: { userId } })).toBe(1);
      expect(await testPrisma().job.count({ where: { userId } })).toBe(1);
    });

    it.each([
      ['not a YouTube link', { url: 'https://vimeo.com/123456' }],
      ['a channel page', { url: 'https://www.youtube.com/@channel' }],
      ['an empty string', { url: '' }],
      ['a missing url', {}],
      ['a url that is not a string', { url: 42 }],
      ['a too long url', { url: `https://youtu.be/${ID}?x=${'a'.repeat(2100)}` }],
    ])('422 for %s, and no video or job is created', async (_name, body) => {
      const { accessToken } = await loginAs(app);
      const res = await addVideo(accessToken, body);
      expect(res.status).toBe(422);
      expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
      expectMatchesContract(res, 'POST', '/videos');
      expect(typeof res.body.detail === 'string' || Array.isArray(res.body.errors)).toBe(true);
      expect(await testPrisma().video.count()).toBe(0);
      expect(await testPrisma().job.count()).toBe(0);
    });

    it('401 without a learner token', async () => {
      const res = await http().post('/api/videos').send({ url: `https://youtu.be/${ID}` });
      expect(res.status).toBe(401);
      expect(await testPrisma().video.count()).toBe(0);
    });
  });

  describe('GET /api/videos', () => {
    it('lists only the learner\'s videos, newest first, with status and latest error', async () => {
      const owner = await loginAs(app);
      const other = await loginAs(app, 'other@example.com');
      const v1 = await addVideo(owner.accessToken, { url: 'https://youtu.be/aaaaaaaaaaa' });
      const v2 = await addVideo(owner.accessToken, { url: 'https://youtu.be/bbbbbbbbbbb' });
      await addVideo(other.accessToken, { url: 'https://youtu.be/ccccccccccc' });
      await testPrisma().video.update({
        where: { id: v1.body.id },
        data: { status: 'failed', lastError: 'Video is private', createdAt: new Date(Date.now() - 60_000) },
      });

      const res = await http().get('/api/videos').set('Authorization', `Bearer ${owner.accessToken}`);
      expect(res.status).toBe(200);
      expectMatchesContract(res, 'GET', '/videos');
      expect(res.body.map((v: { id: string }) => v.id)).toEqual([v2.body.id, v1.body.id]);
      expect(res.body[0]).toMatchObject({ youtubeId: 'bbbbbbbbbbb', status: 'queued', lastError: null });
      expect(res.body[1]).toMatchObject({ youtubeId: 'aaaaaaaaaaa', status: 'failed', lastError: 'Video is private' });
    });

    it('returns an empty list for a learner without videos and 401 without a token', async () => {
      const { accessToken } = await loginAs(app);
      const res = await http().get('/api/videos').set('Authorization', `Bearer ${accessToken}`);
      expect(res.status).toBe(200);
      expect(res.body).toEqual([]);
      expect((await http().get('/api/videos')).status).toBe(401);
    });
  });
});
