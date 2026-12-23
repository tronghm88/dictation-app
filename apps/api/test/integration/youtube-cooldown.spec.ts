import type { INestApplication } from '@nestjs/common';
import { uuidv7 } from 'uuidv7';
import { FakeAudioStore } from './fake-audio-store';
import { createCategory, ingestClient, libraryDevice, seedImport } from './playlist-fixture';
import {
  createTestApp,
  disconnectTestPrisma,
  libraryAccountIdForTest,
  TestClock,
  testPrisma,
  truncateAll,
} from './setup';

const HOUR = 3_600_000;

/**
 * Spec 006 T060 (research R6, contracts/ingest-api-delta.md §3, §5): `youtube_limited` puts the
 * job back without counting the attempt and starts a per-device cool-down (24 h, doubled for each
 * start in the last 7 days, capped); while it is active the device gets no YouTube job.
 */
describe('YouTube cool-down (spec 006 US3)', () => {
  let app: INestApplication;
  const clock = new TestClock();
  const store = new FakeAudioStore();
  const prisma = testPrisma();
  const ingest = () => ingestClient(app);
  const limited = { error: 'HTTP Error 429: Too Many Requests', retryable: true, code: 'youtube_limited' };

  beforeAll(async () => {
    app = await createTestApp({}, { clock, audioStore: store });
  });
  afterAll(async () => {
    await app.close();
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    await truncateAll();
    clock.reset();
  });

  async function youtubeJob(youtubeId = 'ytVideo0001'): Promise<string> {
    const libraryId = await libraryAccountIdForTest();
    const videoId = uuidv7();
    await prisma.video.create({ data: { id: videoId, userId: libraryId, youtubeId, status: 'queued', origin: 'admin_link' } });
    const jobId = uuidv7();
    await prisma.job.create({ data: { id: jobId, userId: libraryId, type: 'transcribe', refId: videoId } });
    return jobId;
  }
  const expectAbout = (iso: string, expectedMs: number) =>
    expect(Math.abs(new Date(iso).getTime() - expectedMs)).toBeLessThan(5000);

  it('fail youtube_limited → job queued, attempt not counted, 200 { cooldownUntil } = now + 24 h', async () => {
    const device = await libraryDevice(prisma);
    const jobId = await youtubeJob();
    expect((await ingest().next(device.token)).body.jobId).toBe(jobId);
    const res = await ingest().fail(device.token, jobId, limited);
    expect(res.status).toBe(200);
    expect(Object.keys(res.body)).toEqual(['cooldownUntil']);
    expectAbout(res.body.cooldownUntil, clock.now().getTime() + 24 * HOUR);
    expect(await prisma.job.findUniqueOrThrow({ where: { id: jobId } })).toMatchObject({
      status: 'queued',
      attempts: 0,
      errorCode: 'youtube_limited',
    });
    const d = await prisma.device.findUniqueOrThrow({ where: { id: device.deviceId } });
    expect(d.youtubeCooldownUntil?.toISOString()).toBe(res.body.cooldownUntil);
    expect(d.youtubeCooldownStarts).toHaveLength(1);
    // a repeated call gives the same answer and does not start a second cool-down
    const again = await ingest().fail(device.token, jobId, limited);
    expect(again.status).toBe(200);
    expect(again.body.cooldownUntil).toBe(res.body.cooldownUntil);
    expect((await prisma.device.findUniqueOrThrow({ where: { id: device.deviceId } })).youtubeCooldownStarts).toHaveLength(1);
  });

  it('a second one within 7 days doubles; starts older than 7 days are dropped', async () => {
    const device = await libraryDevice(prisma);
    const jobId = await youtubeJob();
    await ingest().next(device.token);
    await ingest().fail(device.token, jobId, limited);
    clock.advanceHours(25); // the first cool-down is over
    expect((await ingest().next(device.token)).body.jobId).toBe(jobId);
    const second = await ingest().fail(device.token, jobId, limited);
    expectAbout(second.body.cooldownUntil, clock.now().getTime() + 48 * HOUR);

    clock.advanceHours(8 * 24); // both starts are older than 7 days now
    await ingest().next(device.token);
    const third = await ingest().fail(device.token, jobId, limited);
    expectAbout(third.body.cooldownUntil, clock.now().getTime() + 24 * HOUR);
    expect((await prisma.device.findUniqueOrThrow({ where: { id: device.deviceId } })).youtubeCooldownStarts).toHaveLength(1);
  });

  it('is capped at YOUTUBE_COOLDOWN_MAX_DAYS', async () => {
    const device = await libraryDevice(prisma);
    const now = clock.now().getTime();
    await prisma.device.update({
      where: { id: device.deviceId },
      data: { youtubeCooldownStarts: [new Date(now - 100 * HOUR), new Date(now - 80 * HOUR), new Date(now - 60 * HOUR)] },
    });
    const jobId = await youtubeJob();
    await ingest().next(device.token);
    const res = await ingest().fail(device.token, jobId, limited);
    // 24 h × 2^3 = 192 h > 7 days
    expectAbout(res.body.cooldownUntil, clock.now().getTime() + 7 * 24 * HOUR);
  });

  it('while active the device gets no transcribe or list_youtube_source job but still transcribe_audio; other devices are not affected', async () => {
    const device = await libraryDevice(prisma);
    const other = await libraryDevice(prisma);
    await prisma.device.update({ where: { id: device.deviceId }, data: { youtubeCooldownUntil: new Date(clock.now().getTime() + HOUR) } });
    const libraryId = await libraryAccountIdForTest();
    const youtube = await youtubeJob();
    const { importId } = await seedImport(prisma, { categoryId: await createCategory(prisma, 'Business'), state: 'listing' });
    const listing = uuidv7();
    await prisma.job.create({ data: { id: listing, userId: libraryId, type: 'list_youtube_source', refId: importId } });
    // a learner upload of the device owner
    const uploadKey = `uploads/${device.ownerId}/${uuidv7()}`;
    store.put(uploadKey, 16, 'audio/mpeg');
    const audioVideo = uuidv7();
    await prisma.video.create({
      data: { id: audioVideo, userId: device.ownerId, source: 'audio', audioSha256: 'a'.repeat(64), uploadKey, status: 'queued', title: 'Talk' },
    });
    const audioJob = uuidv7();
    await prisma.job.create({ data: { id: audioJob, userId: device.ownerId, type: 'transcribe_audio', refId: audioVideo } });

    expect((await ingest().next(device.token, ['transcribe', 'list_youtube_source'])).status).toBe(204);
    const audio = await ingest().next(device.token, ['transcribe', 'list_youtube_source', 'transcribe_audio']);
    expect(audio.body).toMatchObject({ jobId: audioJob, type: 'transcribe_audio' });
    expect((await ingest().next(other.token, ['transcribe'])).body.jobId).toBe(youtube);

    // after the end the device gets YouTube jobs again
    clock.advanceHours(2);
    const after = await ingest().next(device.token, ['list_youtube_source']);
    expect(after.body).toMatchObject({ jobId: listing, type: 'list_youtube_source' });
    expect(await prisma.job.findUniqueOrThrow({ where: { id: listing } })).toMatchObject({ status: 'processing', deviceId: device.deviceId });
  });
});
