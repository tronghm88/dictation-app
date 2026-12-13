import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { FIXTURE_SEGMENTS, seedFixtureLesson } from '../../prisma/seed-fixture-lesson';
import { expectMatchesContract } from '../contract/openapi-validator';
import { FakeAudioStore } from './fake-audio-store';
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

/**
 * Spec 004 T065 (US5): remove ("Delete completely"), move and return of library lessons
 * (FR-009, FR-009a, FR-009b; research R3, R4). History stays; only the lesson and the
 * progress rows go.
 */
describe('remove, move and return library lessons (spec 004 US5)', () => {
  let app: INestApplication;
  let cookie: string;
  const store = new FakeAudioStore();
  const prisma = testPrisma();
  const http = () => request(app.getHttpServer());
  const auth = (token: string) => `Bearer ${token}`;
  const admin = {
    remove: (id: string, mode: string) =>
      http().post(`/api/admin/library/${id}/remove`).set('Origin', TEST_ORIGIN).set('Cookie', cookie).send({ mode }),
    move: (userId: string, videoIds: string[]) =>
      http().post('/api/admin/library/move').set('Origin', TEST_ORIGIN).set('Cookie', cookie).send({ userId, videoIds }),
    lessons: (userId: string) => http().get(`/api/admin/users/${userId}/lessons`).set('Cookie', cookie),
    detail: (id: string) => http().get(`/api/admin/library/${id}`).set('Cookie', cookie),
  };

  beforeAll(async () => {
    app = await createTestApp({ LIBRARY_ENABLED: 'true' }, { audioStore: store });
  });
  afterAll(async () => {
    await app.close();
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    await truncateAll();
    store.reset();
    await createAdmin();
    cookie = await adminLogin(app);
  });

  /** A library audio lesson (playback file in the store). */
  async function libraryAudioLesson(origin: 'folder_import' | 'moved' = 'folder_import', movedFromUserId?: string) {
    const libraryId = await libraryAccountIdForTest();
    const lib = await seedFixtureLesson(prisma, libraryId, 'libaudio001');
    const audioKey = `audio/${uuidv7()}.m4a`;
    store.put(audioKey, 1234);
    await prisma.video.update({
      where: { id: lib.videoId },
      data: {
        origin,
        movedFromUserId: movedFromUserId ?? null,
        source: 'audio',
        youtubeId: null,
        audioSha256: 'a'.repeat(64),
        audioKey,
        audioBytes: 1234,
      },
    });
    return { ...lib, audioKey, libraryId };
  }

  /** Practises the first sentence through the api: session, attempt, progress; plus a word error. */
  async function practise(token: string, videoId: string, segmentId: string): Promise<void> {
    const session = await http().post('/api/sessions').set('Authorization', auth(token)).send({ videoId });
    expect(session.status).toBe(201);
    const attempt = await http()
      .post('/api/attempts')
      .set('Authorization', auth(token))
      .send({ sessionId: session.body.id, segmentId });
    expect(attempt.status).toBe(201);
    const finish = await http()
      .post(`/api/attempts/${attempt.body.id}/finish`)
      .set('Authorization', auth(token))
      .send({ outcome: 'completed', firstSubmitText: FIXTURE_SEGMENTS[0]!.text });
    expect(finish.status).toBe(200);
    const progress = await http()
      .put(`/api/progress/${videoId}`)
      .set('Authorization', auth(token))
      .send({ currentSegmentIdx: 1 });
    expect([200, 204]).toContain(progress.status);
    await prisma.wordError.create({
      data: { id: uuidv7(), attemptId: attempt.body.id, wordIndex: 0, expected: 'am', typed: 'an', errorType: 'spelling' },
    });
  }

  async function historyCounts(userId: string) {
    const [sessions, attempts, wordErrors, notebook, minutes] = await Promise.all([
      prisma.practiceSession.count({ where: { userId } }),
      prisma.segmentAttempt.count({ where: { session: { userId } } }),
      prisma.wordError.count({ where: { attempt: { session: { userId } } } }),
      prisma.notebookEntry.count({ where: { userId } }),
      prisma.segmentAttempt.aggregate({ where: { session: { userId } }, _sum: { timeSpentMs: true } }),
    ]);
    return { sessions, attempts, wordErrors, notebook, timeSpentMs: minutes._sum.timeSpentMs };
  }

  describe('delete completely (FR-009)', () => {
    it('soft-removes the lesson: audio and progress rows deleted, history and notebook kept, 404 for learners', async () => {
      const a = await loginAs(app, 'a@example.com');
      await prisma.user.update({ where: { id: a.userId }, data: { libraryAccess: true } });
      const lib = await libraryAudioLesson();
      await practise(a.accessToken, lib.videoId, lib.segmentIds[0]!);
      const saved = await http()
        .post('/api/notebook')
        .set('Authorization', auth(a.accessToken))
        .send({ segmentId: lib.segmentIds[0], text: 'I am 20.' });
      expect(saved.status).toBe(201);
      expect(saved.body.sourceRemoved).toBe(false);
      const before = await historyCounts(a.userId);
      expect(before).toMatchObject({ sessions: 1, attempts: 1, wordErrors: 1, notebook: 1 });
      expect(await prisma.lessonProgress.count({ where: { videoId: lib.videoId } })).toBe(1);

      const res = await admin.remove(lib.videoId, 'delete');
      expect(res.status).toBe(200);
      expectMatchesContract(res, 'POST', '/admin/library/{id}/remove');
      expect(res.body).toEqual({ mode: 'delete' });

      const video = await prisma.video.findUniqueOrThrow({ where: { id: lib.videoId } });
      expect(video.removedAt).toBeInstanceOf(Date);
      expect(store.objects.has(lib.audioKey)).toBe(false);
      expect(store.calls).toContainEqual({ method: 'delete', key: lib.audioKey });
      expect(await prisma.lessonProgress.count({ where: { videoId: lib.videoId } })).toBe(0);
      expect(await prisma.segment.count({ where: { videoId: lib.videoId } })).toBe(FIXTURE_SEGMENTS.length);
      // statistics inputs unchanged (minutes, attempts, errors) and the notebook entry stays
      expect(await historyCounts(a.userId)).toEqual(before);

      // learners: gone from the list, 404 on every read
      const list = await http().get('/api/videos').set('Authorization', auth(a.accessToken));
      expect(list.body.map((v: { id: string }) => v.id)).not.toContain(lib.videoId);
      expect((await http().get(`/api/videos/${lib.videoId}/lesson`).set('Authorization', auth(a.accessToken))).status).toBe(404);
      expect((await http().get(`/api/videos/${lib.videoId}/audio`).set('Authorization', auth(a.accessToken))).status).toBe(404);
      const notebook = await http().get('/api/notebook').set('Authorization', auth(a.accessToken));
      expect(notebook.status).toBe(200);
      expect(notebook.body).toHaveLength(1);
      expect(notebook.body[0]).toMatchObject({ text: 'I am 20.', sentenceText: 'I am 20.', sourceRemoved: true });

      // admin: in the removed list only; audit row with ids only
      expect((await http().get('/api/admin/library').set('Cookie', cookie)).body.total).toBe(0);
      const removed = await http().get('/api/admin/library').query({ removed: 'true' }).set('Cookie', cookie);
      expect(removed.body.items.map((i: { id: string }) => i.id)).toEqual([lib.videoId]);
      const audit = await prisma.auditEvent.findMany({ where: { kind: 'library_remove' } });
      expect(audit).toHaveLength(1);
      expect(audit[0]!.detail).toEqual({ videoId: lib.videoId, mode: 'delete' });

      // a second remove: the lesson is no longer an active library lesson
      expect((await admin.remove(lib.videoId, 'delete')).status).toBe(404);
    });

    it('changes nothing when the audio store is down (502 audio_store_unavailable)', async () => {
      const lib = await libraryAudioLesson();
      store.fail('delete');
      const res = await admin.remove(lib.videoId, 'delete');
      expect(res.status).toBe(502);
      expect(res.body.code).toBe('audio_store_unavailable');
      const video = await prisma.video.findUniqueOrThrow({ where: { id: lib.videoId } });
      expect(video.removedAt).toBeNull();
      expect(video.audioKey).toBe(lib.audioKey);
      expect(await prisma.auditEvent.count({ where: { kind: 'library_remove' } })).toBe(0);
    });

    it('404 for a learner lesson, an unknown id; 422 for a wrong mode', async () => {
      const a = await loginAs(app, 'a@example.com');
      const own = await seedFixtureLesson(prisma, a.userId);
      expect((await admin.remove(own.videoId, 'delete')).status).toBe(404);
      expect((await admin.remove(uuidv7(), 'delete')).status).toBe(404);
      const lib = await libraryAudioLesson();
      expect((await admin.remove(lib.videoId, 'archive')).status).toBe(422);
    });
  });

  describe('move (FR-009a)', () => {
    it('lists a learner\'s own lessons with titles and metadata only', async () => {
      const a = await loginAs(app, 'a@example.com');
      const one = await seedFixtureLesson(prisma, a.userId, 'aaaaaaaaaaa');
      const two = await seedFixtureLesson(prisma, a.userId, 'bbbbbbbbbbb');
      const res = await admin.lessons(a.userId);
      expect(res.status).toBe(200);
      expectMatchesContract(res, 'GET', '/admin/users/{id}/lessons');
      expect(res.body.items.map((i: { id: string }) => i.id)).toEqual([two.videoId, one.videoId]);
      expect(Object.keys(res.body.items[0]).sort()).toEqual(['createdAt', 'durationS', 'id', 'source', 'status', 'title']);
      expect((await admin.lessons(await libraryAccountIdForTest())).status).toBe(404);
      expect((await admin.lessons(uuidv7())).status).toBe(404);
    });

    it('moves ready own lessons, all or nothing; the learner keeps them with progress, without library access', async () => {
      const libraryId = await libraryAccountIdForTest();
      const owner = await loginAs(app, 'owner@example.com');
      const other = await loginAs(app, 'other@example.com');
      await prisma.user.update({ where: { id: other.userId }, data: { libraryAccess: true } });
      const one = await seedFixtureLesson(prisma, owner.userId, 'aaaaaaaaaaa');
      const two = await seedFixtureLesson(prisma, owner.userId, 'bbbbbbbbbbb');
      const waiting = await seedFixtureLesson(prisma, owner.userId, 'ccccccccccc');
      await prisma.video.update({ where: { id: waiting.videoId }, data: { status: 'queued' } });
      await practise(owner.accessToken, one.videoId, one.segmentIds[0]!);

      // not ready → 409, nothing moved
      const notReady = await admin.move(owner.userId, [one.videoId, waiting.videoId]);
      expect(notReady.status).toBe(409);
      expectMatchesContract(notReady, 'POST', '/admin/library/move');
      expect(notReady.body.code).toBe('not_ready');
      expect(await prisma.video.count({ where: { userId: libraryId } })).toBe(0);

      // the library already has one of the videos → 409, nothing moved
      const existing = await seedFixtureLesson(prisma, libraryId, 'bbbbbbbbbbb');
      const clash = await admin.move(owner.userId, [one.videoId, two.videoId]);
      expect(clash.status).toBe(409);
      expect(clash.body).toMatchObject({ code: 'already_in_library', videoId: existing.videoId });
      expect(await prisma.video.count({ where: { userId: owner.userId } })).toBe(3);
      await prisma.video.delete({ where: { id: existing.videoId } });

      // another learner's lesson in the list → 404
      const foreign = await seedFixtureLesson(prisma, other.userId, 'ddddddddddd');
      expect((await admin.move(owner.userId, [one.videoId, foreign.videoId])).status).toBe(404);

      const res = await admin.move(owner.userId, [one.videoId, two.videoId]);
      expect(res.status).toBe(200);
      expectMatchesContract(res, 'POST', '/admin/library/move');
      expect(res.body).toEqual({ moved: 2 });
      for (const id of [one.videoId, two.videoId]) {
        expect(await prisma.video.findUniqueOrThrow({ where: { id } })).toMatchObject({
          userId: libraryId,
          movedFromUserId: owner.userId,
          origin: 'moved',
        });
      }
      // no copy: same rows, same sentences
      expect(await prisma.video.count()).toBe(4);
      expect(await prisma.lessonProgress.count({ where: { userId: owner.userId, videoId: one.videoId } })).toBe(1);

      // the owner (no library access) still sees them, labelled library, and can open them
      const list = await http().get('/api/videos').set('Authorization', auth(owner.accessToken));
      const moved = list.body.filter((v: { id: string }) => [one.videoId, two.videoId].includes(v.id));
      expect(moved).toHaveLength(2);
      expect(moved.every((v: { origin: string; canCorrect: boolean }) => v.origin === 'library' && !v.canCorrect)).toBe(true);
      const lesson = await http().get(`/api/videos/${one.videoId}/lesson`).set('Authorization', auth(owner.accessToken));
      expect(lesson.status).toBe(200);
      // a learner with library access sees them as library lessons too
      const otherList = await http().get('/api/videos').set('Authorization', auth(other.accessToken));
      expect(otherList.body.map((v: { id: string }) => v.id)).toEqual(expect.arrayContaining([one.videoId, two.videoId]));

      const admList = await http().get('/api/admin/library').set('Cookie', cookie);
      expect(admList.body.items.find((i: { id: string }) => i.id === one.videoId)).toMatchObject({
        origin: 'moved',
        movedFrom: expect.stringContaining('***'),
      });
      const audit = await prisma.auditEvent.findMany({ where: { kind: 'library_move' } });
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({ targetUserId: owner.userId });
      expect(audit[0]!.detail).toEqual({ fromUserId: owner.userId, videoIds: [one.videoId, two.videoId] });
    });

    it('422 for an empty list; 404 for the library account as learner', async () => {
      const a = await loginAs(app, 'a@example.com');
      expect((await admin.move(a.userId, [])).status).toBe(422);
      expect((await admin.move(await libraryAccountIdForTest(), [uuidv7()])).status).toBe(404);
    });
  });

  describe('return to learner (FR-009b)', () => {
    it('returns a moved lesson with the owner\'s progress; other learners lose access and progress, keep history', async () => {
      const owner = await loginAs(app, 'owner@example.com');
      const other = await loginAs(app, 'other@example.com');
      await prisma.user.update({ where: { id: other.userId }, data: { libraryAccess: true } });
      const lib = await libraryAudioLesson('moved', owner.userId);
      await prisma.video.update({ where: { id: lib.videoId }, data: { tags: ['travel'], cefrLevel: 'B1' } });
      await practise(owner.accessToken, lib.videoId, lib.segmentIds[0]!);
      await practise(other.accessToken, lib.videoId, lib.segmentIds[0]!);
      const otherBefore = await historyCounts(other.userId);

      const res = await admin.remove(lib.videoId, 'return');
      expect(res.status).toBe(200);
      expectMatchesContract(res, 'POST', '/admin/library/{id}/remove');
      expect(res.body).toEqual({ mode: 'return' });

      const video = await prisma.video.findUniqueOrThrow({ where: { id: lib.videoId } });
      expect(video).toMatchObject({
        userId: owner.userId,
        movedFromUserId: null,
        origin: 'learner',
        removedAt: null,
        audioKey: lib.audioKey,
        tags: [],
        cefrLevel: null,
      });
      expect(store.objects.has(lib.audioKey)).toBe(true);
      expect(await prisma.lessonProgress.findMany({ where: { videoId: lib.videoId }, select: { userId: true } })).toEqual([
        { userId: owner.userId },
      ]);
      expect(await historyCounts(other.userId)).toEqual(otherBefore);

      const ownerList = await http().get('/api/videos').set('Authorization', auth(owner.accessToken));
      expect(ownerList.body.find((v: { id: string }) => v.id === lib.videoId)).toMatchObject({ origin: 'mine', canCorrect: true });
      const otherLesson = await http().get(`/api/videos/${lib.videoId}/lesson`).set('Authorization', auth(other.accessToken));
      expect(otherLesson.status).toBe(404);

      const audit = await prisma.auditEvent.findMany({ where: { kind: 'library_return' } });
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({ targetUserId: owner.userId });
      expect(audit[0]!.detail).toEqual({ videoId: lib.videoId, toUserId: owner.userId });
    });

    it('409 cannot_return for a lesson that was not moved', async () => {
      const lib = await libraryAudioLesson();
      const res = await admin.remove(lib.videoId, 'return');
      expect(res.status).toBe(409);
      expectMatchesContract(res, 'POST', '/admin/library/{id}/remove');
      expect(res.body.code).toBe('cannot_return');
    });

    it('when the original learner\'s account was deleted: 409 cannot_return, the detail shows no learner, delete still works', async () => {
      const owner = await loginAs(app, 'owner@example.com');
      const lib = await libraryAudioLesson('moved', owner.userId);
      await prisma.user.delete({ where: { id: owner.userId } });
      expect((await prisma.video.findUniqueOrThrow({ where: { id: lib.videoId } })).movedFromUserId).toBeNull();

      const detail = await admin.detail(lib.videoId);
      expect(detail.body).toMatchObject({ origin: 'moved', movedFrom: null });
      const ret = await admin.remove(lib.videoId, 'return');
      expect(ret.status).toBe(409);
      expect(ret.body.code).toBe('cannot_return');
      expect((await admin.remove(lib.videoId, 'delete')).status).toBe(200);
    });
  });
});
