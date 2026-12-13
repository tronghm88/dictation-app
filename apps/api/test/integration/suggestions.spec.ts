import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { FIXTURE_SEGMENTS, FIXTURE_VOCAB, seedFixtureLesson } from '../../prisma/seed-fixture-lesson';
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
 * Spec 004 T052 (US4): a learner suggests an own ready lesson; the admin reviews, approves (copy,
 * research R4) or rejects it (FR-014 to FR-019, FR-047).
 */
const LEVEL_ESTIMATE = {
  level: 'B1',
  confidence: 'medium',
  reasons: ['Everyday topics with some longer sentences.'],
  hardWords: ['picked up'],
  metrics: { wpm: 140.5, meanWords: 8.2, unclearShare: 0.05, words: 70 },
  promptVersion: 'level-v1',
  model: 'test-model',
  createdAt: '2026-12-13T08:00:00.000Z',
};

afterAll(async () => {
  await disconnectTestPrisma();
});

describe('library suggestions (spec 004 US4)', () => {
  let app: INestApplication;
  let cookie: string;
  const store = new FakeAudioStore();
  const prisma = testPrisma();
  const http = () => request(app.getHttpServer());
  const auth = (token: string) => `Bearer ${token}`;
  const suggest = (token: string, videoId: string) =>
    http().post(`/api/videos/${videoId}/suggest`).set('Authorization', auth(token));
  const adminGet = (path: string) => http().get(`/api/admin${path}`).set('Cookie', cookie);
  const adminPost = (path: string, body: object = {}) =>
    http().post(`/api/admin${path}`).set('Origin', TEST_ORIGIN).set('Cookie', cookie).send(body);
  const approve = (id: string, body: object = { categoryId: null, cefrLevel: null, tags: [] }) =>
    adminPost(`/suggestions/${id}/approve`, body);

  beforeAll(async () => {
    app = await createTestApp({ LIBRARY_ENABLED: 'true' }, { audioStore: store });
  });
  afterAll(async () => {
    await app.close();
  });
  beforeEach(async () => {
    await truncateAll();
    store.reset();
    await createAdmin();
    cookie = await adminLogin(app);
  });

  /** A learner with library access and one own ready lesson (with an estimate). */
  async function learner(email: string, youtubeId = 'sameVideo01') {
    const user = await loginAs(app, email);
    await prisma.user.update({ where: { id: user.userId }, data: { libraryAccess: true } });
    const lesson = await seedFixtureLesson(prisma, user.userId, youtubeId);
    await prisma.video.update({ where: { id: lesson.videoId }, data: { levelEstimate: LEVEL_ESTIMATE } });
    return { ...user, lesson };
  }

  async function videoOf(token: string, id: string) {
    const list = await http().get('/api/videos').set('Authorization', auth(token));
    expect(list.status).toBe(200);
    return (list.body as Array<{ id: string; suggestion: unknown }>).find((v) => v.id === id);
  }

  describe('POST /videos/{id}/suggest', () => {
    it('creates one pending suggestion for an own ready lesson; the lesson shows it', async () => {
      const a = await learner('a@example.com');
      const res = await suggest(a.accessToken, a.lesson.videoId);
      expect(res.status).toBe(201);
      expectMatchesContract(res, 'POST', '/videos/{id}/suggest');
      expect(res.body).toEqual({ status: 'pending' });
      const rows = await prisma.librarySuggestion.findMany();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ userId: a.userId, videoId: a.lesson.videoId, status: 'pending' });
      expect((await videoOf(a.accessToken, a.lesson.videoId))?.suggestion).toEqual({ status: 'pending' });

      const again = await suggest(a.accessToken, a.lesson.videoId);
      expect(again.status).toBe(409);
      expectMatchesContract(again, 'POST', '/videos/{id}/suggest');
      expect(again.body.code).toBe('already_suggested');
      expect(await prisma.librarySuggestion.count()).toBe(1);
    });

    it('answers 404 without library access, for another learner\'s lesson and for unknown ids', async () => {
      const a = await learner('a@example.com');
      const b = await learner('b@example.com', 'otherVideo1');
      await prisma.user.update({ where: { id: b.userId }, data: { libraryAccess: false } });
      expect((await suggest(b.accessToken, b.lesson.videoId)).status).toBe(404);
      expect((await suggest(a.accessToken, b.lesson.videoId)).status).toBe(404);
      expect((await suggest(a.accessToken, uuidv7())).status).toBe(404);
      expect((await suggest(a.accessToken, 'not-a-uuid')).status).toBe(404);
      expect(await prisma.librarySuggestion.count()).toBe(0);
    });

    it('answers 409 not_ready for a lesson that is not ready', async () => {
      const a = await learner('a@example.com');
      await prisma.video.update({ where: { id: a.lesson.videoId }, data: { status: 'failed' } });
      const res = await suggest(a.accessToken, a.lesson.videoId);
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('not_ready');
    });

    it('answers 409 already_in_library when the library has this YouTube video', async () => {
      const a = await learner('a@example.com');
      await seedFixtureLesson(prisma, await libraryAccountIdForTest(), 'sameVideo01');
      const res = await suggest(a.accessToken, a.lesson.videoId);
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('already_in_library');
      expect(await prisma.librarySuggestion.count()).toBe(0);
    });
  });

  it('answers 404 while the library is switched off', async () => {
    const off = await createTestApp({}, { audioStore: store });
    try {
      const user = await loginAs(off, 'off@example.com');
      await prisma.user.update({ where: { id: user.userId }, data: { libraryAccess: true } });
      const lesson = await seedFixtureLesson(prisma, user.userId);
      const res = await request(off.getHttpServer())
        .post(`/api/videos/${lesson.videoId}/suggest`)
        .set('Authorization', auth(user.accessToken));
      expect(res.status).toBe(404);
    } finally {
      await off.close();
    }
  });

  describe('admin review', () => {
    it('lists suggestions with the masked email, the estimate and pendingCount; detail has the sentences', async () => {
      const a = await learner('nelly@example.com');
      await prisma.segment.updateMany({ where: { videoId: a.lesson.videoId, idx: 0 }, data: { editedText: 'I am 21.' } });
      expect((await suggest(a.accessToken, a.lesson.videoId)).status).toBe(201);

      const list = await adminGet('/suggestions?status=pending');
      expect(list.status).toBe(200);
      expectMatchesContract(list, 'GET', '/admin/suggestions');
      expect(list.body.pendingCount).toBe(1);
      expect(list.body.items).toHaveLength(1);
      const item = list.body.items[0];
      expect(item).toMatchObject({
        status: 'pending',
        learner: 'n***@example.com',
        lesson: { id: a.lesson.videoId, source: 'youtube' },
        levelEstimate: { level: 'B1', confidence: 'medium' },
      });
      expect(JSON.stringify(list.body)).not.toContain('nelly@');

      const detail = await adminGet(`/suggestions/${item.id}`);
      expect(detail.status).toBe(200);
      expectMatchesContract(detail, 'GET', '/admin/suggestions/{id}');
      expect(detail.body.sentences).toHaveLength(FIXTURE_SEGMENTS.length);
      expect(detail.body.sentences[0]).toEqual({ idx: 0, text: 'I am 21.', translationVi: FIXTURE_SEGMENTS[0]!.translationVi });

      expect((await adminGet(`/suggestions/${uuidv7()}`)).status).toBe(404);
      expect((await adminGet('/suggestions?status=other')).status).toBe(400);
      const none = await adminGet('/suggestions?status=approved');
      expect(none.body).toEqual({ items: [], pendingCount: 1 });
    });

    it('approve copies the lesson with new ids, applies the meta, keeps the learner lesson, auto-rejects the others', async () => {
      const libraryId = await libraryAccountIdForTest();
      const a = await learner('a@example.com');
      const b = await learner('b@example.com');
      await prisma.segment.updateMany({ where: { videoId: a.lesson.videoId, idx: 0 }, data: { editedText: 'I am 21.' } });
      await prisma.lessonProgress.create({ data: { userId: a.userId, videoId: a.lesson.videoId, currentSegmentIdx: 4 } });
      expect((await suggest(a.accessToken, a.lesson.videoId)).status).toBe(201);
      expect((await suggest(b.accessToken, b.lesson.videoId)).status).toBe(201);
      const [sa, sb] = await Promise.all([
        prisma.librarySuggestion.findFirstOrThrow({ where: { userId: a.userId } }),
        prisma.librarySuggestion.findFirstOrThrow({ where: { userId: b.userId } }),
      ]);
      const category = await prisma.libraryCategory.create({ data: { id: uuidv7(), name: 'Business', position: 1 } });

      const res = await approve(sa.id, { categoryId: category.id, cefrLevel: 'B1', tags: [' Job  Interview ', 'job interview', 'Travel'] });
      expect(res.status).toBe(200);
      expectMatchesContract(res, 'POST', '/admin/suggestions/{id}/approve');
      expect(res.body.autoRejected).toBe(1);
      const copyId = res.body.libraryVideoId as string;
      expect(copyId).not.toBe(a.lesson.videoId);

      // the library row
      const copy = await prisma.video.findUniqueOrThrow({ where: { id: copyId } });
      const original = await prisma.video.findUniqueOrThrow({ where: { id: a.lesson.videoId } });
      expect(copy).toMatchObject({
        userId: libraryId,
        origin: 'suggestion',
        status: 'ready',
        source: 'youtube',
        youtubeId: 'sameVideo01',
        title: original.title,
        durationS: original.durationS,
        categoryId: category.id,
        cefrLevel: 'B1',
        tags: ['job interview', 'travel'],
        levelEstimate: LEVEL_ESTIMATE,
        movedFromUserId: null,
        removedAt: null,
      });

      // words, segments (edited text folded in), vocabulary: same content, new ids
      const words = await prisma.videoWords.findMany({ where: { videoId: { in: [copyId, a.lesson.videoId] } } });
      expect(words).toHaveLength(2);
      expect(words[0]!.data).toEqual(words[1]!.data);
      const segs = await prisma.segment.findMany({ where: { videoId: copyId }, orderBy: { idx: 'asc' } });
      expect(segs).toHaveLength(FIXTURE_SEGMENTS.length);
      expect(segs[0]).toMatchObject({ text: 'I am 21.', editedText: null });
      expect(segs[1]).toMatchObject({ text: FIXTURE_SEGMENTS[1]!.text, translationVi: FIXTURE_SEGMENTS[1]!.translationVi });
      expect(segs.map((s) => s.id).some((id) => a.lesson.segmentIds.includes(id))).toBe(false);
      const vocab = await prisma.vocabItem.findMany({ where: { segment: { videoId: copyId } }, include: { segment: true } });
      expect(vocab).toHaveLength(FIXTURE_VOCAB.length);
      expect(vocab.map((v) => v.segment.idx).sort()).toEqual(FIXTURE_VOCAB.map((v) => v.segmentIdx).sort());
      const oldVocab = await prisma.vocabItem.findMany({ where: { segment: { videoId: a.lesson.videoId } } });
      expect(vocab.some((v) => oldVocab.some((o) => o.id === v.id))).toBe(false);
      const ranges = await prisma.$queryRaw<Array<{ r: string }>>`
        SELECT word_range::text AS r FROM vocab_items v JOIN segments s ON s.id = v.segment_id
        WHERE s.video_id = ${copyId}::uuid ORDER BY s.idx`;
      expect(ranges.map((r) => r.r)).toEqual(FIXTURE_VOCAB.map((v) => `[${v.wordFrom},${v.wordTo + 1})`));

      // the learner's own lesson and progress are unchanged
      const ownSeg = await prisma.segment.findFirstOrThrow({ where: { videoId: a.lesson.videoId, idx: 0 } });
      expect(ownSeg).toMatchObject({ text: FIXTURE_SEGMENTS[0]!.text, editedText: 'I am 21.' });
      expect(await prisma.video.findUniqueOrThrow({ where: { id: a.lesson.videoId } })).toMatchObject({
        userId: a.userId,
        origin: 'learner',
        categoryId: null,
        tags: [],
      });
      expect(await prisma.lessonProgress.findMany({ where: { videoId: copyId } })).toHaveLength(0);
      expect(
        await prisma.lessonProgress.findUniqueOrThrow({ where: { userId_videoId: { userId: a.userId, videoId: a.lesson.videoId } } }),
      ).toMatchObject({ currentSegmentIdx: 4 });

      // decisions and what the learners see
      expect(await prisma.librarySuggestion.findUniqueOrThrow({ where: { id: sa.id } })).toMatchObject({
        status: 'approved',
        libraryVideoId: copyId,
        autoRejected: false,
      });
      expect(await prisma.librarySuggestion.findUniqueOrThrow({ where: { id: sb.id } })).toMatchObject({
        status: 'rejected',
        autoRejected: true,
      });
      expect((await videoOf(a.accessToken, a.lesson.videoId))?.suggestion).toEqual({ status: 'approved' });
      expect((await videoOf(b.accessToken, b.lesson.videoId))?.suggestion).toEqual({ status: 'rejected' });
      // the copy is a library lesson for learners with access, without a suggestion state
      const libItem = await videoOf(b.accessToken, copyId);
      expect(libItem).toMatchObject({ origin: 'library', level: 'B1', tags: ['job interview', 'travel'], suggestion: null });

      // audit
      const audit = await prisma.auditEvent.findMany({ where: { kind: 'suggestion_approve' } });
      expect(audit).toHaveLength(1);
      expect(audit[0]!.detail).toEqual({
        suggestionId: sa.id,
        videoId: a.lesson.videoId,
        libraryVideoId: copyId,
        autoRejectedIds: [sb.id],
      });

      // a second decision
      const again = await approve(sa.id);
      expect(again.status).toBe(409);
      expect(again.body.code).toBe('status_changed');
      const rejectAuto = await adminPost(`/suggestions/${sb.id}/reject`);
      expect(rejectAuto.status).toBe(409);
      expect(rejectAuto.body.code).toBe('status_changed');
      expect(await prisma.video.count({ where: { userId: libraryId } })).toBe(1);
    });

    it('approve of an audio lesson copies the stored audio to a new key', async () => {
      const libraryId = await libraryAccountIdForTest();
      const a = await learner('a@example.com');
      await prisma.video.update({
        where: { id: a.lesson.videoId },
        data: { source: 'audio', youtubeId: null, audioSha256: 'a'.repeat(64), audioKey: 'audio/own.m4a', audioBytes: 5 },
      });
      store.put('audio/own.m4a', Buffer.from('hello'));
      expect((await suggest(a.accessToken, a.lesson.videoId)).status).toBe(201);
      const s = await prisma.librarySuggestion.findFirstOrThrow();

      const res = await approve(s.id);
      expect(res.status).toBe(200);
      const copy = await prisma.video.findUniqueOrThrow({ where: { id: res.body.libraryVideoId } });
      expect(copy).toMatchObject({ userId: libraryId, source: 'audio', audioSha256: 'a'.repeat(64), youtubeId: null });
      expect(copy.audioKey).toMatch(/^audio\/[0-9a-f-]{36}\.m4a$/);
      expect(copy.audioKey).not.toBe('audio/own.m4a');
      expect(store.objects.get(copy.audioKey!)?.body.toString()).toBe('hello');
      expect(store.objects.has('audio/own.m4a')).toBe(true);
    });

    it('approve changes nothing when the audio store fails', async () => {
      const a = await learner('a@example.com');
      await prisma.video.update({
        where: { id: a.lesson.videoId },
        data: { source: 'audio', youtubeId: null, audioSha256: 'b'.repeat(64), audioKey: 'audio/own.m4a' },
      });
      store.put('audio/own.m4a', 5);
      expect((await suggest(a.accessToken, a.lesson.videoId)).status).toBe(201);
      const s = await prisma.librarySuggestion.findFirstOrThrow();
      store.fail('copy');

      const res = await approve(s.id);
      expect(res.status).toBe(502);
      expect(res.body.code).toBe('audio_store_unavailable');
      expect(await prisma.video.count({ where: { userId: await libraryAccountIdForTest() } })).toBe(0);
      expect((await prisma.librarySuggestion.findUniqueOrThrow({ where: { id: s.id } })).status).toBe('pending');
      expect([...store.objects.keys()]).toEqual(['audio/own.m4a']);
      expect(await prisma.auditEvent.count({ where: { kind: 'suggestion_approve' } })).toBe(0);
    });

    it('approve answers 409 already_in_library and rejects the suggestion when the library got the video', async () => {
      const a = await learner('a@example.com');
      expect((await suggest(a.accessToken, a.lesson.videoId)).status).toBe(201);
      const s = await prisma.librarySuggestion.findFirstOrThrow();
      const lib = await seedFixtureLesson(prisma, await libraryAccountIdForTest(), 'sameVideo01');

      const res = await approve(s.id);
      expect(res.status).toBe(409);
      expectMatchesContract(res, 'POST', '/admin/suggestions/{id}/approve');
      expect(res.body).toMatchObject({ code: 'already_in_library', videoId: lib.videoId });
      expect(await prisma.librarySuggestion.findUniqueOrThrow({ where: { id: s.id } })).toMatchObject({
        status: 'rejected',
        autoRejected: true,
      });
      expect(await prisma.auditEvent.count({ where: { kind: 'suggestion_reject' } })).toBe(1);
    });

    it('approve checks the meta: unknown category → 404 category_not_found, bad tags → 422 invalid_tags', async () => {
      const a = await learner('a@example.com');
      expect((await suggest(a.accessToken, a.lesson.videoId)).status).toBe(201);
      const s = await prisma.librarySuggestion.findFirstOrThrow();

      const unknown = await approve(s.id, { categoryId: uuidv7(), cefrLevel: null, tags: [] });
      expect(unknown.status).toBe(404);
      expect(unknown.body.code).toBe('category_not_found');
      const tooMany = await approve(s.id, { categoryId: null, cefrLevel: null, tags: Array.from({ length: 11 }, (_, i) => `t${i}`) });
      expect(tooMany.status).toBe(422);
      expect(tooMany.body.code).toBe('invalid_tags');
      expect((await prisma.librarySuggestion.findUniqueOrThrow({ where: { id: s.id } })).status).toBe('pending');
    });

    it('reject: nothing is added, the learner sees it, a second decision is refused, audit row', async () => {
      const a = await learner('a@example.com');
      expect((await suggest(a.accessToken, a.lesson.videoId)).status).toBe(201);
      const s = await prisma.librarySuggestion.findFirstOrThrow();

      const res = await adminPost(`/suggestions/${s.id}/reject`);
      expect(res.status).toBe(200);
      expectMatchesContract(res, 'POST', '/admin/suggestions/{id}/reject');
      expect(await prisma.video.count({ where: { userId: await libraryAccountIdForTest() } })).toBe(0);
      expect((await videoOf(a.accessToken, a.lesson.videoId))?.suggestion).toEqual({ status: 'rejected' });
      const audit = await prisma.auditEvent.findMany({ where: { kind: 'suggestion_reject' } });
      expect(audit).toHaveLength(1);
      expect(audit[0]!.detail).toEqual({ suggestionId: s.id, videoId: a.lesson.videoId });
      expect(audit[0]!.adminId).not.toBeNull();

      const again = await adminPost(`/suggestions/${s.id}/reject`);
      expect(again.status).toBe(409);
      expect(again.body.code).toBe('status_changed');
      expect((await approve(s.id)).status).toBe(409);

      // after a rejection the learner may suggest the lesson again
      expect((await suggest(a.accessToken, a.lesson.videoId)).status).toBe(201);
      expect((await videoOf(a.accessToken, a.lesson.videoId))?.suggestion).toEqual({ status: 'pending' });
    });

    it('needs an admin session (learner token is refused)', async () => {
      const a = await learner('a@example.com');
      const res = await http().get('/api/admin/suggestions').set('Authorization', auth(a.accessToken));
      expect(res.status).toBe(401);
    });
  });
});
