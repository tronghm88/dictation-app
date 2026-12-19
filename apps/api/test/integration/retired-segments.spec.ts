import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { seedFixtureLesson } from '../../prisma/seed-fixture-lesson';
import { loadConfig } from '../../src/common/config/config';
import { practiceAggregates } from '../../src/stats/aggregates';
import {
  adminLogin,
  createAdmin,
  createTestApp,
  disconnectTestPrisma,
  libraryAccountIdForTest,
  loginAs,
  TEST_ORIGIN,
  testPrisma,
  truncateAll,
} from './setup';

/**
 * Spec 005 T018 (research R3): a sentence replaced or deleted by the lesson editor is retired, not
 * deleted. Every route that serves lesson content shows active sentences only; history (attempt
 * totals) keeps the retired rows.
 */
describe('retired sentences on every read path (spec 005 R3)', () => {
  let app: INestApplication;
  const prisma = testPrisma();
  const http = () => request(app.getHttpServer());
  const auth = (token: string) => `Bearer ${token}`;

  beforeAll(async () => {
    app = await createTestApp({ LIBRARY_ENABLED: 'true' });
  });
  afterAll(async () => {
    await app.close();
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    await truncateAll();
  });

  /** Retires the sentence `idx` of a lesson; with `text`, inserts an active replacement with that idx. */
  async function retire(videoId: string, idx: number, text?: string): Promise<{ retiredId: string; newId: string | null }> {
    const old = await prisma.segment.findFirstOrThrow({ where: { videoId, idx, retiredAt: null } });
    await prisma.segment.update({ where: { id: old.id }, data: { retiredAt: new Date() } });
    if (text === undefined) return { retiredId: old.id, newId: null };
    const newId = uuidv7();
    await prisma.segment.create({
      data: {
        id: newId,
        videoId,
        idx,
        start: old.start,
        end: old.end,
        text,
        wordFrom: old.wordFrom,
        wordTo: old.wordTo,
        speechRate: old.speechRate,
        timelineVersion: 1,
        words: text.split(' ').map((w, k) => ({ w, start: old.start + k * 0.1, end: old.start + k * 0.1 + 0.1, score: null })),
        enrichPending: true,
      },
    });
    return { retiredId: old.id, newId };
  }

  /**
   * A library lesson the learner may read: sentence 0 and 3 (3 has vocabulary) replaced by new
   * active rows with the same idx, sentence 9 deleted. Active idx are 0..8.
   */
  async function setup() {
    const libraryId = await libraryAccountIdForTest();
    const learner = await loginAs(app, 'learner@example.com');
    await prisma.user.update({ where: { id: learner.userId }, data: { libraryAccess: true } });
    const lesson = await seedFixtureLesson(prisma, libraryId);
    await prisma.video.update({ where: { id: lesson.videoId }, data: { origin: 'admin_link', timelineVersion: 1 } });
    const r0 = await retire(lesson.videoId, 0, 'I am twenty.');
    const r3 = await retire(lesson.videoId, 3, 'She picked it up.');
    const r9 = await retire(lesson.videoId, 9);
    const retiredIds = [r0.retiredId, r3.retiredId, r9.retiredId];
    const activeIds = (
      await prisma.segment.findMany({ where: { videoId: lesson.videoId, retiredAt: null }, orderBy: { idx: 'asc' } })
    ).map((s) => s.id);
    return { learner, lesson, retiredIds, activeIds, r0, r3, r9 };
  }

  async function startSession(token: string, videoId: string): Promise<string> {
    const res = await http().post('/api/sessions').set('Authorization', auth(token)).send({ videoId });
    expect(res.status).toBe(201);
    return res.body.id as string;
  }

  /** A finished attempt of the learner on `segmentId`, written directly (history). */
  async function finishedAttempt(userId: string, videoId: string, segmentId: string, score: number, endedAt = new Date()) {
    const sessionId = uuidv7();
    await prisma.practiceSession.create({ data: { id: sessionId, userId, videoId } });
    await prisma.segmentAttempt.create({
      data: { id: uuidv7(), sessionId, segmentId, status: 'completed', score, firstSubmitAccuracy: 0.5, endedAt },
    });
  }

  it('GET /videos/{id}/lesson lists active sentences only, in idx order, with their vocabulary only', async () => {
    const { learner, lesson, retiredIds, activeIds, r0, r3 } = await setup();
    const res = await http().get(`/api/videos/${lesson.videoId}/lesson`).set('Authorization', auth(learner.accessToken));
    expect(res.status).toBe(200);
    const ids = (res.body.segments as Array<{ id: string; idx: number }>).map((s) => s.id);
    expect(ids).toEqual(activeIds);
    expect(res.body.segments.map((s: { idx: number }) => s.idx)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    for (const id of retiredIds) expect(JSON.stringify(res.body)).not.toContain(id);
    expect(ids).toContain(r0.newId);
    expect(ids).toContain(r3.newId);
    // no word timings on the learner route (research R4)
    expect(JSON.stringify(res.body)).not.toContain('"words"');
    const vocabSegments = (res.body.segments as Array<{ id: string; vocab: unknown[] }>).filter((s) => s.vocab.length > 0);
    expect(vocabSegments.map((s) => s.id)).not.toContain(r3.retiredId);
    expect(res.body.segmentStatus.map((s: { segmentId: string }) => s.segmentId)).toEqual(activeIds);
    expect(res.body.segmentScore).toHaveLength(activeIds.length);
  });

  it('POST /segments/{id}/report answers 404 for a retired sentence', async () => {
    const { learner, retiredIds, activeIds } = await setup();
    const report = (id: string) =>
      http().post(`/api/segments/${id}/report`).set('Authorization', auth(learner.accessToken)).send({ kind: 'wrong_answer' });
    expect((await report(retiredIds[0]!)).status).toBe(404);
    expect(await prisma.segmentReport.count()).toBe(0);
    expect((await report(activeIds[0]!)).status).toBe(204);
  });

  it('POST /attempts answers 409 lesson_updated for a retired sentence and starts one for an active sentence', async () => {
    const { learner, lesson, retiredIds, activeIds } = await setup();
    const sessionId = await startSession(learner.accessToken, lesson.videoId);
    const start = (segmentId: string) =>
      http().post('/api/attempts').set('Authorization', auth(learner.accessToken)).send({ sessionId, segmentId });

    const retired = await start(retiredIds[0]!);
    expect(retired.status).toBe(409);
    expect(retired.body).toMatchObject({ code: 'lesson_updated', timelineVersion: 1 });
    expect(await prisma.segmentAttempt.count()).toBe(0);
    expect((await start(activeIds[0]!)).status).toBe(201);
  });

  it('PUT /progress/{videoId} accepts only the idx of an active sentence', async () => {
    const { learner, lesson } = await setup();
    const put = (currentSegmentIdx: number) =>
      http().put(`/api/progress/${lesson.videoId}`).set('Authorization', auth(learner.accessToken)).send({ currentSegmentIdx });
    // idx 9 exists only as a retired row
    expect((await put(9)).status).toBe(422);
    expect([200, 204]).toContain((await put(8)).status);
  });

  it('completes the lesson when every active sentence is finished, ignoring retired ones', async () => {
    const { learner, lesson, activeIds } = await setup();
    for (const id of activeIds.slice(0, -1)) await finishedAttempt(learner.userId, lesson.videoId, id, 100);
    const sessionId = await startSession(learner.accessToken, lesson.videoId);
    const attempt = await http()
      .post('/api/attempts')
      .set('Authorization', auth(learner.accessToken))
      .send({ sessionId, segmentId: activeIds[activeIds.length - 1] });
    expect(attempt.status).toBe(201);
    const finish = await http()
      .post(`/api/attempts/${attempt.body.id}/finish`)
      .set('Authorization', auth(learner.accessToken))
      .send({ outcome: 'skipped' });
    expect(finish.status).toBe(200);
    expect(finish.body.lessonCompleted).toBe(true);
  });

  it('GET /stats lists no retired sentence to practise, but keeps its attempts in the totals (history)', async () => {
    const { learner, lesson, r0, activeIds } = await setup();
    const at = new Date(Date.now() - 3_600_000);
    await finishedAttempt(learner.userId, lesson.videoId, r0.retiredId, 20, at);
    await finishedAttempt(learner.userId, lesson.videoId, activeIds[1]!, 50, at);

    const res = await http().get('/api/stats').set('Authorization', auth(learner.accessToken));
    expect(res.status).toBe(200);
    expect(res.body.sentences).toBe(2);
    expect(res.body.hardestSentences.map((h: { segmentId: string }) => h.segmentId)).toEqual([activeIds[1]]);

    const { defaults } = loadConfig({ DATABASE_URL: 'x', JWT_ACCESS_SECRET: 'x'.repeat(32) });
    const window = { from: new Date(Date.now() - 86_400_000), to: new Date(Date.now() + 60_000) };
    const aggregates = await practiceAggregates(prisma, learner.userId, window, defaults);
    expect(aggregates.sentences).toBe(2);
    expect(aggregates.hardestSegmentIds).toEqual([activeIds[1]]);
  });

  it('GET /admin/library/{id} lists active sentences only', async () => {
    const { lesson } = await setup();
    await createAdmin();
    const cookie = await adminLogin(app);
    const res = await http().get(`/api/admin/library/${lesson.videoId}`).set('Cookie', cookie);
    expect(res.status).toBe(200);
    expect(res.body.sentences.map((s: { idx: number }) => s.idx)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(res.body.sentences[0].text).toBe('I am twenty.');
    expect(res.body.sentences[3].text).toBe('She picked it up.');
  });

  it('a suggestion copy takes active sentences only, with their words, and starts at timeline version 0', async () => {
    const learner = await loginAs(app, 'suggester@example.com');
    await prisma.user.update({ where: { id: learner.userId }, data: { libraryAccess: true } });
    const own = await seedFixtureLesson(prisma, learner.userId, 'ownLesson01');
    // a learner's lesson never has retired rows today; the copy must still skip them
    await prisma.video.update({ where: { id: own.videoId }, data: { timelineVersion: 2 } });
    await retire(own.videoId, 3, 'She picked it up.');
    await retire(own.videoId, 9);

    const suggest = await http().post(`/api/videos/${own.videoId}/suggest`).set('Authorization', auth(learner.accessToken));
    expect(suggest.status).toBe(201);
    await createAdmin();
    const cookie = await adminLogin(app);
    const suggestionId = (await prisma.librarySuggestion.findFirstOrThrow()).id;

    const detail = await http().get(`/api/admin/suggestions/${suggestionId}`).set('Cookie', cookie);
    expect(detail.status).toBe(200);
    expect(detail.body.sentences.map((s: { idx: number }) => s.idx)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);

    const approve = await http()
      .post(`/api/admin/suggestions/${suggestionId}/approve`)
      .set('Origin', TEST_ORIGIN)
      .set('Cookie', cookie)
      .send({ categoryId: null, cefrLevel: null, tags: [] });
    expect(approve.status).toBe(200);
    const copy = await prisma.video.findFirstOrThrow({ where: { origin: 'suggestion' } });
    expect(copy.timelineVersion).toBe(0);
    const segs = await prisma.segment.findMany({ where: { videoId: copy.id }, orderBy: { idx: 'asc' } });
    expect(segs.map((s) => s.idx)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(segs.every((s) => s.retiredAt === null && s.timelineVersion === 0)).toBe(true);
    expect(segs[3]).toMatchObject({ text: 'She picked it up.', enrichPending: false });
    expect((segs[3]!.words as Array<{ w: string }>).map((w) => w.w)).toEqual(['She', 'picked', 'it', 'up.']);
    expect(segs[0]!.words).toBeNull();
    // vocabulary of the retired sentence 3 is not copied; that of sentences 6 and 8 is
    const vocab = await prisma.vocabItem.findMany({ where: { segment: { videoId: copy.id } }, include: { segment: true } });
    expect(vocab.map((v) => v.segment.idx).sort()).toEqual([6, 8]);
  });
});
