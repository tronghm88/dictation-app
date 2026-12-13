import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { seedFixtureLesson } from '../../prisma/seed-fixture-lesson';
import { quotaDayDate } from '../../src/common/time/quota-day';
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

/**
 * Spec 002 T052 (US3, FR-027): `DELETE /api/videos/{id}` on a learner's own ready/failed lesson
 * (the route is created by spec 004 T043). An audio lesson's stored audio is deleted first, then
 * the row and everything that cascades from it; the quota is not given back.
 */
describe('DELETE /api/videos/{id} for ready and failed lessons (spec 002 US3)', () => {
  let app: INestApplication;
  const store = new FakeAudioStore();
  const prisma = testPrisma();
  const http = () => request(app.getHttpServer());
  const SHA = 'a'.repeat(64);

  let me: { userId: string; accessToken: string };
  const auth = () => `Bearer ${me.accessToken}`;
  const del = (id: string) => http().delete(`/api/videos/${id}`).set('Authorization', auth());

  /** A ready lesson with segments, vocabulary, a practice session, progress, an attempt and a notebook entry. */
  async function lessonWithLearningData(ownerId: string, audio: boolean): Promise<{ videoId: string; audioKey: string | null }> {
    const { videoId, segmentIds } = await seedFixtureLesson(prisma, ownerId);
    const audioKey = audio ? `audio/${uuidv7()}.m4a` : null;
    if (audio) {
      await prisma.video.update({
        where: { id: videoId },
        data: { source: 'audio', youtubeId: null, audioSha256: SHA, audioKey, audioBytes: 1234, title: 'My recording' },
      });
      store.put(audioKey!, 1234);
    }
    if (ownerId === me.userId) {
      const session = await http().post('/api/sessions').set('Authorization', auth()).send({ videoId });
      expect(session.status).toBe(201);
      const attempt = await http()
        .post('/api/attempts')
        .set('Authorization', auth())
        .send({ sessionId: session.body.id ?? session.body.sessionId, segmentId: segmentIds[0] });
      expect([200, 201]).toContain(attempt.status);
      expect((await http().put(`/api/progress/${videoId}`).set('Authorization', auth()).send({ currentSegmentIdx: 1 })).status).toBe(
        204,
      );
      const vocab = await prisma.vocabItem.findFirstOrThrow({ where: { segment: { videoId } } });
      expect((await http().post('/api/notebook').set('Authorization', auth()).send({ vocabItemId: vocab.id })).status).toBe(201);
    }
    return { videoId, audioKey };
  }

  async function learningRows(videoId: string) {
    const segmentIds = (await prisma.segment.findMany({ where: { videoId }, select: { id: true } })).map((s) => s.id);
    return {
      video: await prisma.video.count({ where: { id: videoId } }),
      segments: segmentIds.length,
      vocab: await prisma.vocabItem.count({ where: { segmentId: { in: segmentIds } } }),
      words: await prisma.videoWords.count({ where: { videoId } }),
      sessions: await prisma.practiceSession.count({ where: { videoId } }),
      progress: await prisma.lessonProgress.count({ where: { videoId } }),
      attempts: await prisma.segmentAttempt.count({ where: { session: { userId: me.userId } } }),
      notebook: await prisma.notebookEntry.count({ where: { userId: me.userId } }),
    };
  }

  beforeAll(async () => {
    app = await createTestApp({}, { audioStore: store });
  });
  afterAll(async () => {
    await app.close();
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    store.reset();
    await truncateAll();
    me = await loginAs(app);
  });

  it('an audio lesson → 204: the object is deleted, then the row and all cascades; the same content can be added again', async () => {
    const { videoId, audioKey } = await lessonWithLearningData(me.userId, true);
    const before = await learningRows(videoId);
    expect(before).toMatchObject({ video: 1, sessions: 1, progress: 1, attempts: 1, notebook: 1 });
    expect(before.segments).toBeGreaterThan(0);

    const res = await del(videoId);
    expect(res.status).toBe(204);
    expect(store.objects.has(audioKey!)).toBe(false);
    expect(store.calls.filter((c) => c.method === 'delete').map((c) => c.key)).toEqual([audioKey]);
    expect(await learningRows(videoId)).toEqual({
      video: 0,
      segments: 0,
      vocab: 0,
      words: 0,
      sessions: 0,
      progress: 0,
      attempts: 0,
      notebook: 0,
    });
    // the unique (user_id, audio_sha256) no longer blocks the same content
    // (the learner upload route of 002 US5 is built separately; the row is what it would insert)
    await prisma.video.create({
      data: { id: uuidv7(), userId: me.userId, source: 'audio', audioSha256: SHA, audioKey: 'audio/new.m4a', status: 'queued' },
    });
  });

  it('a failed audio lesson → 204 and a leftover original upload is deleted too', async () => {
    const videoId = uuidv7();
    const audioKey = `audio/${uuidv7()}.m4a`;
    const uploadKey = `uploads/${me.userId}/${uuidv7()}`;
    await prisma.video.create({
      data: { id: videoId, userId: me.userId, source: 'audio', audioSha256: SHA, audioKey, uploadKey, status: 'failed' },
    });
    store.put(uploadKey, 10);
    expect((await del(videoId)).status).toBe(204);
    expect(store.objects.has(uploadKey)).toBe(false);
    expect(store.calls.filter((c) => c.method === 'delete').map((c) => c.key)).toEqual([audioKey, uploadKey]);
    expect(await prisma.video.count({ where: { id: videoId } })).toBe(0);
  });

  it('a YouTube lesson → 204 (spec 004 contract), nothing is asked of the store', async () => {
    const { videoId } = await lessonWithLearningData(me.userId, false);
    expect((await del(videoId)).status).toBe(204);
    expect(store.calls).toHaveLength(0);
    expect((await learningRows(videoId)).video).toBe(0);
  });

  it('another learner\'s lesson, a library lesson and a lesson moved from me → 404; nothing is deleted', async () => {
    const other = await createUser('other@example.com');
    const libraryId = await libraryAccountIdForTest();
    const othersLesson = await lessonWithLearningData(other.id, true);
    const { videoId: libraryLesson } = await seedFixtureLesson(prisma, libraryId);
    await prisma.video.update({ where: { id: libraryLesson }, data: { origin: 'admin_link' } });
    const { videoId: moved } = await seedFixtureLesson(prisma, libraryId, 'zzzzzzzzzzz');
    await prisma.video.update({ where: { id: moved }, data: { origin: 'moved', movedFromUserId: me.userId } });

    for (const id of [othersLesson.videoId, libraryLesson, moved]) {
      const res = await del(id);
      expect(res.status).toBe(404);
      expect(await prisma.video.count({ where: { id } })).toBe(1);
    }
    expect(store.objects.has(othersLesson.audioKey!)).toBe(true);
    expect(store.calls.filter((c) => c.method === 'delete')).toHaveLength(0);
  });

  it('the quota is not given back', async () => {
    const { videoId } = await lessonWithLearningData(me.userId, true);
    await prisma.lessonQuotaUse.create({
      data: { id: uuidv7(), userId: me.userId, videoId, day: quotaDayDate(new Date(), 'Asia/Ho_Chi_Minh') },
    });
    expect((await del(videoId)).status).toBe(204);
    const uses = await prisma.lessonQuotaUse.findMany({ where: { userId: me.userId } });
    expect(uses).toHaveLength(1);
    expect(uses[0]).toMatchObject({ videoId: null, releasedAt: null });
    const limits = await http().get('/api/me/limits').set('Authorization', auth());
    expect(limits.body.usedToday).toBe(1);
  });

  it('the store cannot delete → 502 audio_store_unavailable and the row is kept', async () => {
    const { videoId, audioKey } = await lessonWithLearningData(me.userId, true);
    store.fail('delete', 'unavailable');
    const res = await del(videoId);
    expect(res.status).toBe(502);
    expect(res.body.code).toBe('audio_store_unavailable');
    expect(store.objects.has(audioKey!)).toBe(true);
    expect(await learningRows(videoId)).toMatchObject({ video: 1, sessions: 1, notebook: 1 });
    // a later try succeeds
    store.clearFailures();
    expect((await del(videoId)).status).toBe(204);
  });
});
