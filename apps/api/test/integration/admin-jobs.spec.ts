import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { quotaDayDate } from '../../src/common/time/quota-day';
import { expectMatchesContract } from '../contract/openapi-validator';
import { createCategory, libraryDevice, seedImport, ytId } from './playlist-fixture';
import {
  adminLogin,
  createAdmin,
  createTestApp,
  createUser,
  disconnectTestPrisma,
  libraryAccountIdForTest,
  testPrisma,
  truncateAll,
} from './setup';

const MIN = 60_000;

/**
 * Fast change 20261225-073446 (specs/fast/20261225-073446-admin-job-queue-page): `GET /admin/jobs`,
 * the admin's read-only view of the worker queue. WORKER_DAILY_JOB_CAP is the default (50).
 */
describe('GET /admin/jobs (fast 20261225-073446)', () => {
  let app: INestApplication;
  let cookie: string;
  let libraryId: string;
  const prisma = testPrisma();
  const jobs = () => request(app.getHttpServer()).get('/api/admin/jobs').set('Cookie', cookie);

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
    libraryId = await libraryAccountIdForTest();
  });

  /** A job created `minutesAgo` minutes ago. */
  async function job(data: {
    userId: string;
    type: 'transcribe' | 'transcribe_audio' | 'create_quiz' | 'list_youtube_source';
    refId?: string;
    status?: 'queued' | 'processing' | 'done' | 'failed';
    minutesAgo: number;
    deviceId?: string;
    stage?: string;
    playlistItemId?: string;
    error?: string;
  }): Promise<string> {
    const id = uuidv7();
    const { minutesAgo, ...rest } = data;
    await prisma.job.create({
      data: {
        id,
        refId: uuidv7(),
        status: 'queued',
        ...rest,
        createdAt: new Date(Date.now() - minutesAgo * MIN),
        ...(rest.status === 'processing' ? { lockedAt: new Date(Date.now() - 2 * MIN), attempts: 1 } : {}),
      },
    });
    return id;
  }

  async function libraryVideo(title: string | null, youtubeId = 'dQw4w9WgXcQ'): Promise<string> {
    const id = uuidv7();
    await prisma.video.create({ data: { id, userId: libraryId, origin: 'admin_link', youtubeId, title } });
    return id;
  }

  it('is empty when nothing is queued or processing; done and failed jobs are not listed', async () => {
    await job({ userId: libraryId, type: 'transcribe', status: 'done', minutesAgo: 5 });
    await job({ userId: libraryId, type: 'transcribe', status: 'failed', minutesAgo: 4 });
    const res = await jobs();
    expect(res.status).toBe(200);
    expectMatchesContract(res, 'GET', '/admin/jobs');
    expect(res.body).toEqual({ processing: [], queued: [], queuedTotal: 0, today: { claimed: 0, cap: 50 } });
  });

  it('lists the processing job with its device and stage, then the queue in claim order', async () => {
    const d = await libraryDevice(prisma);
    await prisma.device.update({ where: { id: d.deviceId }, data: { name: 'Mac mini' } });
    const quizVideo = await libraryVideo('Coffee and climate');
    const running = await job({
      userId: libraryId,
      type: 'create_quiz',
      refId: quizVideo,
      status: 'processing',
      deviceId: d.deviceId,
      stage: 'writing_quiz',
      minutesAgo: 30,
    });
    const quiz = await job({ userId: libraryId, type: 'create_quiz', refId: quizVideo, minutesAgo: 20 });
    const categoryId = await createCategory(prisma, 'Business');
    const { importId, itemIds } = await seedImport(prisma, {
      categoryId,
      state: 'listing',
      title: 'Morning news',
      items: [{ youtubeId: ytId('a', 1), state: 'processing' }],
    });
    // a playlist video created before the listing job still comes after every single job
    const playlistVideo = await job({
      userId: libraryId,
      type: 'transcribe',
      refId: await libraryVideo(null, ytId('a', 1)),
      playlistItemId: itemIds[0],
      minutesAgo: 15,
    });
    const listing = await job({ userId: libraryId, type: 'list_youtube_source', refId: importId, minutesAgo: 10 });

    const res = await jobs();
    expect(res.status).toBe(200);
    expectMatchesContract(res, 'GET', '/admin/jobs');
    expect(res.body.processing).toEqual([
      expect.objectContaining({
        id: running,
        type: 'create_quiz',
        owner: 'library',
        title: 'Coffee and climate',
        stage: 'writing_quiz',
        deviceName: 'Mac mini',
        attempts: 1,
        playlist: false,
      }),
    ]);
    expect(res.body.processing[0].lockedAt).toEqual(expect.any(String));
    expect(res.body.queued.map((j: { id: string }) => j.id)).toEqual([quiz, listing, playlistVideo]);
    expect(res.body.queued[1]).toEqual(
      expect.objectContaining({ type: 'list_youtube_source', title: 'Morning news', deviceName: null, lockedAt: null }),
    );
    // no title yet: the YouTube id stands in
    expect(res.body.queued[2]).toEqual(expect.objectContaining({ title: ytId('a', 1), playlist: true }));
    expect(res.body.queuedTotal).toBe(3);
  });

  it('a learner job has no title, error or account in the response', async () => {
    const learner = await createUser('learner@example.com');
    const videoId = uuidv7();
    await prisma.video.create({ data: { id: videoId, userId: learner.id, source: 'audio', audioSha256: 'a'.repeat(64), uploadKey: 'uploads/x', title: 'My private notes' } });
    await job({ userId: learner.id, type: 'transcribe_audio', refId: videoId, minutesAgo: 3, error: 'failed on My private notes', status: 'queued' });
    const res = await jobs();
    expectMatchesContract(res, 'GET', '/admin/jobs');
    expect(res.body.queued).toEqual([expect.objectContaining({ type: 'transcribe_audio', owner: 'learner', title: null })]);
    const text = JSON.stringify(res.body);
    expect(text).not.toContain('My private notes');
    expect(text).not.toContain(learner.id);
    expect(text).not.toContain('learner@example.com');
  });

  it('a job of a learner who is not active is not listed (the worker never gets it)', async () => {
    const blocked = await createUser('blocked@example.com', 'correct horse battery', 'disabled');
    await job({ userId: blocked.id, type: 'transcribe', minutesAgo: 3 });
    expect((await jobs()).body.queued).toEqual([]);
  });

  it('lists at most 100 queued jobs and gives the total', async () => {
    for (let i = 0; i < 120; i += 1) await job({ userId: libraryId, type: 'create_quiz', minutesAgo: 200 - i });
    const res = await jobs();
    expect(res.body.queued).toHaveLength(100);
    expect(res.body.queuedTotal).toBe(120);
  });

  it("gives today's claimed jobs and the cap", async () => {
    await prisma.workerDayCount.create({ data: { day: quotaDayDate(new Date(), 'Asia/Ho_Chi_Minh'), claimed: 18 } });
    const res = await jobs();
    expectMatchesContract(res, 'GET', '/admin/jobs');
    expect(res.body.today).toEqual({ claimed: 18, cap: 50 });
  });

  it('fast 20261225-121500: with WORKER_DAILY_JOB_CAP empty the cap is null', async () => {
    const noCap = await createTestApp({ WORKER_DAILY_JOB_CAP: '' });
    try {
      await prisma.workerDayCount.create({ data: { day: quotaDayDate(new Date(), 'Asia/Ho_Chi_Minh'), claimed: 18 } });
      const res = await request(noCap.getHttpServer()).get('/api/admin/jobs').set('Cookie', await adminLogin(noCap));
      expectMatchesContract(res, 'GET', '/admin/jobs');
      expect(res.body.today).toEqual({ claimed: 18, cap: null });
    } finally {
      await noCap.close();
    }
  });

  it('401 without an admin session', async () => {
    const res = await request(app.getHttpServer()).get('/api/admin/jobs');
    expect(res.status).toBe(401);
  });
});
