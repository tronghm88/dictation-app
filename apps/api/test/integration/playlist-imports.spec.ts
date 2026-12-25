import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { expectMatchesContract } from '../contract/openapi-validator';
import { createCategory, ingestClient, libraryDevice, seedImport, ytId } from './playlist-fixture';
import {
  TEST_ORIGIN,
  adminLogin,
  createAdmin,
  createTestApp,
  disconnectTestPrisma,
  libraryAccountIdForTest,
  loginAs,
  testPrisma,
  truncateAll,
} from './setup';
import { quotaDayDate } from '../../src/common/time/quota-day';

const PLAYLIST = 'PLabcdefghijklmnop';
const PLAYLIST_URL = `https://www.youtube.com/playlist?list=${PLAYLIST}`;

/**
 * Spec 006 T039, T040, T049 (Story 3, contracts/admin-api.md, ingest-api-delta.md §3–5): admin
 * playlist imports, the listing job and the state changes.
 */
describe('admin playlist imports (spec 006 US3)', () => {
  let app: INestApplication;
  let cookie: string;
  const prisma = testPrisma();
  const http = () => request(app.getHttpServer());
  const send = (method: 'post' | 'delete', path: string, body?: object) => {
    const req = http()[method](`/api/admin${path}`).set('Origin', TEST_ORIGIN).set('Cookie', cookie);
    return body ? req.send(body) : req;
  };
  const get = (path: string) => http().get(`/api/admin${path}`).set('Cookie', cookie);
  const create = (body: object) => send('post', '/playlist-imports', body);
  const ingest = () => ingestClient(app);

  beforeAll(async () => {
    app = await createTestApp({ PLAYLIST_MAX_ITEMS: '5', LIBRARY_MAX_DURATION_MIN: '60', PLAYLIST_DAILY_BUDGET: '10' });
  });
  afterAll(async () => {
    await app.close();
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    await truncateAll();
    await createAdmin();
    cookie = await adminLogin(app);
  });

  describe('create, list, get, delete (T039)', () => {
    it('creates with categoryId: 201 listing, one queued listing job for the library account, audit row', async () => {
      const categoryId = await createCategory(prisma, 'Business');
      const res = await create({ url: `https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=${PLAYLIST}`, categoryId });
      expect(res.status).toBe(201);
      expectMatchesContract(res, 'POST', '/admin/playlist-imports');
      expect(res.body).toMatchObject({
        sourceKind: 'playlist',
        sourceUrl: PLAYLIST_URL,
        title: null,
        category: { id: categoryId, name: 'Business' },
        state: 'listing',
        listError: null,
        counts: { found: 0, toAdd: 0, waiting: 0, processing: 0, ready: 0, failed: 0, leftOut: 0, dropped: 0 },
        leftOutByReason: {},
        truncated: false,
        queuePosition: null,
        expectedStart: null,
        expectedEnd: null,
        confirmedAt: null,
        finishedAt: null,
        hasUnseenFailures: false,
      });
      const importId = res.body.id as string;
      const libraryId = await libraryAccountIdForTest();
      const row = await prisma.playlistImport.findUniqueOrThrow({ where: { id: importId } });
      expect(row).toMatchObject({ userId: libraryId, sourceId: PLAYLIST, state: 'listing' });
      const jobs = await prisma.job.findMany();
      expect(jobs).toHaveLength(1);
      expect(jobs[0]).toMatchObject({ userId: libraryId, type: 'list_youtube_source', refId: importId, status: 'queued' });

      const audit = await prisma.auditEvent.findMany({ where: { kind: 'playlist_import_create' } });
      expect(audit).toHaveLength(1);
      expect(audit[0]!.detail).toEqual({ importId, sourceKind: 'playlist', sourceId: PLAYLIST, categoryId });
      expect(await prisma.auditEvent.count({ where: { kind: 'category_add' } })).toBe(0);
    });

    it('creates with newCategoryName: a new category with its audit row; an existing name (any case) is reused', async () => {
      const first = await create({ url: 'https://www.youtube.com/@SomeChannel/featured', newCategoryName: '  Travel ' });
      expect(first.status).toBe(201);
      expect(first.body).toMatchObject({ sourceKind: 'channel', sourceUrl: 'https://www.youtube.com/@SomeChannel/videos' });
      expect(first.body.category.name).toBe('Travel');
      const add = await prisma.auditEvent.findMany({ where: { kind: 'category_add' } });
      expect(add).toHaveLength(1);
      expect(add[0]!.detail).toEqual({ categoryId: first.body.category.id, name: 'Travel' });

      const second = await create({ url: PLAYLIST_URL, newCategoryName: 'TRAVEL' });
      expect(second.status).toBe(201);
      expect(second.body.category.id).toBe(first.body.category.id);
      expect(await prisma.libraryCategory.count()).toBe(1);
      expect(await prisma.auditEvent.count({ where: { kind: 'category_add' } })).toBe(1);
    });

    it('refuses both or none of categoryId/newCategoryName (422), an unknown category (404), a link that is not a list (422)', async () => {
      const categoryId = await createCategory(prisma, 'Business');
      const both = await create({ url: PLAYLIST_URL, categoryId, newCategoryName: 'X' });
      expect(both.status).toBe(422);
      expect((await create({ url: PLAYLIST_URL })).status).toBe(422);
      expect((await create({ url: PLAYLIST_URL, newCategoryName: '   ' })).status).toBe(422);
      expect((await create({ url: PLAYLIST_URL, newCategoryName: 'x'.repeat(61) })).status).toBe(422);

      const unknown = await create({ url: PLAYLIST_URL, categoryId: uuidv7() });
      expect(unknown.status).toBe(404);
      expectMatchesContract(unknown, 'POST', '/admin/playlist-imports');
      expect(unknown.body.code).toBe('category_not_found');

      for (const url of ['https://youtu.be/dQw4w9WgXcQ', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'https://example.com/x']) {
        const res = await create({ url, categoryId });
        expect(res.status).toBe(422);
        expect(res.body.code).toBe('not_a_list');
      }
      expect(await prisma.playlistImport.count()).toBe(0);
      expect(await prisma.job.count()).toBe(0);
      expect(await prisma.libraryCategory.count()).toBe(1);
    });

    it('409 import_already_active for the same active list; a new category is not created then', async () => {
      const categoryId = await createCategory(prisma, 'Business');
      const first = await create({ url: PLAYLIST_URL, categoryId });
      const again = await create({ url: `https://m.youtube.com/playlist?list=${PLAYLIST}`, newCategoryName: 'Other' });
      expect(again.status).toBe(409);
      expectMatchesContract(again, 'POST', '/admin/playlist-imports');
      expect(again.body).toMatchObject({ code: 'import_already_active', importId: first.body.id });
      expect(await prisma.libraryCategory.count()).toBe(1);

      // a finished import does not block a new one
      await prisma.playlistImport.update({ where: { id: first.body.id }, data: { state: 'list_failed' } });
      expect((await create({ url: PLAYLIST_URL, categoryId })).status).toBe(201);
    });

    it('lists newest first with the daily budget and today\'s used budget', async () => {
      const categoryId = await createCategory(prisma, 'Business');
      const old = await seedImport(prisma, { categoryId, state: 'done', createdAt: new Date(Date.now() - 60_000) });
      const recent = await seedImport(prisma, {
        categoryId,
        state: 'running',
        confirmedAt: new Date(),
        items: [
          { youtubeId: ytId('a', 1), state: 'ready' },
          { youtubeId: ytId('a', 2), state: 'waiting' },
          { youtubeId: ytId('a', 3), state: 'left_out', reasonCode: 'live' },
          { youtubeId: ytId('a', 4), state: 'left_out', reasonCode: 'live' },
          { youtubeId: ytId('a', 5), state: 'left_out', reasonCode: 'too_long' },
        ],
      });
      await prisma.workerDayCount.create({
        data: { day: quotaDayDate(new Date(), 'Asia/Ho_Chi_Minh'), claimed: 4, playlistClaimed: 3 },
      });
      const res = await get('/playlist-imports');
      expect(res.status).toBe(200);
      expectMatchesContract(res, 'GET', '/admin/playlist-imports');
      expect(res.body.playlistDailyBudget).toBe(10);
      expect(res.body.playlistUsedToday).toBe(3);
      expect(res.body.items.map((i: { id: string }) => i.id)).toEqual([recent.importId, old.importId]);
      const running = res.body.items[0];
      expect(running.counts).toEqual({ found: 5, toAdd: 2, waiting: 1, processing: 0, ready: 1, failed: 0, leftOut: 3, dropped: 0 });
      expect(running.leftOutByReason).toEqual({ live: 2, too_long: 1 });
      expect(running.expectedStart).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it('gets one import with a page of 50 items, filtered by state; 404 for an unknown id', async () => {
      const categoryId = await createCategory(prisma, 'Business');
      const items = Array.from({ length: 60 }, (_, i) => ({ youtubeId: ytId('b', i), state: i < 55 ? ('waiting' as const) : ('left_out' as const), reasonCode: i < 55 ? null : 'live' }));
      const { importId } = await seedImport(prisma, { categoryId, state: 'awaiting_confirmation', items });

      const page1 = await get(`/playlist-imports/${importId}`);
      expect(page1.status).toBe(200);
      expectMatchesContract(page1, 'GET', '/admin/playlist-imports/{id}');
      expect(page1.body.total).toBe(60);
      expect(page1.body.items).toHaveLength(50);
      expect(page1.body.items[0]).toEqual({
        position: 0,
        youtubeId: ytId('b', 0),
        title: 'Video 0',
        durationS: 120,
        state: 'waiting',
        reasonCode: null,
        reason: null,
        videoId: null,
      });
      expect(page1.body.import.id).toBe(importId);
      const page2 = await get(`/playlist-imports/${importId}?page=2`);
      expect(page2.body.items.map((i: { position: number }) => i.position)).toEqual([50, 51, 52, 53, 54, 55, 56, 57, 58, 59]);
      const leftOut = await get(`/playlist-imports/${importId}?state=left_out`);
      expect(leftOut.body.total).toBe(5);
      expect(leftOut.body.items.every((i: { state: string }) => i.state === 'left_out')).toBe(true);
      expect((await get(`/playlist-imports/${importId}?state=nope`)).status).toBe(400);

      const missing = await get(`/playlist-imports/${uuidv7()}`);
      expect(missing.status).toBe(404);
      expect(missing.body.code).toBe('import_not_found');
      expect((await get('/playlist-imports/not-a-uuid')).status).toBe(404);
    });

    it('deletes only list_failed and awaiting_confirmation imports, with an audit row', async () => {
      const categoryId = await createCategory(prisma, 'Business');
      const failed = await seedImport(prisma, { categoryId, state: 'list_failed' });
      const waiting = await seedImport(prisma, { categoryId, state: 'awaiting_confirmation', items: [{ youtubeId: ytId('c', 1) }] });
      for (const state of ['listing', 'queued', 'running', 'paused', 'done', 'cancelled'] as const) {
        const other = await seedImport(prisma, { categoryId, state, confirmedAt: state === 'listing' ? null : new Date() });
        const res = await send('delete', `/playlist-imports/${other.importId}`);
        expect(res.status).toBe(409);
        expect(res.body.code).toBe('invalid_state');
      }
      expect((await send('delete', `/playlist-imports/${failed.importId}`)).status).toBe(204);
      expect((await send('delete', `/playlist-imports/${waiting.importId}`)).status).toBe(204);
      expect(await prisma.playlistImport.count({ where: { id: { in: [failed.importId, waiting.importId] } } })).toBe(0);
      expect(await prisma.playlistImportItem.count({ where: { importId: waiting.importId } })).toBe(0);
      expect((await send('delete', `/playlist-imports/${failed.importId}`)).status).toBe(404);
      const audit = await prisma.auditEvent.findMany({ where: { kind: 'playlist_import_delete' } });
      expect(audit.map((a) => (a.detail as { importId: string }).importId).sort()).toEqual([failed.importId, waiting.importId].sort());
    });

    it('is admin only: no session → 401, a learner or moderator token → 401, a change without Origin → 403', async () => {
      const categoryId = await createCategory(prisma, 'Business');
      expect((await http().get('/api/admin/playlist-imports')).status).toBe(401);
      const learner = await loginAs(app, 'learner@example.com');
      await prisma.user.update({ where: { id: learner.userId }, data: { role: 'moderator', libraryAccess: true } });
      const asLearner = await http()
        .post('/api/admin/playlist-imports')
        .set('Origin', TEST_ORIGIN)
        .set('Authorization', `Bearer ${learner.accessToken}`)
        .send({ url: PLAYLIST_URL, categoryId });
      expect(asLearner.status).toBe(401);
      expect((await http().get('/api/admin/playlist-imports').set('Authorization', `Bearer ${learner.accessToken}`)).status).toBe(401);
      const noOrigin = await http().post('/api/admin/playlist-imports').set('Cookie', cookie).send({ url: PLAYLIST_URL, categoryId });
      expect(noOrigin.status).toBe(403);
      expect(await prisma.playlistImport.count()).toBe(0);
    });
  });

  describe('the listing job (T040)', () => {
    async function createAndClaim(): Promise<{ importId: string; jobId: string; token: string }> {
      const categoryId = await createCategory(prisma, 'Business');
      const created = await create({ url: 'https://www.youtube.com/channel/UC1234567890123456789012', categoryId });
      const device = await libraryDevice(prisma);
      const env = await ingest().next(device.token, ['list_youtube_source']);
      expect(env.status).toBe(200);
      return { importId: created.body.id, jobId: env.body.jobId, token: device.token };
    }
    const item = (youtubeId: string, extra: Record<string, unknown> = {}) => ({
      youtubeId,
      title: `Title ${youtubeId}`,
      durationS: 300,
      liveStatus: null,
      availability: 'public',
      ...extra,
    });

    it('hands out the list_youtube_source envelope with the payload built by the api', async () => {
      const categoryId = await createCategory(prisma, 'Business');
      const created = await create({ url: 'https://www.youtube.com/channel/UC1234567890123456789012/videos', categoryId });
      const device = await libraryDevice(prisma);
      // a worker that does not ask for the type does not get it
      expect((await ingest().next(device.token, ['transcribe'])).status).toBe(204);
      const env = await ingest().next(device.token, ['transcribe', 'list_youtube_source']);
      expect(env.status).toBe(200);
      expect(env.body).toEqual({
        jobId: expect.any(String),
        type: 'list_youtube_source',
        attempt: 1,
        payload: { sourceKind: 'channel', sourceId: 'channel/UC1234567890123456789012', maxItems: 5 },
      });
      const job = await prisma.job.findUniqueOrThrow({ where: { id: env.body.jobId } });
      expect(job.refId).toBe(created.body.id);
      // a device that does not serve the library never gets it
      await prisma.job.update({ where: { id: job.id }, data: { status: 'queued', deviceId: null, lockedAt: null } });
      const plain = await libraryDevice(prisma, false);
      expect((await ingest().next(plain.token, ['list_youtube_source'])).status).toBe(204);
    });

    it('stores the items with positions and left-out reasons, then awaits confirmation', async () => {
      const libraryId = await libraryAccountIdForTest();
      // in the library: a ready row and a row that failed for a reason that may pass now
      await prisma.video.create({ data: { id: uuidv7(), userId: libraryId, youtubeId: ytId('lib', 1), status: 'ready', origin: 'admin_link' } });
      const retryVideo = uuidv7();
      await prisma.video.create({ data: { id: retryVideo, userId: libraryId, youtubeId: ytId('lib', 2), status: 'failed', origin: 'admin_link' } });
      await prisma.job.create({
        data: { id: uuidv7(), userId: libraryId, type: 'transcribe', refId: retryVideo, status: 'failed', errorCode: 'download_failed' },
      });
      const { importId, jobId, token } = await createAndClaim();
      // PLAYLIST_MAX_ITEMS=5: five entries, one a duplicate
      const res = await ingest().result(token, jobId, {
        title: 'My\u0007 channel – Videos',
        truncated: true,
        items: [
          item(ytId('lib', 1)),
          item(ytId('new', 1), { title: 'Bad\u0000title\u001f' }),
          item(ytId('new', 1)),
          item(ytId('lib', 2), { liveStatus: 'not_live', durationS: null, title: null, availability: null }),
          item(ytId('new', 2), { durationS: 3601 }),
        ],
      });
      expect(res.status).toBe(204);

      const row = await prisma.playlistImport.findUniqueOrThrow({ where: { id: importId } });
      expect(row).toMatchObject({ state: 'awaiting_confirmation', title: 'My channel – Videos', foundCount: 5, truncated: true });
      const items = await prisma.playlistImportItem.findMany({ where: { importId }, orderBy: { position: 'asc' } });
      expect(items.map((i) => [i.position, i.youtubeId, i.state, i.reasonCode])).toEqual([
        [0, ytId('lib', 1), 'left_out', 'already_in_library'],
        [1, ytId('new', 1), 'waiting', null],
        [2, ytId('lib', 2), 'waiting', null],
        [3, ytId('new', 2), 'left_out', 'too_long'],
      ]);
      expect(items[1]!.title).toBe('Badtitle');
      expect(items.every((i) => i.userId === libraryId)).toBe(true);
      expect((await prisma.job.findUniqueOrThrow({ where: { id: jobId } })).status).toBe('done');

      const dto = await get(`/playlist-imports/${importId}`);
      expect(dto.body.import.counts).toMatchObject({ found: 5, toAdd: 2, waiting: 2, leftOut: 2 });
      expect(dto.body.import.leftOutByReason).toEqual({ already_in_library: 1, too_long: 1, duplicate: 1 });

      // a repeated result is a no-op
      expect((await ingest().result(token, jobId, { title: 'x', truncated: false, items: [] })).status).toBe(204);
      expect(await prisma.playlistImportItem.count({ where: { importId } })).toBe(4);
    });

    it('marks live and unavailable entries as left out', async () => {
      const { importId, jobId, token } = await createAndClaim();
      await ingest().result(token, jobId, {
        title: null,
        truncated: false,
        items: [item(ytId('l', 1), { liveStatus: 'is_upcoming' }), item(ytId('l', 2), { availability: 'subscriber_only' })],
      });
      const items = await prisma.playlistImportItem.findMany({ where: { importId }, orderBy: { position: 'asc' } });
      expect(items.map((i) => i.reasonCode)).toEqual(['live', 'unavailable']);
    });

    it.each([
      ['more items than maxItems', { title: null, truncated: false, items: Array.from({ length: 6 }, (_, i) => ({ youtubeId: ytId('m', i), title: null, durationS: null, liveStatus: null, availability: null })) }],
      ['an unknown field', { title: null, truncated: false, items: [], extra: 1 }],
      ['an unknown item field', { title: null, truncated: false, items: [{ youtubeId: ytId('m', 1), title: null, durationS: null, liveStatus: null, availability: null, url: 'x' }] }],
      ['a bad id', { title: null, truncated: false, items: [{ youtubeId: 'short', title: null, durationS: null, liveStatus: null, availability: null }] }],
    ])('422 for %s; the attempt counts and the import stays listing', async (_name, body) => {
      const { importId, jobId, token } = await createAndClaim();
      const res = await ingest().result(token, jobId, body);
      expect(res.status).toBe(422);
      expect((await prisma.job.findUniqueOrThrow({ where: { id: jobId } })).status).toBe('queued');
      expect((await prisma.playlistImport.findUniqueOrThrow({ where: { id: importId } })).state).toBe('listing');
      expect(await prisma.playlistImportItem.count()).toBe(0);
    });

    it('a final list_not_found → list_failed with the reason', async () => {
      const { importId, jobId, token } = await createAndClaim();
      const res = await ingest().fail(token, jobId, { error: 'This playlist does not exist or is private', retryable: false, code: 'list_not_found' });
      expect(res.status).toBe(204);
      expect(await prisma.playlistImport.findUniqueOrThrow({ where: { id: importId } })).toMatchObject({
        state: 'list_failed',
        listError: 'This playlist does not exist or is private',
      });
      expect((await prisma.job.findUniqueOrThrow({ where: { id: jobId } })).status).toBe('failed');
    });
  });

  describe('state changes (T049)', () => {
    const action = (id: string, name: string) => send('post', `/playlist-imports/${id}/${name}`);
    const stateOf = async (id: string) => (await prisma.playlistImport.findUniqueOrThrow({ where: { id } })).state;

    it('confirm: awaiting_confirmation → running when the queue is empty, else queued; sets confirmed_at; audit', async () => {
      const categoryId = await createCategory(prisma, 'Business');
      const a = await seedImport(prisma, { categoryId, state: 'awaiting_confirmation', items: [{ youtubeId: ytId('a', 1) }] });
      const b = await seedImport(prisma, { categoryId, state: 'awaiting_confirmation', items: [{ youtubeId: ytId('b', 1) }] });
      const first = await action(a.importId, 'confirm');
      expect(first.status).toBe(200);
      expectMatchesContract(first, 'POST', '/admin/playlist-imports/{id}/confirm');
      expect(first.body.state).toBe('running');
      expect(first.body.confirmedAt).not.toBeNull();
      const second = await action(b.importId, 'confirm');
      expect(second.body).toMatchObject({ state: 'queued', queuePosition: 1 });
      const again = await action(a.importId, 'confirm');
      expect(again.status).toBe(409);
      expectMatchesContract(again, 'POST', '/admin/playlist-imports/{id}/confirm');
      expect(again.body.code).toBe('invalid_state');
      expect((await action(uuidv7(), 'confirm')).status).toBe(404);
      const audit = await prisma.auditEvent.findMany({ where: { kind: 'playlist_import_confirm' } });
      expect(audit.map((x) => (x.detail as { importId: string }).importId)).toEqual([a.importId, b.importId]);
    });

    it('pause from queued/running, resume from paused; other states → 409; audit rows', async () => {
      const categoryId = await createCategory(prisma, 'Business');
      const a = await seedImport(prisma, { categoryId, state: 'running', confirmedAt: new Date(Date.now() - 2000), items: [{ youtubeId: ytId('a', 1) }] });
      const b = await seedImport(prisma, { categoryId, state: 'queued', confirmedAt: new Date(Date.now() - 1000), items: [{ youtubeId: ytId('b', 1) }] });

      const paused = await action(a.importId, 'pause');
      expect(paused.status).toBe(200);
      expectMatchesContract(paused, 'POST', '/admin/playlist-imports/{id}/pause');
      expect(paused.body.state).toBe('paused');
      // a paused head blocks the queue: b stays queued
      expect(await stateOf(b.importId)).toBe('queued');
      expect((await action(a.importId, 'pause')).status).toBe(409);
      expect((await action(b.importId, 'pause')).body.state).toBe('paused');

      const resumed = await action(a.importId, 'resume');
      expect(resumed.status).toBe(200);
      expect(resumed.body.state).toBe('running'); // a is the head again
      expect((await action(b.importId, 'resume')).body.state).toBe('queued');
      expect((await action(b.importId, 'resume')).status).toBe(409);

      for (const state of ['listing', 'list_failed', 'awaiting_confirmation', 'done', 'cancelled'] as const) {
        const other = await seedImport(prisma, { categoryId, state });
        for (const name of ['pause', 'resume', 'cancel']) {
          const res = await action(other.importId, name);
          expect([name, state, res.status, res.body.code]).toEqual([name, state, 409, 'invalid_state']);
        }
      }
      expect(await prisma.auditEvent.count({ where: { kind: 'playlist_import_pause' } })).toBe(2);
      expect(await prisma.auditEvent.count({ where: { kind: 'playlist_import_resume' } })).toBe(2);
    });

    it('cancel: waiting items dropped, processing and ready items stay, lessons made stay; next import runs', async () => {
      const categoryId = await createCategory(prisma, 'Business');
      const libraryId = await libraryAccountIdForTest();
      const a = await seedImport(prisma, {
        categoryId,
        state: 'running',
        confirmedAt: new Date(Date.now() - 2000),
        items: [
          { youtubeId: ytId('a', 1), state: 'ready' },
          { youtubeId: ytId('a', 2), state: 'processing' },
          { youtubeId: ytId('a', 3), state: 'waiting' },
          { youtubeId: ytId('a', 4), state: 'waiting' },
        ],
      });
      const lesson = uuidv7();
      await prisma.video.create({ data: { id: lesson, userId: libraryId, youtubeId: ytId('a', 1), status: 'ready', origin: 'admin_playlist', categoryId } });
      await prisma.playlistImportItem.update({ where: { id: a.itemIds[0] }, data: { videoId: lesson } });
      const b = await seedImport(prisma, { categoryId, state: 'queued', confirmedAt: new Date(Date.now() - 1000), items: [{ youtubeId: ytId('b', 1) }] });

      const res = await action(a.importId, 'cancel');
      expect(res.status).toBe(200);
      expectMatchesContract(res, 'POST', '/admin/playlist-imports/{id}/cancel');
      expect(res.body.state).toBe('cancelled');
      expect(res.body.finishedAt).not.toBeNull();
      const items = await prisma.playlistImportItem.findMany({ where: { importId: a.importId }, orderBy: { position: 'asc' } });
      expect(items.map((i) => i.state)).toEqual(['ready', 'processing', 'dropped', 'dropped']);
      expect(await prisma.video.count({ where: { id: lesson } })).toBe(1);
      expect(await stateOf(b.importId)).toBe('running');
      expect((await action(a.importId, 'cancel')).status).toBe(409);
      expect(await prisma.auditEvent.count({ where: { kind: 'playlist_import_cancel' } })).toBe(1);
    });

    it('failures-seen sets failures_seen_at (204); 404 for an unknown import', async () => {
      const categoryId = await createCategory(prisma, 'Business');
      const a = await seedImport(prisma, {
        categoryId,
        state: 'running',
        confirmedAt: new Date(),
        items: [{ youtubeId: ytId('a', 1), state: 'failed', finishedAt: new Date(Date.now() - 1000) }],
      });
      expect((await get(`/playlist-imports/${a.importId}`)).body.import.hasUnseenFailures).toBe(true);
      const res = await action(a.importId, 'failures-seen');
      expect(res.status).toBe(204);
      expect((await prisma.playlistImport.findUniqueOrThrow({ where: { id: a.importId } })).failuresSeenAt).not.toBeNull();
      expect((await get(`/playlist-imports/${a.importId}`)).body.import.hasUnseenFailures).toBe(false);
      expect((await action(uuidv7(), 'failures-seen')).status).toBe(404);
    });
  });
});
