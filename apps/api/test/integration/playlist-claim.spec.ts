import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { quotaDayDate } from '../../src/common/time/quota-day';
import { JobsReaper } from '../../src/jobs/jobs-reaper';
import { createCategory, ingestClient, libraryDevice, seedImport, ytId } from './playlist-fixture';
import { sampleResult } from './sample-result';
import {
  TEST_ORIGIN,
  adminLogin,
  createAdmin,
  createTestApp,
  createUser,
  disconnectTestPrisma,
  libraryAccountIdForTest,
  testPrisma,
  truncateAll,
} from './setup';

const today = () => quotaDayDate(new Date(), 'Asia/Ho_Chi_Minh');

/**
 * Spec 006 T050, T051 (research R4, R5): playlist videos are made at claim time, only when no
 * single job is queued, under one daily budget, one import at a time; the item follows its job.
 */
describe('claim-time playlist scheduling (spec 006 US3)', () => {
  let app: INestApplication;
  const prisma = testPrisma();
  const ingest = () => ingestClient(app);
  let libraryId: string;
  let categoryId: string;

  const start = async (env: Record<string, string> = {}) => {
    app = await createTestApp({ PLAYLIST_DAILY_BUDGET: '10', WORKER_DAILY_JOB_CAP: '50', ...env });
  };
  afterEach(async () => {
    await app?.close();
  });
  afterAll(async () => {
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    await truncateAll();
    libraryId = await libraryAccountIdForTest();
    categoryId = await createCategory(prisma, 'Business');
  });

  let made = 0;
  /** A queued single library lesson + its transcribe job, `secondsAgo` old. */
  async function singleJob(youtubeId: string, secondsAgo = 100): Promise<string> {
    made += 1;
    const createdAt = new Date(Date.now() - secondsAgo * 1000 + made);
    const videoId = uuidv7();
    await prisma.video.create({ data: { id: videoId, userId: libraryId, youtubeId, status: 'queued', origin: 'admin_link', createdAt } });
    const jobId = uuidv7();
    await prisma.job.create({ data: { id: jobId, userId: libraryId, type: 'transcribe', refId: videoId, createdAt } });
    return jobId;
  }
  const running = (items: string[], extra: { confirmedAt?: Date } = {}) =>
    seedImport(prisma, {
      categoryId,
      state: 'running',
      confirmedAt: extra.confirmedAt ?? new Date(Date.now() - 60_000),
      items: items.map((youtubeId) => ({ youtubeId })),
    });
  const itemsOf = (importId: string) =>
    prisma.playlistImportItem.findMany({ where: { importId }, orderBy: { position: 'asc' } });
  const dayRow = () => prisma.workerDayCount.findUnique({ where: { day: today() } });

  describe('scheduling (T050)', () => {
    it('gives no playlist video to an older worker that does not ask for list_youtube_source', async () => {
      await start();
      const device = await libraryDevice(prisma);
      await running([ytId('p', 1)]);
      const res = await ingest().next(device.token, ['transcribe', 'transcribe_audio']);
      expect(res.status).toBe(204);
      expect(await prisma.job.count({ where: { playlistItemId: { not: null } } })).toBe(0);
    });

    it('makes no playlist job while a single job is queued', async () => {
      await start();
      const device = await libraryDevice(prisma);
      const { importId } = await running([ytId('p', 1)]);
      const single = await singleJob(ytId('s', 1));
      const first = await ingest().next(device.token);
      expect(first.body.jobId).toBe(single);
      expect(await prisma.job.count({ where: { playlistItemId: { not: null } } })).toBe(0);
      expect((await ingest().result(device.token, single, sampleResult())).status).toBe(204);
      const second = await ingest().next(device.token);
      expect(second.status).toBe(200);
      expect((await prisma.job.findUniqueOrThrow({ where: { id: second.body.jobId } })).playlistItemId).toBe((await itemsOf(importId))[0]!.id);
    });

    it('with an empty queue makes a transcribe envelope from the first waiting item and counts it twice', async () => {
      await start();
      const device = await libraryDevice(prisma);
      const { importId, itemIds } = await running([ytId('p', 1), ytId('p', 2)]);
      const res = await ingest().next(device.token);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ type: 'transcribe', attempt: 1, payload: { youtubeId: ytId('p', 1) } });
      expect(Object.keys(res.body.payload).sort()).toEqual(['config', 'levelEstimate', 'limits', 'quiz', 'youtubeId']);
      const job = await prisma.job.findUniqueOrThrow({ where: { id: res.body.jobId } });
      expect(job).toMatchObject({ userId: libraryId, type: 'transcribe', status: 'processing', deviceId: device.deviceId, attempts: 1, playlistItemId: itemIds[0] });
      const video = await prisma.video.findUniqueOrThrow({ where: { id: job.refId } });
      expect(video).toMatchObject({ userId: libraryId, youtubeId: ytId('p', 1), origin: 'admin_playlist', categoryId, status: 'processing' });
      const [first, second] = await itemsOf(importId);
      expect(first).toMatchObject({ state: 'processing', videoId: video.id });
      expect(first!.startedAt).not.toBeNull();
      expect(second!.state).toBe('waiting');
      expect(await dayRow()).toMatchObject({ claimed: 1, playlistClaimed: 1 });
      // the device holds it: asking again returns the same job, nothing new is made
      expect((await ingest().next(device.token)).body.jobId).toBe(job.id);
      expect(await prisma.job.count()).toBe(1);
      expect(await dayRow()).toMatchObject({ claimed: 1, playlistClaimed: 1 });
    });

    it('stops at PLAYLIST_DAILY_BUDGET (no cap header) while single jobs still run', async () => {
      await start({ PLAYLIST_DAILY_BUDGET: '2' });
      const device = await libraryDevice(prisma);
      await running([ytId('p', 1), ytId('p', 2), ytId('p', 3)]);
      for (let i = 0; i < 2; i += 1) {
        const res = await ingest().next(device.token);
        expect(res.status).toBe(200);
        expect((await ingest().result(device.token, res.body.jobId, sampleResult())).status).toBe(204);
      }
      const full = await ingest().next(device.token);
      expect(full.status).toBe(204);
      expect(full.headers['x-daily-cap-reached']).toBeUndefined();
      expect(await dayRow()).toMatchObject({ claimed: 2, playlistClaimed: 2 });
      const single = await singleJob(ytId('s', 1));
      expect((await ingest().next(device.token)).body.jobId).toBe(single);
    });

    it('stops at the api cap: 204 with the cap header, nothing made', async () => {
      await start({ WORKER_DAILY_JOB_CAP: '3', PLAYLIST_DAILY_BUDGET: '3' });
      const device = await libraryDevice(prisma);
      const { importId } = await running([ytId('p', 1)]);
      await prisma.workerDayCount.create({ data: { day: today(), claimed: 3, playlistClaimed: 0 } });
      const res = await ingest().next(device.token);
      expect(res.status).toBe(204);
      expect(res.headers['x-daily-cap-reached']).toBe('1');
      expect(await prisma.job.count()).toBe(0);
      expect(await prisma.video.count({ where: { userId: libraryId } })).toBe(0);
      expect((await itemsOf(importId))[0]!.state).toBe('waiting');
    });

    it('uses only the head import, in confirmed_at order; the head moves to running', async () => {
      await start();
      const device = await libraryDevice(prisma);
      const newer = await seedImport(prisma, { categoryId, state: 'queued', confirmedAt: new Date(Date.now() - 1000), items: [{ youtubeId: ytId('n', 1) }] });
      const older = await seedImport(prisma, { categoryId, state: 'queued', confirmedAt: new Date(Date.now() - 5000), items: [{ youtubeId: ytId('o', 1) }, { youtubeId: ytId('o', 2) }] });
      const res = await ingest().next(device.token);
      expect(res.body.payload.youtubeId).toBe(ytId('o', 1));
      expect((await prisma.playlistImport.findUniqueOrThrow({ where: { id: older.importId } })).state).toBe('running');
      expect((await prisma.playlistImport.findUniqueOrThrow({ where: { id: newer.importId } })).state).toBe('queued');
      await ingest().result(device.token, res.body.jobId, sampleResult());
      expect((await ingest().next(device.token)).body.payload.youtubeId).toBe(ytId('o', 2));
    });

    it('a paused head blocks later imports', async () => {
      await start();
      const device = await libraryDevice(prisma);
      await seedImport(prisma, { categoryId, state: 'paused', confirmedAt: new Date(Date.now() - 5000), items: [{ youtubeId: ytId('o', 1) }] });
      const later = await seedImport(prisma, { categoryId, state: 'queued', confirmedAt: new Date(Date.now() - 1000), items: [{ youtubeId: ytId('n', 1) }] });
      expect((await ingest().next(device.token)).status).toBe(204);
      expect((await prisma.playlistImport.findUniqueOrThrow({ where: { id: later.importId } })).state).toBe('queued');
      expect(await prisma.job.count()).toBe(0);
    });

    it('a queued playlist job for a retry waits behind single jobs, and counts in playlist_claimed again', async () => {
      await start();
      const device = await libraryDevice(prisma);
      const { importId } = await running([ytId('p', 1)]);
      const first = await ingest().next(device.token);
      await ingest().fail(device.token, first.body.jobId, { error: 'network', retryable: true, code: 'download_failed' });
      expect((await itemsOf(importId))[0]!.state).toBe('processing');
      const single = await singleJob(ytId('s', 1), 1);
      expect((await ingest().next(device.token)).body.jobId).toBe(single);
      await ingest().result(device.token, single, sampleResult());
      const retry = await ingest().next(device.token);
      expect(retry.body).toMatchObject({ jobId: first.body.jobId, attempt: 2 });
      expect(await dayRow()).toMatchObject({ claimed: 3, playlistClaimed: 2 });
    });

    it('a video added to the library after listing → left_out already_in_library, the next item is used', async () => {
      await start();
      const device = await libraryDevice(prisma);
      const { importId } = await running([ytId('p', 1), ytId('p', 2)]);
      await prisma.video.create({ data: { id: uuidv7(), userId: libraryId, youtubeId: ytId('p', 1), status: 'ready', origin: 'admin_link' } });
      const res = await ingest().next(device.token);
      expect(res.body.payload.youtubeId).toBe(ytId('p', 2));
      const items = await itemsOf(importId);
      expect(items.map((i) => [i.state, i.reasonCode])).toEqual([
        ['left_out', 'already_in_library'],
        ['processing', null],
      ]);
      expect(await dayRow()).toMatchObject({ playlistClaimed: 1 });
    });

    it('the import is done when no item is waiting or processing; the next import becomes running', async () => {
      await start();
      const device = await libraryDevice(prisma);
      const a = await running([ytId('a', 1)], { confirmedAt: new Date(Date.now() - 5000) });
      const b = await seedImport(prisma, { categoryId, state: 'queued', confirmedAt: new Date(Date.now() - 1000), items: [{ youtubeId: ytId('b', 1) }] });
      const res = await ingest().next(device.token);
      expect((await prisma.playlistImport.findUniqueOrThrow({ where: { id: a.importId } })).state).toBe('running');
      await ingest().result(device.token, res.body.jobId, sampleResult());
      const done = await prisma.playlistImport.findUniqueOrThrow({ where: { id: a.importId } });
      expect(done.state).toBe('done');
      expect(done.finishedAt).not.toBeNull();
      expect((await prisma.playlistImport.findUniqueOrThrow({ where: { id: b.importId } })).state).toBe('running');
      expect((await ingest().next(device.token)).body.payload.youtubeId).toBe(ytId('b', 1));
    });

    it('a head with nothing left to do is finished at claim time and the next import is used', async () => {
      await start();
      const device = await libraryDevice(prisma);
      const a = await seedImport(prisma, {
        categoryId,
        state: 'running',
        confirmedAt: new Date(Date.now() - 5000),
        items: [{ youtubeId: ytId('a', 1), state: 'left_out', reasonCode: 'live' }],
      });
      await seedImport(prisma, { categoryId, state: 'queued', confirmedAt: new Date(Date.now() - 1000), items: [{ youtubeId: ytId('b', 1) }] });
      const res = await ingest().next(device.token);
      expect(res.body.payload.youtubeId).toBe(ytId('b', 1));
      expect((await prisma.playlistImport.findUniqueOrThrow({ where: { id: a.importId } })).state).toBe('done');
    });

    it('a device that does not serve the library never gets playlist jobs (also a shared one)', async () => {
      await start({ SHARED_WORKER_ENABLED: 'true' });
      const { importId } = await running([ytId('p', 1)]);
      const plain = await libraryDevice(prisma, false);
      const owner = await createUser('shared@example.com');
      const shared = await libraryDevice(prisma, false);
      await prisma.device.update({ where: { id: shared.deviceId }, data: { isShared: true, userId: owner.id } });
      expect((await ingest().next(plain.token)).status).toBe(204);
      expect((await ingest().next(shared.token)).status).toBe(204);
      // a queued retry of a playlist job is not claimed by the shared device either
      const lib = await libraryDevice(prisma);
      const first = await ingest().next(lib.token);
      await ingest().fail(lib.token, first.body.jobId, { error: 'network', retryable: true });
      expect((await ingest().next(shared.token)).status).toBe(204);
      expect((await itemsOf(importId))[0]!.state).toBe('processing');
    });

    it('two parallel claims never pass the budget', async () => {
      await start({ PLAYLIST_DAILY_BUDGET: '1' });
      const a = await libraryDevice(prisma);
      const b = await libraryDevice(prisma);
      await running([ytId('p', 1), ytId('p', 2), ytId('p', 3)]);
      const [ra, rb] = await Promise.all([ingest().next(a.token), ingest().next(b.token)]);
      expect([ra.status, rb.status].sort()).toEqual([200, 204]);
      expect(await dayRow()).toMatchObject({ claimed: 1, playlistClaimed: 1 });
      expect(await prisma.job.count()).toBe(1);
    });

    it('two parallel claims with budget for both take two different items', async () => {
      await start();
      const a = await libraryDevice(prisma);
      const b = await libraryDevice(prisma);
      await running([ytId('p', 1), ytId('p', 2), ytId('p', 3)]);
      const [ra, rb] = await Promise.all([ingest().next(a.token), ingest().next(b.token)]);
      const ok = [ra, rb].filter((r) => r.status === 200);
      expect(ok.length).toBeGreaterThanOrEqual(1);
      const ids = new Set(ok.map((r) => r.body.payload.youtubeId));
      expect(ids.size).toBe(ok.length);
      expect(await prisma.video.count({ where: { userId: libraryId } })).toBe(ok.length);
    });
  });

  describe('the item follows its job (T051)', () => {
    async function claimed(): Promise<{ token: string; jobId: string; videoId: string; importId: string }> {
      const device = await libraryDevice(prisma);
      const { importId } = await running([ytId('p', 1), ytId('p', 2)]);
      const res = await ingest().next(device.token);
      const job = await prisma.job.findUniqueOrThrow({ where: { id: res.body.jobId } });
      return { token: device.token, jobId: job.id, videoId: job.refId, importId };
    }

    it('job done → item ready with the video id', async () => {
      await start();
      const { token, jobId, videoId, importId } = await claimed();
      expect((await ingest().result(token, jobId, sampleResult())).status).toBe(204);
      const [item] = await itemsOf(importId);
      expect(item).toMatchObject({ state: 'ready', videoId, reasonCode: null });
      expect(item!.finishedAt).not.toBeNull();
      expect((await prisma.video.findUniqueOrThrow({ where: { id: videoId } })).status).toBe('ready');
    });

    it.each(['too_long', 'video_unavailable', 'not_embeddable', 'age_restricted', 'members_only', 'geo_blocked'])(
      'final lasting code %s → item left_out and the library row deleted',
      async (code) => {
        await start();
        const { token, jobId, videoId, importId } = await claimed();
        expect((await ingest().fail(token, jobId, { error: `Lasting: ${code}`, retryable: false, code })).status).toBe(204);
        const [item] = await itemsOf(importId);
        expect(item).toMatchObject({ state: 'left_out', reasonCode: code, videoId: null });
        expect(item!.finishedAt).not.toBeNull();
        expect(await prisma.video.count({ where: { id: videoId } })).toBe(0);
        expect((await prisma.job.findUniqueOrThrow({ where: { id: jobId } })).status).toBe('failed');
      },
    );

    it('another final code → item failed with code and message, the row is kept', async () => {
      await start();
      const { token, jobId, videoId, importId } = await claimed();
      await ingest().fail(token, jobId, { error: 'The video is not in English', retryable: false, code: 'not_english' });
      const [item] = await itemsOf(importId);
      expect(item).toMatchObject({ state: 'failed', reasonCode: 'not_english', reason: 'The video is not in English', videoId });
      expect((await prisma.video.findUniqueOrThrow({ where: { id: videoId } })).status).toBe('failed');
    });

    it('a retryable failure → item stays processing, job queued', async () => {
      await start();
      const { token, jobId, importId } = await claimed();
      await ingest().fail(token, jobId, { error: 'network', retryable: true, code: 'download_failed' });
      expect((await itemsOf(importId))[0]!.state).toBe('processing');
      expect((await prisma.job.findUniqueOrThrow({ where: { id: jobId } })).status).toBe('queued');
    });

    it('T056: the reaper re-queues a stuck playlist job with its playlist_item_id; out of attempts → item failed', async () => {
      await start();
      const { jobId, importId } = await claimed();
      const stuck = new Date(Date.now() - 3 * 3_600_000);
      await prisma.job.update({ where: { id: jobId }, data: { lockedAt: stuck } });
      expect(await app.get(JobsReaper).reapStuckJobs()).toEqual({ requeued: 1, failed: 0 });
      const requeued = await prisma.job.findUniqueOrThrow({ where: { id: jobId } });
      expect(requeued.status).toBe('queued');
      expect(requeued.playlistItemId).not.toBeNull();
      expect((await itemsOf(importId))[0]!.state).toBe('processing');

      await prisma.job.update({ where: { id: jobId }, data: { status: 'processing', lockedAt: stuck, attempts: 3 } });
      expect(await app.get(JobsReaper).reapStuckJobs()).toEqual({ requeued: 0, failed: 1 });
      const [item] = await itemsOf(importId);
      expect(item!.state).toBe('failed');
      expect(item!.reason).toMatch(/timed out/);
    });

    it('a re-import of the same list retries only failures with a non-lasting code, on the same row', async () => {
      await start();
      const admin = await createAdmin();
      const cookie = await adminLogin(app, admin.email, admin.password);
      // earlier import: A left out for a lasting reason (row deleted), B failed (not_english), C ready
      await seedImport(prisma, {
        categoryId,
        state: 'done',
        sourceId: 'PLsameListAbcdef',
        items: [
          { youtubeId: ytId('a', 1), state: 'left_out', reasonCode: 'video_unavailable' },
          { youtubeId: ytId('b', 1), state: 'failed', reasonCode: 'not_english' },
          { youtubeId: ytId('c', 1), state: 'ready' },
        ],
      });
      const rowB = uuidv7();
      await prisma.video.create({ data: { id: rowB, userId: libraryId, youtubeId: ytId('b', 1), status: 'failed', origin: 'admin_playlist', categoryId } });
      await prisma.job.create({ data: { id: uuidv7(), userId: libraryId, type: 'transcribe', refId: rowB, status: 'failed', errorCode: 'not_english' } });
      await prisma.video.create({ data: { id: uuidv7(), userId: libraryId, youtubeId: ytId('c', 1), status: 'ready', origin: 'admin_playlist', categoryId } });

      const created = await request(app.getHttpServer())
        .post('/api/admin/playlist-imports')
        .set('Origin', TEST_ORIGIN)
        .set('Cookie', cookie)
        .send({ url: 'https://www.youtube.com/playlist?list=PLsameListAbcdef', categoryId });
      expect(created.status).toBe(201);
      const device = await libraryDevice(prisma);
      const list = await ingest().next(device.token, ['list_youtube_source']);
      const entry = (youtubeId: string) => ({ youtubeId, title: null, durationS: 100, liveStatus: null, availability: 'public' });
      await ingest().result(device.token, list.body.jobId, {
        title: 'Same list',
        truncated: false,
        items: [entry(ytId('a', 1)), entry(ytId('b', 1)), entry(ytId('c', 1)), entry(ytId('d', 1))],
      });
      const items = await itemsOf(created.body.id);
      expect(items.map((i) => [i.youtubeId, i.state, i.reasonCode])).toEqual([
        [ytId('a', 1), 'left_out', 'video_unavailable'],
        [ytId('b', 1), 'waiting', null],
        [ytId('c', 1), 'left_out', 'already_in_library'],
        [ytId('d', 1), 'waiting', null],
      ]);

      const confirm = await request(app.getHttpServer())
        .post(`/api/admin/playlist-imports/${created.body.id}/confirm`)
        .set('Origin', TEST_ORIGIN)
        .set('Cookie', cookie);
      expect(confirm.body.state).toBe('running');
      const res = await ingest().next(device.token);
      expect(res.body.payload.youtubeId).toBe(ytId('b', 1));
      const job = await prisma.job.findUniqueOrThrow({ where: { id: res.body.jobId } });
      expect(job.refId).toBe(rowB);
      expect(await prisma.video.count({ where: { userId: libraryId, youtubeId: ytId('b', 1) } })).toBe(1);
      expect((await prisma.video.findUniqueOrThrow({ where: { id: rowB } })).status).toBe('processing');
    });
  });
});
