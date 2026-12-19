import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { seedFixtureLesson } from '../../prisma/seed-fixture-lesson';
import { expectMatchesContract } from '../contract/openapi-validator';
import { replaceSentence } from './editor-fixture';
import { FakeAudioStore } from './fake-audio-store';
import { sampleResult } from './sample-result';
import {
  TEST_ORIGIN,
  adminLogin,
  createAdmin,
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
 * Spec 004 T073 (US7, api side): the level estimate from the worker is re-checked and stored
 * (FR-040, FR-041), job payloads carry the settings (R15), the admin can ask for a new estimate
 * (FR-044) and learners see only what they may see (FR-042, FR-043).
 */

/** A valid estimate for `sampleResult()` ("Hello world", "Good morning"). */
const estimate = (overrides: Record<string, unknown> = {}) => ({
  level: 'A1',
  confidence: 'low',
  reasons: ['Câu rất ngắn và từ vựng cơ bản.'],
  hardWords: ['GOOD  morning', 'world'],
  metrics: { wpm: 120.5, meanWords: 2, unclearShare: 0.5, words: 4 },
  promptVersion: 'level-v1',
  model: 'local-test-model',
  ...overrides,
});

describe('CEFR level estimate (spec 004 US7, api)', () => {
  const store = new FakeAudioStore();
  let app: INestApplication;
  const prisma = testPrisma();
  const http = () => request(app.getHttpServer());

  const ingest = (token: string, path: string, body: unknown) =>
    http()
      .post(`/api/ingest${path}`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Ingest-Contract', '1')
      .send(body as object);
  const next = (token: string, types = ['transcribe', 'estimate_level']) => ingest(token, '/jobs/next', { types });
  const result = (token: string, jobId: string, body: unknown) => ingest(token, `/jobs/${jobId}/result`, body);

  async function learnerJob() {
    const learner = await loginAs(app);
    const device = await createDeviceToken(learner.userId);
    const add = await http()
      .post('/api/videos')
      .set('Authorization', `Bearer ${learner.accessToken}`)
      .send({ url: 'https://youtu.be/dQw4w9WgXcQ' });
    expect(add.status).toBe(201);
    const job = await next(device.token);
    expect(job.status).toBe(200);
    return { learner, device, videoId: add.body.id as string, job: job.body };
  }

  async function libraryDevice() {
    const owner = await createUser(`operator${uuidv7()}@example.com`);
    const d = await createDeviceToken(owner.id);
    await prisma.device.update({ where: { id: d.deviceId }, data: { servesLibrary: true } });
    return d;
  }

  describe('with default settings', () => {
    beforeAll(async () => {
      app = await createTestApp({ LIBRARY_ENABLED: 'true', LESSON_DAILY_QUOTA_DEFAULT: '10' }, { audioStore: store });
    });
    afterAll(async () => {
      await app.close();
    });
    beforeEach(async () => {
      await truncateAll();
      store.reset();
    });

    it('transcribe payload has levelEstimate { enabled, runs, maxWords } from the defaults', async () => {
      const { job } = await learnerJob();
      expect(job.payload.levelEstimate).toEqual({ enabled: true, runs: 1, maxWords: 6000 });
    });

    it('stores a valid estimate: videos.level_estimate and one level_estimates row (FR-041); the learner sees it on the own lesson', async () => {
      const { learner, device, videoId, job } = await learnerJob();
      const res = await result(device.token, job.jobId, sampleResult({ levelEstimate: estimate() }));
      expect(res.status).toBe(204);

      const video = await prisma.video.findUniqueOrThrow({ where: { id: videoId } });
      expect(video.status).toBe('ready');
      expect(video.levelEstimate).toMatchObject({
        ...estimate(),
        createdAt: expect.any(String),
      });
      const rows = await prisma.levelEstimate.findMany({ where: { videoId } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ level: 'A1', confidence: 'low', promptVersion: 'level-v1', model: 'local-test-model' });

      const list = await http().get('/api/videos').set('Authorization', `Bearer ${learner.accessToken}`);
      expectMatchesContract(list, 'GET', '/videos');
      expect(list.body[0]).toMatchObject({
        id: videoId,
        origin: 'mine',
        level: null,
        levelEstimate: {
          level: 'A1',
          confidence: 'low',
          reasons: ['Câu rất ngắn và từ vựng cơ bản.'],
          hardWords: ['GOOD  morning', 'world'],
        },
      });
      // the learner view has no audit fields
      expect(Object.keys(list.body[0].levelEstimate).sort()).toEqual(['confidence', 'hardWords', 'level', 'reasons']);
    });

    it('removes a hard word that is not in the text and keeps the estimate (FR-040)', async () => {
      const { device, videoId, job } = await learnerJob();
      const res = await result(
        device.token,
        job.jobId,
        sampleResult({ levelEstimate: estimate({ hardWords: ['goodbye', 'world', 'worl'] }) }),
      );
      expect(res.status).toBe(204);
      const video = await prisma.video.findUniqueOrThrow({ where: { id: videoId } });
      expect(video.levelEstimate).toMatchObject({ level: 'A1', hardWords: ['world'] });
      expect(await prisma.levelEstimate.count({ where: { videoId } })).toBe(1);
    });

    it.each([
      ['a level outside A1–C2', { level: 'D1' }],
      ['four reasons', { reasons: ['a', 'b', 'c', 'd'] }],
      ['an unknown field', { runs: 3 }],
    ])('drops an invalid estimate (%s); the lesson is still ready', async (_name, overrides) => {
      const { device, videoId, job } = await learnerJob();
      const res = await result(device.token, job.jobId, sampleResult({ levelEstimate: estimate(overrides) }));
      expect(res.status).toBe(204);
      const video = await prisma.video.findUniqueOrThrow({ where: { id: videoId } });
      expect(video.status).toBe('ready');
      expect(video.levelEstimate).toBeNull();
      expect(await prisma.levelEstimate.count()).toBe(0);
      expect(await prisma.segment.count({ where: { videoId } })).toBe(2);
    });

    it('folder import: a valid estimate is stored, an invalid one is dropped and the lesson is still created', async () => {
      const d = await libraryDevice();
      const put = async (sha: string, levelEstimate: unknown) => {
        const url = await ingest(d.token, '/audio-lessons/upload-url', { sha256: sha, sizeBytes: 1000, contentType: 'audio/mp4' });
        expect(url.status).toBe(200);
        store.put(url.body.key as string, 1000);
        return http()
          .put(`/api/ingest/audio-lessons/${sha}`)
          .set('Authorization', `Bearer ${d.token}`)
          .set('X-Ingest-Contract', '1')
          .send({
            title: 'Episode 1',
            sourceName: 'Episode 1.mp3',
            audioKey: url.body.key,
            result: sampleResult({ title: null, levelEstimate }),
          });
      };
      const good = await put('a'.repeat(64), estimate({ level: 'B1' }));
      expect(good.status).toBe(201);
      const bad = await put('b'.repeat(64), estimate({ level: 'D1' }));
      expect(bad.status).toBe(201);
      expect((await prisma.video.findUniqueOrThrow({ where: { id: good.body.videoId } })).levelEstimate).toMatchObject({
        level: 'B1',
      });
      expect((await prisma.video.findUniqueOrThrow({ where: { id: bad.body.videoId } })).levelEstimate).toBeNull();
      expect(await prisma.levelEstimate.count()).toBe(1);
    });

    describe('library lessons', () => {
      let cookie: string;
      beforeEach(async () => {
        await createAdmin();
        cookie = await adminLogin(app);
      });
      const requestEstimate = (id: string) =>
        http().post(`/api/admin/library/${id}/estimate-level`).set('Origin', TEST_ORIGIN).set('Cookie', cookie).send();

      it('estimate-level: 202 jobId, estimate_level job with sentences and api-computed metrics, no quota, audit; result stored', async () => {
        const libraryId = await libraryAccountIdForTest();
        const lib = await seedFixtureLesson(prisma, libraryId);
        await prisma.video.update({ where: { id: lib.videoId }, data: { origin: 'admin_link' } });

        const res = await requestEstimate(lib.videoId);
        expect(res.status).toBe(202);
        expectMatchesContract(res, 'POST', '/admin/library/{id}/estimate-level');
        const jobRow = await prisma.job.findUniqueOrThrow({ where: { id: res.body.jobId } });
        expect(jobRow).toMatchObject({ type: 'estimate_level', refId: lib.videoId, userId: libraryId, status: 'queued' });
        expect(await prisma.lessonQuotaUse.count()).toBe(0);
        // a second press while it waits: the same job, no second audit row
        expect((await requestEstimate(lib.videoId)).body.jobId).toBe(res.body.jobId);
        const audit = await prisma.auditEvent.findMany({ where: { kind: 'level_estimate_request' } });
        expect(audit).toHaveLength(1);
        expect(audit[0]!.detail).toEqual({ videoId: lib.videoId, jobId: res.body.jobId });

        // the library worker claims it: payload computed by the api, counted toward the cap
        const d = await libraryDevice();
        const claimed = await next(d.token, ['estimate_level']);
        expect(claimed.status).toBe(200);
        expect(claimed.body.type).toBe('estimate_level');
        const segments = await prisma.segment.findMany({ where: { videoId: lib.videoId }, orderBy: { idx: 'asc' } });
        expect(claimed.body.payload).toEqual({
          sentences: segments.map((s) => s.text),
          metrics: {
            wpm: expect.any(Number),
            meanWords: expect.any(Number),
            unclearShare: expect.any(Number),
            words: expect.any(Number),
          },
          levelEstimate: { runs: 1, maxWords: 6000 },
        });
        const words = segments.reduce((n, s) => n + s.wordTo - s.wordFrom + 1, 0);
        expect(claimed.body.payload.metrics.words).toBe(words);
        expect(claimed.body.payload.metrics.meanWords).toBe(Math.round((words / segments.length) * 10) / 10);
        expect(claimed.body.payload.metrics.unclearShare).toBe(
          Math.round((segments.filter((s) => s.lowConfidenceWordIdx.length > 0).length / segments.length) * 1000) / 1000,
        );
        expect((await prisma.workerDayCount.findMany()).reduce((n, r) => n + r.claimed, 0)).toBe(1);
        expect((await prisma.video.findUniqueOrThrow({ where: { id: lib.videoId } })).status).toBe('ready');

        // result: { levelEstimate } only; hard words re-checked against the stored sentences
        const hard = estimate({ level: 'B2', hardWords: ['Professor Whitman'] });
        const done = await result(d.token, claimed.body.jobId, { levelEstimate: hard });
        expect(done.status).toBe(204);
        expect((await prisma.job.findUniqueOrThrow({ where: { id: claimed.body.jobId } })).status).toBe('done');
        const video = await prisma.video.findUniqueOrThrow({ where: { id: lib.videoId } });
        expect(video).toMatchObject({ status: 'ready', cefrLevel: null, levelEstimate: expect.objectContaining({ level: 'B2' }) });

        // the admin list shows the suggestion with its audit fields
        const list = await http().get('/api/admin/library').set('Cookie', cookie);
        expectMatchesContract(list, 'GET', '/admin/library');
        expect(list.body.items[0].levelEstimate).toMatchObject({
          level: 'B2',
          promptVersion: 'level-v1',
          model: 'local-test-model',
          createdAt: expect.any(String),
        });
      });

      it('after a timeline edit: payload and hard-word check use active sentences; an edited row counts its own words (spec 005 R4)', async () => {
        const libraryId = await libraryAccountIdForTest();
        const lib = await seedFixtureLesson(prisma, libraryId);
        await prisma.video.update({ where: { id: lib.videoId }, data: { origin: 'admin_link' } });
        // sentence 1 ("Professor Whitman teaches history at Oxford.", 6 raw words) saved by the editor with 2 words
        const { retiredId } = await replaceSentence(prisma, lib.videoId, 1, [
          { w: 'Professor', start: 2.0, end: 2.5, score: 0.95 },
          { w: 'Whitman.', start: 2.5, end: 3.0, score: null },
        ]);

        const jobId = (await requestEstimate(lib.videoId)).body.jobId as string;
        const d = await libraryDevice();
        const claimed = await next(d.token, ['estimate_level']);
        expect(claimed.body.jobId).toBe(jobId);
        const active = await prisma.segment.findMany({ where: { videoId: lib.videoId, retiredAt: null }, orderBy: { idx: 'asc' } });
        expect(active).toHaveLength(10);
        expect(claimed.body.payload.sentences).toEqual(active.map((s) => s.text));
        expect(claimed.body.payload.sentences[1]).toBe('Professor Whitman.');
        const sentenceWords = active.reduce((n, s) => n + (Array.isArray(s.words) ? s.words.length : s.wordTo - s.wordFrom + 1), 0);
        const retired = await prisma.segment.findUniqueOrThrow({ where: { id: retiredId } });
        expect(sentenceWords).toBe(active.reduce((n, s) => n + s.wordTo - s.wordFrom + 1, 0) - (retired.wordTo - retired.wordFrom + 1) + 2);
        expect(claimed.body.payload.metrics.meanWords).toBe(Math.round((sentenceWords / 10) * 10) / 10);

        // "Oxford" is only in the retired sentence now: removed from the hard words
        const done = await result(d.token, jobId, { levelEstimate: estimate({ level: 'B2', hardWords: ['Whitman', 'Oxford'] }) });
        expect(done.status).toBe(204);
        const video = await prisma.video.findUniqueOrThrow({ where: { id: lib.videoId } });
        expect(video.levelEstimate).toMatchObject({ level: 'B2', hardWords: ['Whitman'] });
      });

      it('estimate_level result: an invalid estimate is dropped, the job is done, the old estimate stays', async () => {
        const libraryId = await libraryAccountIdForTest();
        const lib = await seedFixtureLesson(prisma, libraryId);
        await prisma.video.update({ where: { id: lib.videoId }, data: { origin: 'admin_link' } });
        const jobId = (await requestEstimate(lib.videoId)).body.jobId as string;
        const d = await libraryDevice();
        expect((await next(d.token, ['estimate_level'])).body.jobId).toBe(jobId);
        const done = await result(d.token, jobId, { levelEstimate: estimate({ level: 'D1' }) });
        expect(done.status).toBe(204);
        expect((await prisma.job.findUniqueOrThrow({ where: { id: jobId } })).status).toBe('done');
        expect((await prisma.video.findUniqueOrThrow({ where: { id: lib.videoId } })).levelEstimate).toBeNull();
        // another body shape is rejected (422) like any invalid result
        const jobId2 = (await requestEstimate(lib.videoId)).body.jobId as string;
        expect((await next(d.token, ['estimate_level'])).body.jobId).toBe(jobId2);
        const bad = await result(d.token, jobId2, { levelEstimate: estimate(), extra: 1 });
        expect(bad.status).toBe(422);
      });

      it('409 not_ready for a lesson that is not ready; 404 for a learner lesson', async () => {
        const libraryId = await libraryAccountIdForTest();
        const lib = await seedFixtureLesson(prisma, libraryId);
        await prisma.video.update({ where: { id: lib.videoId }, data: { status: 'processing', origin: 'admin_link' } });
        const res = await requestEstimate(lib.videoId);
        expect(res.status).toBe(409);
        expectMatchesContract(res, 'POST', '/admin/library/{id}/estimate-level');
        expect(res.body.code).toBe('not_ready');
        const learner = await createUser('learner@example.com');
        const own = await seedFixtureLesson(prisma, learner.id);
        expect((await requestEstimate(own.videoId)).status).toBe(404);
        expect(await prisma.job.count({ where: { type: 'estimate_level' } })).toBe(0);
      });

      it('learners see only the confirmed level of a library lesson, never the estimate; confirming keeps the estimate', async () => {
        const libraryId = await libraryAccountIdForTest();
        const lib = await seedFixtureLesson(prisma, libraryId);
        const stored = { ...estimate({ level: 'B2' }), createdAt: new Date().toISOString() };
        await prisma.video.update({ where: { id: lib.videoId }, data: { origin: 'admin_link', levelEstimate: stored } });
        const learner = await loginAs(app, 'learner@example.com');
        await prisma.user.update({ where: { id: learner.userId }, data: { libraryAccess: true } });
        const seen = async () => {
          const list = await http().get('/api/videos').set('Authorization', `Bearer ${learner.accessToken}`);
          expectMatchesContract(list, 'GET', '/videos');
          return list.body.find((v: { id: string }) => v.id === lib.videoId);
        };
        expect(await seen()).toMatchObject({ origin: 'library', level: null, levelEstimate: null });

        // the admin confirms another level (the info save sets cefr_level only)
        await prisma.video.update({ where: { id: lib.videoId }, data: { cefrLevel: 'B1' } });
        expect(await seen()).toMatchObject({ origin: 'library', level: 'B1', levelEstimate: null });
        const video = await prisma.video.findUniqueOrThrow({ where: { id: lib.videoId } });
        expect(video).toMatchObject({ cefrLevel: 'B1', levelEstimate: expect.objectContaining({ level: 'B2' }) });
      });
    });
  });

  describe('with settings from configuration', () => {
    beforeAll(async () => {
      app = await createTestApp({
        LEVEL_ESTIMATE_ENABLED: 'false',
        LEVEL_ESTIMATE_RUNS: '3',
        LEVEL_ESTIMATE_MAX_WORDS: '2000',
        LESSON_DAILY_QUOTA_DEFAULT: '10',
      });
    });
    afterAll(async () => {
      await app.close();
      await disconnectTestPrisma();
    });
    beforeEach(async () => {
      await truncateAll();
    });

    it('payload levelEstimate follows LEVEL_ESTIMATE_*', async () => {
      const { job } = await learnerJob();
      expect(job.payload.levelEstimate).toEqual({ enabled: false, runs: 3, maxWords: 2000 });
    });
  });
});
