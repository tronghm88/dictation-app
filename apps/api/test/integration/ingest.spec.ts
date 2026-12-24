import { type INestApplication, Logger } from '@nestjs/common';
import request from 'supertest';
import { SERVER_DEFAULTS } from '../../src/common/config/config';
import { sampleResult } from './sample-result';
import { createDeviceToken, createTestApp, disconnectTestPrisma, loginAs, testPrisma, truncateAll } from './setup';

// T035 (US1): ingest API used by the worker (contracts/ingest-api.md, research R6, Principle VI).

interface Learner {
  userId: string;
  accessToken: string;
}

describe('ingest API (US1)', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());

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

  const ingest = (token: string, path: string, body: unknown) =>
    http()
      .post(`/api/ingest${path}`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Ingest-Contract', '1')
      .send(body as object);
  const next = (token: string, body: unknown = { types: ['transcribe'] }) => ingest(token, '/jobs/next', body);
  const result = (token: string, jobId: string, body: unknown = sampleResult()) =>
    ingest(token, `/jobs/${jobId}/result`, body);
  const fail = (token: string, jobId: string, body: unknown) => ingest(token, `/jobs/${jobId}/fail`, body);

  async function addVideo(learner: Learner, youtubeId = 'dQw4w9WgXcQ'): Promise<string> {
    const res = await http()
      .post('/api/videos')
      .set('Authorization', `Bearer ${learner.accessToken}`)
      .send({ url: `https://youtu.be/${youtubeId}` });
    expect(res.status).toBe(201);
    return res.body.id as string;
  }

  async function setup() {
    const learner = await loginAs(app);
    const device = await createDeviceToken(learner.userId);
    const videoId = await addVideo(learner);
    return { learner, device, videoId };
  }

  async function claim(token: string): Promise<string> {
    const res = await next(token);
    expect(res.status).toBe(200);
    return res.body.jobId as string;
  }

  describe('POST /jobs/next', () => {
    it('204 when there is no queued job', async () => {
      const learner = await loginAs(app);
      const { token } = await createDeviceToken(learner.userId);
      const res = await next(token);
      expect(res.status).toBe(204);
      expect(res.text).toBe('');
    });

    it('claims the oldest queued job: envelope, processing, device, attempt 1, video processing', async () => {
      const { learner, device, videoId } = await setup();
      const second = await addVideo(learner, 'bbbbbbbbbbb');

      const res = await next(device.token);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        jobId: expect.any(String),
        type: 'transcribe',
        attempt: 1,
        payload: {
          youtubeId: 'dQw4w9WgXcQ',
          config: { segmentation: SERVER_DEFAULTS.segmentation, asr: SERVER_DEFAULTS.asr },
          // spec 004 research R9: YOUTUBE_MAX_DURATION_MIN (default 30) for a learner job
          limits: { maxDurationS: 30 * 60 },
          // spec 004 research R12, R15: LEVEL_ESTIMATE_* defaults
          levelEstimate: { enabled: true, runs: 1, maxWords: 6000 },
          // spec 007: QUIZ_* defaults (off)
          quiz: expect.objectContaining({ enabled: false }),
        },
      });

      const job = await testPrisma().job.findUniqueOrThrow({ where: { id: res.body.jobId } });
      expect(job).toMatchObject({ status: 'processing', attempts: 1, deviceId: device.deviceId, refId: videoId });
      expect(job.lockedAt).toBeInstanceOf(Date);
      expect((await testPrisma().video.findUniqueOrThrow({ where: { id: videoId } })).status).toBe('processing');
      expect((await testPrisma().video.findUniqueOrThrow({ where: { id: second } })).status).toBe('queued');
    });

    it('a repeated call from the device that holds a running job returns the same job (worker HTTP retry)', async () => {
      const { learner, device } = await setup();
      await addVideo(learner, 'bbbbbbbbbbb');

      const first = await next(device.token);
      const again = await next(device.token);
      expect(again.status).toBe(200);
      expect(again.body).toEqual(first.body);
      const jobs = await testPrisma().job.findMany({ orderBy: { createdAt: 'asc' } });
      expect(jobs.map((j) => [j.status, j.attempts])).toEqual([
        ['processing', 1],
        ['queued', 0],
      ]);
    });

    it('only claims jobs of the device owner', async () => {
      const owner = await loginAs(app);
      await addVideo(owner);
      const other = await loginAs(app, 'other@example.com');
      const { token } = await createDeviceToken(other.userId, 'Other Mac');
      expect((await next(token)).status).toBe(204);
      expect((await testPrisma().job.findFirstOrThrow()).status).toBe('queued');
    });

    it('uses FOR UPDATE SKIP LOCKED: a row locked by another transaction is skipped, not waited for', async () => {
      const { learner, device } = await setup();
      const secondVideo = await addVideo(learner, 'bbbbbbbbbbb');
      const firstJob = await testPrisma().job.findFirstOrThrow({ orderBy: { createdAt: 'asc' } });

      const claimed = await testPrisma().$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM jobs WHERE id = ${firstJob.id}::uuid FOR UPDATE`;
          const res = await next(device.token);
          return res.body as { jobId: string; payload: { youtubeId: string } };
        },
        { timeout: 20_000 },
      );
      const job = await testPrisma().job.findUniqueOrThrow({ where: { id: claimed.jobId } });
      expect(job.refId).toBe(secondVideo);
      expect(claimed.payload.youtubeId).toBe('bbbbbbbbbbb');
    });

    it('parallel claims from two devices never get the same job', async () => {
      const { learner, device } = await setup();
      await addVideo(learner, 'bbbbbbbbbbb');
      const second = await createDeviceToken(learner.userId, 'Laptop');

      const [a, b] = await Promise.all([next(device.token), next(second.token)]);
      expect(a.status).toBe(200);
      expect(b.status).toBe(200);
      expect(a.body.jobId).not.toBe(b.body.jobId);
    });

    it.each([
      ['unknown job type', { types: ['report'] }],
      ['empty types', { types: [] }],
      ['unknown field', { types: ['transcribe'], extra: 1 }],
      ['missing types', {}],
    ])('422 problem on schema error: %s', async (_name, body) => {
      const { device } = await setup();
      const res = await next(device.token, body);
      expect(res.status).toBe(422);
      expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
      expect((await testPrisma().job.findFirstOrThrow()).status).toBe('queued');
    });

    it('401 for a learner JWT instead of a device token', async () => {
      const { learner } = await setup();
      expect((await next(learner.accessToken)).status).toBe(401);
    });
  });

  describe('POST /jobs/{id}/result', () => {
    it('stores words, segments, translations, vocabulary; video ready; job done', async () => {
      const { device, videoId } = await setup();
      const jobId = await claim(device.token);

      const res = await result(device.token, jobId);
      expect(res.status).toBe(204);

      const job = await testPrisma().job.findUniqueOrThrow({ where: { id: jobId } });
      expect(job.status).toBe('done');
      const video = await testPrisma().video.findUniqueOrThrow({ where: { id: videoId } });
      expect(video).toMatchObject({
        status: 'ready',
        lastError: null,
        title: 'A short talk',
        durationS: 3.5,
        pipelineVersion: '1.0.0',
      });

      const words = await testPrisma().videoWords.findUniqueOrThrow({ where: { videoId } });
      expect(words.data).toEqual(sampleResult().words);

      const segments = await testPrisma().segment.findMany({ where: { videoId }, orderBy: { idx: 'asc' } });
      expect(segments).toHaveLength(2);
      expect(segments[0]).toMatchObject({
        idx: 0,
        start: 0,
        end: 0.9,
        text: 'Hello world',
        editedText: null,
        translationVi: 'Xin chào thế giới',
        wordFrom: 0,
        wordTo: 1,
        speechRate: 2.2,
        lowConfidenceWordIdx: [1],
        properNouns: [],
      });
      expect(segments[1]).toMatchObject({ idx: 1, translationVi: null, lowConfidenceWordIdx: [], properNouns: [] });

      const vocab = await testPrisma().$queryRaw<Array<{ segment_id: string; text: string; lo: number; hi: number; cefr: string }>>`
        SELECT segment_id::text, text, lower(word_range) AS lo, upper(word_range) AS hi, cefr::text
        FROM vocab_items`;
      expect(vocab).toEqual([{ segment_id: segments[0]!.id, text: 'world', lo: 1, hi: 2, cefr: 'A1' }]);
    });

    it('accepts an empty vocabItems list', async () => {
      const { device, videoId } = await setup();
      const jobId = await claim(device.token);
      expect((await result(device.token, jobId, sampleResult({ vocabItems: [] }))).status).toBe(204);
      expect((await testPrisma().video.findUniqueOrThrow({ where: { id: videoId } })).status).toBe('ready');
      expect(await testPrisma().segment.count()).toBe(2);
      expect(await testPrisma().vocabItem.count()).toBe(0);
    });

    it('the same result twice: 204 both times and no duplicates', async () => {
      const { device } = await setup();
      const jobId = await claim(device.token);
      expect((await result(device.token, jobId)).status).toBe(204);
      expect((await result(device.token, jobId)).status).toBe(204);

      expect(await testPrisma().videoWords.count()).toBe(1);
      expect(await testPrisma().segment.count()).toBe(2);
      expect(await testPrisma().vocabItem.count()).toBe(1);
      expect((await testPrisma().job.findUniqueOrThrow({ where: { id: jobId } })).status).toBe('done');
    });

    it('re-processing the same video replaces content without duplicates and keeps matching edited_text', async () => {
      const { device, videoId } = await setup();
      const jobId = await claim(device.token);
      await result(device.token, jobId);
      const before = await testPrisma().segment.findMany({ where: { videoId }, orderBy: { idx: 'asc' } });
      await testPrisma().segment.update({ where: { id: before[0]!.id }, data: { editedText: 'Hello, world!' } });
      await testPrisma().segment.update({ where: { id: before[1]!.id }, data: { editedText: 'Good morning!' } });

      // the job runs again (for example the reaper re-queued it while the first result was late)
      await testPrisma().job.update({ where: { id: jobId }, data: { status: 'queued', lockedAt: null } });
      const again = await claim(device.token);
      expect(again).toBe(jobId);
      const changed = sampleResult();
      changed.segments[1]!.text = 'Good evening';
      expect((await result(device.token, jobId, changed)).status).toBe(204);

      const after = await testPrisma().segment.findMany({ where: { videoId }, orderBy: { idx: 'asc' } });
      expect(after).toHaveLength(2);
      expect(after[0]).toMatchObject({ id: before[0]!.id, text: 'Hello world', editedText: 'Hello, world!' });
      expect(after[1]).toMatchObject({ idx: 1, text: 'Good evening', editedText: null });
      expect(await testPrisma().vocabItem.count()).toBe(1);
      expect(await testPrisma().videoWords.count()).toBe(1);
      expect(await testPrisma().video.count()).toBe(1);
    });

    it('removes segments that are no longer in the new result', async () => {
      const { device, videoId } = await setup();
      const jobId = await claim(device.token);
      await result(device.token, jobId);
      await testPrisma().job.update({ where: { id: jobId }, data: { status: 'queued', lockedAt: null } });
      await claim(device.token);
      const shorter = sampleResult();
      shorter.segments = [shorter.segments[0]!];
      expect((await result(device.token, jobId, shorter)).status).toBe(204);
      expect(await testPrisma().segment.count({ where: { videoId } })).toBe(1);
    });

    it('a re-run never touches the sentences, vocabulary or words of a lesson changed by the editor (spec 005 R3)', async () => {
      const { device, videoId } = await setup();
      const jobId = await claim(device.token);
      await result(device.token, jobId);
      // the lesson editor saved a timeline: sentence 1 was replaced by a new row
      const prisma = testPrisma();
      const old = await prisma.segment.findFirstOrThrow({ where: { videoId, idx: 1 } });
      await prisma.segment.update({ where: { id: old.id }, data: { retiredAt: new Date() } });
      await prisma.segment.create({
        data: {
          ...old,
          id: '01a28cd4-0000-7000-8000-000000000001',
          text: 'Good morning everyone',
          lowConfidenceWordIdx: [],
          properNouns: [],
          retiredAt: null,
          timelineVersion: 1,
          words: [{ w: 'Good', start: 1.2, end: 1.5, score: 0.9 }],
        },
      });
      await prisma.video.update({ where: { id: videoId }, data: { timelineVersion: 1 } });
      const segmentsBefore = await prisma.segment.findMany({ where: { videoId }, orderBy: [{ idx: 'asc' }, { id: 'asc' }] });
      const vocabBefore = await prisma.vocabItem.findMany({ orderBy: { id: 'asc' } });
      const wordsBefore = (await prisma.videoWords.findUniqueOrThrow({ where: { videoId } })).data;
      const warn = jest.spyOn(Logger.prototype, 'warn');

      // the job runs again with another result
      await prisma.job.update({ where: { id: jobId }, data: { status: 'queued', lockedAt: null } });
      await claim(device.token);
      const changed = sampleResult({ title: 'A new title' });
      changed.segments = [changed.segments[0]!];
      changed.segments[0]!.text = 'Hello there';
      changed.words[1]!.w = 'there';
      changed.vocabItems = [];
      expect((await result(device.token, jobId, changed)).status).toBe(204);

      expect(await prisma.segment.findMany({ where: { videoId }, orderBy: [{ idx: 'asc' }, { id: 'asc' }] })).toEqual(
        segmentsBefore,
      );
      expect(await prisma.vocabItem.findMany({ orderBy: { id: 'asc' } })).toEqual(vocabBefore);
      // the raw words stay too: unedited sentences find theirs by word_from/word_to; the title is updated
      const words = await prisma.videoWords.findUniqueOrThrow({ where: { videoId } });
      expect(words.data).toEqual(wordsBefore);
      expect((words.data as Array<{ w: string }>).map((w) => w.w)).toEqual(['Hello', 'world', 'Good', 'morning']);
      expect((await prisma.video.findUniqueOrThrow({ where: { id: videoId } })).title).toBe('A new title');
      // a warning names the lesson id only (no transcript text)
      const messages = warn.mock.calls.map((c) => String(c[0]));
      expect(messages.some((m) => m.includes(videoId) && /timeline/i.test(m))).toBe(true);
      expect(messages.join(' ')).not.toContain('Hello there');
      warn.mockRestore();
    });

    it('409 for a job held by another device of the same learner', async () => {
      const { learner, device } = await setup();
      const jobId = await claim(device.token);
      const laptop = await createDeviceToken(learner.userId, 'Laptop');

      const res = await result(laptop.token, jobId);
      expect(res.status).toBe(409);
      expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
      expect((await testPrisma().job.findUniqueOrThrow({ where: { id: jobId } })).status).toBe('processing');
      expect(await testPrisma().segment.count()).toBe(0);
    });

    it('409 for a job that is not processing (re-queued by the reaper)', async () => {
      const { device } = await setup();
      const jobId = await claim(device.token);
      await testPrisma().job.update({ where: { id: jobId }, data: { status: 'queued', lockedAt: null } });
      expect((await result(device.token, jobId)).status).toBe(409);
      expect(await testPrisma().segment.count()).toBe(0);
    });

    it('404 for a job of another learner or an unknown id', async () => {
      const { device } = await setup();
      const jobId = await claim(device.token);
      const other = await loginAs(app, 'other@example.com');
      const otherDevice = await createDeviceToken(other.userId, 'Other');
      expect((await result(otherDevice.token, jobId)).status).toBe(404);
      expect((await result(device.token, '01936f6e-7a10-7000-8000-000000000001')).status).toBe(404);
      expect((await result(device.token, 'not-a-uuid')).status).toBe(404);
    });

    it('422 on a schema error: job goes back to queued with the error, video shows it', async () => {
      const { device, videoId } = await setup();
      const jobId = await claim(device.token);
      const res = await result(device.token, jobId, { ...sampleResult(), unexpected: true });
      expect(res.status).toBe(422);
      expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
      expect(Array.isArray(res.body.errors)).toBe(true);

      const job = await testPrisma().job.findUniqueOrThrow({ where: { id: jobId } });
      expect(job).toMatchObject({ status: 'queued', attempts: 1, lockedAt: null });
      expect(job.error).toMatch(/result/i);
      const video = await testPrisma().video.findUniqueOrThrow({ where: { id: videoId } });
      expect(video.status).toBe('queued');
      expect(video.lastError).toBe(job.error);
      expect(await testPrisma().segment.count()).toBe(0);
    });

    it('422 on the last attempt marks the job and the video failed', async () => {
      const { device, videoId } = await setup();
      const jobId = await claim(device.token);
      await testPrisma().job.update({ where: { id: jobId }, data: { attempts: SERVER_DEFAULTS.jobs.maxAttempts } });
      expect((await result(device.token, jobId, { ...sampleResult(), segments: [] })).status).toBe(422);
      expect((await testPrisma().job.findUniqueOrThrow({ where: { id: jobId } })).status).toBe('failed');
      expect((await testPrisma().video.findUniqueOrThrow({ where: { id: videoId } })).status).toBe('failed');
    });

    it.each([
      ['segment end after the video end', (r: ReturnType<typeof sampleResult>) => (r.segments[1]!.end = 9)],
      ['segment start not before end', (r: ReturnType<typeof sampleResult>) => (r.segments[0]!.start = 0.9)],
      ['segment word index outside words', (r: ReturnType<typeof sampleResult>) => (r.segments[1]!.wordTo = 4)],
      ['segment wordFrom after wordTo', (r: ReturnType<typeof sampleResult>) => (r.segments[1]!.wordFrom = 3, r.segments[1]!.wordTo = 2)],
      ['duplicate segment idx', (r: ReturnType<typeof sampleResult>) => (r.segments[1]!.idx = 0)],
    ])('422 on a validation error: %s', async (_name, mutate) => {
      const { device } = await setup();
      const jobId = await claim(device.token);
      const body = sampleResult();
      mutate(body);
      expect((await result(device.token, jobId, body)).status).toBe(422);
      expect((await testPrisma().job.findUniqueOrThrow({ where: { id: jobId } })).status).toBe('queued');
      expect(await testPrisma().segment.count()).toBe(0);
    });

    it('drops vocabulary items that point to a missing segment (stores the rest)', async () => {
      const { device } = await setup();
      const jobId = await claim(device.token);
      const body = sampleResult();
      body.vocabItems.push({ ...body.vocabItems[0]!, segmentIdx: 7 });
      expect((await result(device.token, jobId, body)).status).toBe(204);
      expect(await testPrisma().vocabItem.count()).toBe(1);
    });

    it('413 problem for a body over 5 MB', async () => {
      const { device } = await setup();
      const jobId = await claim(device.token);
      const big = sampleResult({ title: 'x'.repeat(5 * 1024 * 1024 + 10) });
      const res = await result(device.token, jobId, big);
      expect(res.status).toBe(413);
      expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    });
  });

  describe('POST /jobs/{id}/fail', () => {
    it('retryable: job back to queued with the error; video queued with lastError; next claim is attempt 2', async () => {
      const { device, videoId } = await setup();
      const jobId = await claim(device.token);

      const res = await fail(device.token, jobId, { error: 'Network timeout while downloading', retryable: true });
      expect(res.status).toBe(204);
      const job = await testPrisma().job.findUniqueOrThrow({ where: { id: jobId } });
      expect(job).toMatchObject({ status: 'queued', attempts: 1, error: 'Network timeout while downloading', lockedAt: null });
      expect(await testPrisma().video.findUniqueOrThrow({ where: { id: videoId } })).toMatchObject({
        status: 'queued',
        lastError: 'Network timeout while downloading',
      });

      const again = await next(device.token);
      expect(again.body).toMatchObject({ jobId, attempt: 2 });
    });

    it('the same fail twice does not count the attempt twice', async () => {
      const { device } = await setup();
      const jobId = await claim(device.token);
      const body = { error: 'Network timeout', retryable: true };
      expect((await fail(device.token, jobId, body)).status).toBe(204);
      expect((await fail(device.token, jobId, body)).status).toBe(204);
      expect(await testPrisma().job.findUniqueOrThrow({ where: { id: jobId } })).toMatchObject({ status: 'queued', attempts: 1 });
    });

    it('non-retryable: job and video failed at once with the reason', async () => {
      const { device, videoId } = await setup();
      const jobId = await claim(device.token);
      const reason = 'Video is private or cannot be embedded';
      expect((await fail(device.token, jobId, { error: reason, retryable: false })).status).toBe(204);
      expect(await testPrisma().job.findUniqueOrThrow({ where: { id: jobId } })).toMatchObject({ status: 'failed', error: reason });
      expect(await testPrisma().video.findUniqueOrThrow({ where: { id: videoId } })).toMatchObject({
        status: 'failed',
        lastError: reason,
      });
      expect((await next(device.token)).status).toBe(204);
    });

    it('retryable on the last attempt: job and video failed', async () => {
      const { device, videoId } = await setup();
      const jobId = await claim(device.token);
      await testPrisma().job.update({ where: { id: jobId }, data: { attempts: SERVER_DEFAULTS.jobs.maxAttempts } });
      expect((await fail(device.token, jobId, { error: 'Timeout', retryable: true })).status).toBe(204);
      expect((await testPrisma().job.findUniqueOrThrow({ where: { id: jobId } })).status).toBe('failed');
      expect((await testPrisma().video.findUniqueOrThrow({ where: { id: videoId } })).status).toBe('failed');
    });

    it('409 for a job held by another device; 409 after the job is done', async () => {
      const { learner, device } = await setup();
      const jobId = await claim(device.token);
      const laptop = await createDeviceToken(learner.userId, 'Laptop');
      expect((await fail(laptop.token, jobId, { error: 'x', retryable: true })).status).toBe(409);
      expect((await testPrisma().job.findUniqueOrThrow({ where: { id: jobId } })).status).toBe('processing');

      await result(device.token, jobId);
      expect((await fail(device.token, jobId, { error: 'x', retryable: true })).status).toBe(409);
      expect((await testPrisma().job.findUniqueOrThrow({ where: { id: jobId } })).status).toBe('done');
    });

    it('worker_stopped (spec 006 T025): job back to queued, the attempt is not counted, 204; repeating is a no-op', async () => {
      const { device, videoId } = await setup();
      const jobId = await claim(device.token);
      await testPrisma().job.update({ where: { id: jobId }, data: { stage: 'transcribing' } });
      const body = { error: 'The worker was stopped', retryable: true, code: 'worker_stopped' };
      const res = await fail(device.token, jobId, body);
      expect(res.status).toBe(204);
      expect(await testPrisma().job.findUniqueOrThrow({ where: { id: jobId } })).toMatchObject({
        status: 'queued',
        attempts: 0,
        stage: null,
        lockedAt: null,
        errorCode: 'worker_stopped',
      });
      expect((await testPrisma().video.findUniqueOrThrow({ where: { id: videoId } })).status).toBe('queued');
      expect((await fail(device.token, jobId, body)).status).toBe(204);
      expect((await testPrisma().job.findUniqueOrThrow({ where: { id: jobId } })).attempts).toBe(0);
      expect((await next(device.token)).body).toMatchObject({ jobId, attempt: 1 });
    });

    it('worker_stopped on the last attempt still goes back to the queue (it is not a failure)', async () => {
      const { device } = await setup();
      const jobId = await claim(device.token);
      await testPrisma().job.update({ where: { id: jobId }, data: { attempts: SERVER_DEFAULTS.jobs.maxAttempts } });
      const res = await fail(device.token, jobId, { error: 'stopped', retryable: true, code: 'worker_stopped' });
      expect(res.status).toBe(204);
      expect(await testPrisma().job.findUniqueOrThrow({ where: { id: jobId } })).toMatchObject({
        status: 'queued',
        attempts: SERVER_DEFAULTS.jobs.maxAttempts - 1,
      });
    });

    it.each([
      ['missing retryable', { error: 'x' }],
      ['empty error', { error: '', retryable: true }],
      ['too long error', { error: 'x'.repeat(2001), retryable: true }],
      ['unknown field', { error: 'x', retryable: true, stack: 'trace' }],
    ])('422 on schema error: %s', async (_name, body) => {
      const { device } = await setup();
      const jobId = await claim(device.token);
      const res = await fail(device.token, jobId, body);
      expect(res.status).toBe(422);
      expect((await testPrisma().job.findUniqueOrThrow({ where: { id: jobId } })).status).toBe('processing');
    });
  });
});

describe('ingest API rate limit per device', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createTestApp({ INGEST_RATE_LIMIT_MAX: '3', INGEST_RATE_LIMIT_WINDOW_S: '60', LESSON_DAILY_QUOTA_DEFAULT: '100' });
  });
  afterAll(async () => {
    await app.close();
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    await truncateAll();
  });

  it('answers 429 with Retry-After after the limit, counted per device', async () => {
    const learner = await loginAs(app);
    const a = await createDeviceToken(learner.userId, 'A');
    const b = await createDeviceToken(learner.userId, 'B');
    const call = (token: string) =>
      request(app.getHttpServer())
        .post('/api/ingest/jobs/next')
        .set('Authorization', `Bearer ${token}`)
        .set('X-Ingest-Contract', '1')
        .send({ types: ['transcribe'] });

    for (let i = 0; i < 3; i++) expect((await call(a.token)).status).toBe(204);
    const limited = await call(a.token);
    expect(limited.status).toBe(429);
    expect(limited.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    expect((await call(b.token)).status).toBe(204);
  });
});
