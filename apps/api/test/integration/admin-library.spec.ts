import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { seedFixtureLesson } from '../../prisma/seed-fixture-lesson';
import { expectMatchesContract } from '../contract/openapi-validator';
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
 * Spec 004 T018: admin YouTube links and the admin library list/detail (FR-006, FR-008, FR-010).
 * Run with the library switched off (default) and on: the admin routes behave the same.
 */
afterAll(async () => {
  await disconnectTestPrisma();
});

describe.each([
  ['LIBRARY_ENABLED=false', {}],
  ['LIBRARY_ENABLED=true', { LIBRARY_ENABLED: 'true' }],
])('admin library (spec 004 US1) with %s', (_name, env: Record<string, string>) => {
  let app: INestApplication;
  let cookie: string;
  const prisma = testPrisma();
  const http = () => request(app.getHttpServer());
  const addLink = (url: string) =>
    http().post('/api/admin/library/youtube').set('Origin', TEST_ORIGIN).set('Cookie', cookie).send({ url });

  beforeAll(async () => {
    app = await createTestApp({ ...env, LIBRARY_MAX_DURATION_MIN: '75' });
  });
  afterAll(async () => {
    await app.close();
  });
  beforeEach(async () => {
    await truncateAll();
    await createAdmin();
    cookie = await adminLogin(app);
  });

  it('adds a YouTube link: library row, transcribe job with the library length limit, no quota, audit', async () => {
    const libraryId = await libraryAccountIdForTest();
    const res = await addLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    expect(res.status).toBe(201);
    expectMatchesContract(res, 'POST', '/admin/library/youtube');
    expect(res.body).toMatchObject({
      status: 'queued',
      origin: 'admin_link',
      source: 'youtube',
      learnersStarted: 0,
      movedFrom: null,
      removedAt: null,
    });

    const video = await prisma.video.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(video).toMatchObject({ userId: libraryId, youtubeId: 'dQw4w9WgXcQ', status: 'queued', origin: 'admin_link' });
    const jobs = await prisma.job.findMany({ where: { refId: video.id } });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ userId: libraryId, type: 'transcribe', status: 'queued' });
    expect(await prisma.lessonQuotaUse.count()).toBe(0);

    const audit = await prisma.auditEvent.findMany({ where: { kind: 'library_add_link' } });
    expect(audit).toHaveLength(1);
    expect(audit[0]!.detail).toEqual({ videoId: video.id, youtubeId: 'dQw4w9WgXcQ' });
    expect(audit[0]!.adminId).not.toBeNull();

    // the worker that serves the library gets LIBRARY_MAX_DURATION_MIN in the payload
    const owner = await createUser('operator@example.com');
    const device = await createDeviceToken(owner.id);
    await prisma.device.update({ where: { id: device.deviceId }, data: { servesLibrary: true } });
    const next = await http()
      .post('/api/ingest/jobs/next')
      .set('Authorization', `Bearer ${device.token}`)
      .set('X-Ingest-Contract', '1')
      .send({ types: ['transcribe'] });
    expect(next.status).toBe(200);
    expect(next.body.payload).toMatchObject({ youtubeId: 'dQw4w9WgXcQ', limits: { maxDurationS: 75 * 60 } });
  });

  it('refuses a video the library already has with 409 already_in_library and the existing id', async () => {
    const first = await addLink('https://youtu.be/dQw4w9WgXcQ');
    expect(first.status).toBe(201);
    const again = await addLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    expect(again.status).toBe(409);
    expectMatchesContract(again, 'POST', '/admin/library/youtube');
    expect(again.body).toMatchObject({ code: 'already_in_library', videoId: first.body.id });
    expect(await prisma.job.count()).toBe(1);
    expect(await prisma.auditEvent.count({ where: { kind: 'library_add_link' } })).toBe(1);
  });

  it('accepts a video a learner already has as their own lesson (separate rows)', async () => {
    const learner = await createUser('learner@example.com');
    await prisma.video.create({ data: { id: uuidv7(), userId: learner.id, youtubeId: 'dQw4w9WgXcQ' } });
    expect((await addLink('https://youtu.be/dQw4w9WgXcQ')).status).toBe(201);
  });

  it('rejects an invalid link with 422 and creates nothing', async () => {
    const res = await addLink('https://example.com/watch?v=dQw4w9WgXcQ');
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('invalid_youtube_url');
    expect(await prisma.video.count()).toBe(0);
  });

  it('lists library lessons only, with learnersStarted as a count', async () => {
    const libraryId = await libraryAccountIdForTest();
    const a = await createUser('a@example.com');
    const b = await createUser('b@example.com');
    const lib = await seedFixtureLesson(prisma, libraryId);
    await prisma.video.update({ where: { id: lib.videoId }, data: { origin: 'admin_link', tags: ['travel'] } });
    await seedFixtureLesson(prisma, a.id); // a learner's own lesson: never listed
    await prisma.practiceSession.createMany({
      data: [
        { id: uuidv7(), userId: a.id, videoId: lib.videoId },
        { id: uuidv7(), userId: a.id, videoId: lib.videoId },
        { id: uuidv7(), userId: b.id, videoId: lib.videoId },
      ],
    });

    const res = await http().get('/api/admin/library').set('Cookie', cookie);
    expect(res.status).toBe(200);
    expectMatchesContract(res, 'GET', '/admin/library');
    expect(res.body).toMatchObject({ page: 1, pageSize: 50, total: 1 });
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0]).toMatchObject({ id: lib.videoId, learnersStarted: 2, status: 'ready', tags: ['travel'] });

    // filters
    const tagged = await http().get('/api/admin/library').query({ tag: 'travel' }).set('Cookie', cookie);
    expect(tagged.body.total).toBe(1);
    const other = await http().get('/api/admin/library').query({ tag: 'business' }).set('Cookie', cookie);
    expect(other.body.total).toBe(0);
    const queued = await http().get('/api/admin/library').query({ status: 'queued' }).set('Cookie', cookie);
    expect(queued.body.total).toBe(0);
    await prisma.video.update({ where: { id: lib.videoId }, data: { removedAt: new Date() } });
    expect((await http().get('/api/admin/library').set('Cookie', cookie)).body.total).toBe(0);
    const removed = await http().get('/api/admin/library').query({ removed: 'true' }).set('Cookie', cookie);
    expect(removed.body.items.map((i: { id: string }) => i.id)).toEqual([lib.videoId]);
    expect((await http().get('/api/admin/library').query({ page: '0' }).set('Cookie', cookie)).status).toBe(400);
  });

  it('shows one library lesson with its sentences; 404 for a learner lesson or an unknown id', async () => {
    const libraryId = await libraryAccountIdForTest();
    const lib = await seedFixtureLesson(prisma, libraryId);
    await prisma.video.update({ where: { id: lib.videoId }, data: { origin: 'folder_import' } });
    const res = await http().get(`/api/admin/library/${lib.videoId}`).set('Cookie', cookie);
    expect(res.status).toBe(200);
    expectMatchesContract(res, 'GET', '/admin/library/{id}');
    expect(res.body.sentences.length).toBeGreaterThan(0);
    expect(res.body.sentences[0]).toEqual({ idx: 0, text: 'I am 20.', translationVi: 'Tôi 20 tuổi.' });

    const learner = await createUser('learner@example.com');
    const own = await seedFixtureLesson(prisma, learner.id);
    for (const id of [own.videoId, uuidv7(), 'not-a-uuid']) {
      const r = await http().get(`/api/admin/library/${id}`).set('Cookie', cookie);
      expect(r.status).toBe(404);
    }
  });

  it('refuses learner tokens, missing sessions and a foreign Origin', async () => {
    const { accessToken } = await loginAs(app, 'learner@example.com');
    const asLearner = await http().get('/api/admin/library').set('Authorization', `Bearer ${accessToken}`);
    expect(asLearner.status).toBe(401);
    const addAsLearner = await http()
      .post('/api/admin/library/youtube')
      .set('Origin', TEST_ORIGIN)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ url: 'https://youtu.be/dQw4w9WgXcQ' });
    expect(addAsLearner.status).toBe(401);
    const badOrigin = await http()
      .post('/api/admin/library/youtube')
      .set('Origin', 'https://evil.example')
      .set('Cookie', cookie)
      .send({ url: 'https://youtu.be/dQw4w9WgXcQ' });
    expect(badOrigin.status).toBe(403);
    expect(await prisma.video.count()).toBe(0);
  });
});
