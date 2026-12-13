import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { SERVER_DEFAULTS } from '../../src/common/config/config';
import { expectMatchesContract } from '../contract/openapi-validator';
import { FakeAudioStore } from './fake-audio-store';
import {
  createTestApp,
  createUser,
  disconnectTestPrisma,
  libraryAccountIdForTest,
  loginAs,
  testPrisma,
  truncateAll,
} from './setup';

/** Spec 002 T039: `GET /videos/{id}/audio` (FR-024b) with the spec 004 read rule (research R2). */
describe('GET /api/videos/{id}/audio (spec 002 US2)', () => {
  const store = new FakeAudioStore();
  let app: INestApplication; // LIBRARY_ENABLED=true
  let appNoStore: INestApplication;
  const prisma = testPrisma();

  beforeAll(async () => {
    app = await createTestApp({ LIBRARY_ENABLED: 'true' }, { audioStore: store });
    appNoStore = await createTestApp({ LIBRARY_ENABLED: 'true' });
  });
  afterAll(async () => {
    await app.close();
    await appNoStore.close();
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    await truncateAll();
    store.reset();
  });

  const get = (token: string, videoId: string, on = app) =>
    request(on.getHttpServer()).get(`/api/videos/${videoId}/audio`).set('Authorization', `Bearer ${token}`);

  let n = 0;
  async function audioLesson(userId: string, extra: Record<string, unknown> = {}): Promise<{ id: string; key: string }> {
    n += 1;
    const id = uuidv7();
    const key = `audio/${uuidv7()}.m4a`;
    await prisma.video.create({
      data: {
        id,
        userId,
        source: 'audio',
        status: 'ready',
        title: `Lesson ${n}`,
        audioSha256: n.toString(16).padStart(64, '0'),
        audioKey: key,
        ...extra,
      },
    });
    store.put(key, 1000);
    return { id, key };
  }

  it('gives the owner a short-lived link with Cache-Control: no-store', async () => {
    const me = await loginAs(app, 'me@example.com');
    const lesson = await audioLesson(me.userId);
    const before = Date.now();
    const res = await get(me.accessToken, lesson.id);
    expect(res.status).toBe(200);
    expectMatchesContract(res, 'GET', '/videos/{id}/audio');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.url).toMatch(/^https:\/\/fake-audio-store\.test\/get\//);
    const ttlMs = new Date(res.body.expiresAt as string).getTime() - before;
    expect(ttlMs).toBeGreaterThan((SERVER_DEFAULTS.audio.urlTtlS - 5) * 1000);
    expect(ttlMs).toBeLessThanOrEqual((SERVER_DEFAULTS.audio.urlTtlS + 5) * 1000);
    expect(store.calls).toEqual([{ method: 'presignGet', key: lesson.key, ttlS: SERVER_DEFAULTS.audio.urlTtlS }]);
  });

  it('gives a learner with library access the link of a library audio lesson; without access → 404', async () => {
    const libraryId = await libraryAccountIdForTest();
    const lesson = await audioLesson(libraryId, { origin: 'folder_import' });
    const withAccess = await loginAs(app, 'a@example.com');
    await prisma.user.update({ where: { id: withAccess.userId }, data: { libraryAccess: true } });
    expect((await get(withAccess.accessToken, lesson.id)).status).toBe(200);

    const without = await loginAs(app, 'b@example.com');
    const res = await get(without.accessToken, lesson.id);
    expect(res.status).toBe(404);
    expectMatchesContract(res, 'GET', '/videos/{id}/audio');

    // a removed library lesson is not playable
    await prisma.video.update({ where: { id: lesson.id }, data: { removedAt: new Date() } });
    expect((await get(withAccess.accessToken, lesson.id)).status).toBe(404);
  });

  it('answers 404 for another learner’s lesson, an unknown id and a malformed id', async () => {
    const me = await loginAs(app, 'me@example.com');
    const other = await createUser('other@example.com');
    const lesson = await audioLesson(other.id);
    for (const id of [lesson.id, uuidv7(), 'not-a-uuid']) {
      expect((await get(me.accessToken, id)).status).toBe(404);
    }
    expect(store.calls).toHaveLength(0);
  });

  it('answers 409 not_audio for a YouTube lesson', async () => {
    const me = await loginAs(app, 'me@example.com');
    const id = uuidv7();
    await prisma.video.create({ data: { id, userId: me.userId, youtubeId: 'dQw4w9WgXcQ', status: 'ready' } });
    const res = await get(me.accessToken, id);
    expect(res.status).toBe(409);
    expectMatchesContract(res, 'GET', '/videos/{id}/audio');
    expect(res.body.code).toBe('not_audio');
  });

  it('answers 502 when the store is down and 503 when it is not configured', async () => {
    const me = await loginAs(app, 'me@example.com');
    const lesson = await audioLesson(me.userId);
    store.fail('presignGet');
    const down = await get(me.accessToken, lesson.id);
    expect(down.status).toBe(502);
    expectMatchesContract(down, 'GET', '/videos/{id}/audio');
    expect(down.body.code).toBe('audio_store_unavailable');

    const noStore = await get(me.accessToken, lesson.id, appNoStore);
    expect(noStore.status).toBe(503);
    expectMatchesContract(noStore, 'GET', '/videos/{id}/audio');
    expect(noStore.body.code).toBe('audio_store_not_configured');
  });

  it('needs a learner token', async () => {
    const res = await request(app.getHttpServer()).get(`/api/videos/${uuidv7()}/audio`);
    expect(res.status).toBe(401);
  });
});
