import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { sampleResult } from './sample-result';
import {
  createDeviceToken,
  createTestApp,
  createUser,
  disconnectTestPrisma,
  libraryAccountIdForTest,
  testPrisma,
  truncateAll,
} from './setup';

/** Spec 004 T019: which devices claim library jobs (research R11). */
describe('claiming library jobs (spec 004 US1)', () => {
  let appOff: INestApplication; // SHARED_WORKER_ENABLED=false (default)
  let appShared: INestApplication; // SHARED_WORKER_ENABLED=true
  const prisma = testPrisma();

  beforeAll(async () => {
    appOff = await createTestApp();
    appShared = await createTestApp({ SHARED_WORKER_ENABLED: 'true' });
  });
  afterAll(async () => {
    await appOff.close();
    await appShared.close();
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    await truncateAll();
  });

  const ingest = (app: INestApplication, token: string, path: string, body: unknown) =>
    request(app.getHttpServer())
      .post(`/api/ingest${path}`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Ingest-Contract', '1')
      .send(body as object);
  const next = (app: INestApplication, token: string) => ingest(app, token, '/jobs/next', { types: ['transcribe'] });

  let created = 0;
  /** A queued lesson + transcribe job; created one second apart so the claim order is known. */
  async function queued(userId: string, youtubeId: string): Promise<{ videoId: string; jobId: string }> {
    created += 1;
    const at = new Date(Date.now() - 1_000_000 + created * 1000);
    const videoId = uuidv7();
    const origin = userId === (await libraryAccountIdForTest()) ? 'admin_link' : 'learner';
    await prisma.video.create({ data: { id: videoId, userId, youtubeId, status: 'queued', origin, createdAt: at } });
    const jobId = uuidv7();
    await prisma.job.create({ data: { id: jobId, userId, type: 'transcribe', refId: videoId, createdAt: at } });
    return { videoId, jobId };
  }

  async function device(flags: { servesLibrary?: boolean; isShared?: boolean } = {}) {
    const owner = await createUser(`owner${uuidv7()}@example.com`);
    const d = await createDeviceToken(owner.id);
    await prisma.device.update({ where: { id: d.deviceId }, data: flags });
    return { ownerId: owner.id, ...d };
  }

  it('a serves_library device claims its own and library jobs, oldest first, with sharing off', async () => {
    const libraryId = await libraryAccountIdForTest();
    const d = await device({ servesLibrary: true });
    const other = await createUser('other@example.com');
    const lib = await queued(libraryId, 'libraryaaaa');
    await queued(other.id, 'otheraaaaaa'); // another learner: never for this device
    const own = await queued(d.ownerId, 'ownaaaaaaaa');

    const first = await next(appOff, d.token);
    expect(first.status).toBe(200);
    expect(first.body.jobId).toBe(lib.jobId);
    // envelope: same key set, no account data
    expect(Object.keys(first.body).sort()).toEqual(['attempt', 'jobId', 'payload', 'type']);
    expect(Object.keys(first.body.payload).sort()).toEqual(['config', 'levelEstimate', 'limits', 'quiz', 'youtubeId']);
    expect(JSON.stringify(first.body)).not.toContain(libraryId);
    expect(JSON.stringify(first.body)).not.toContain('library@system.invalid');

    expect((await ingest(appOff, d.token, `/jobs/${lib.jobId}/result`, sampleResult())).status).toBe(204);
    expect((await next(appOff, d.token)).body.jobId).toBe(own.jobId);
    expect((await ingest(appOff, d.token, `/jobs/${own.jobId}/result`, sampleResult())).status).toBe(204);
    expect((await next(appOff, d.token)).status).toBe(204);

    // the result is stored on the library account
    const video = await prisma.video.findUniqueOrThrow({ where: { id: lib.videoId } });
    expect(video).toMatchObject({ userId: libraryId, status: 'ready', title: 'A short talk' });
    expect(await prisma.segment.count({ where: { videoId: lib.videoId } })).toBe(2);
    expect(await prisma.video.count({ where: { userId: d.ownerId, youtubeId: 'libraryaaaa' } })).toBe(0);
  });

  it('a normal device never gets library jobs', async () => {
    const libraryId = await libraryAccountIdForTest();
    const d = await device();
    await queued(libraryId, 'libraryaaaa');
    expect((await next(appOff, d.token)).status).toBe(204);
    expect((await next(appShared, d.token)).status).toBe(204);
  });

  it('a shared device without serves_library gets library jobs only while sharing is on', async () => {
    const libraryId = await libraryAccountIdForTest();
    const d = await device({ isShared: true });
    const lib = await queued(libraryId, 'libraryaaaa');
    expect((await next(appOff, d.token)).status).toBe(204);
    const res = await next(appShared, d.token);
    expect(res.status).toBe(200);
    expect(res.body.jobId).toBe(lib.jobId);
  });

  it('two serves_library devices never claim the same library job', async () => {
    const libraryId = await libraryAccountIdForTest();
    const a = await device({ servesLibrary: true });
    const b = await device({ servesLibrary: true });
    await queued(libraryId, 'libraryaaaa');
    const [ra, rb] = await Promise.all([next(appOff, a.token), next(appOff, b.token)]);
    expect([ra.status, rb.status].sort()).toEqual([200, 204]);
  });
});
