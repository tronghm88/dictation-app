import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { FIXTURE_SEGMENTS, seedFixtureLesson } from '../../prisma/seed-fixture-lesson';
import { expectMatchesContract } from '../contract/openapi-validator';
import {
  createTestApp,
  disconnectTestPrisma,
  libraryAccountIdForTest,
  loginAs,
  testPrisma,
  truncateAll,
} from './setup';

/**
 * Spec 004 T021: two learners practise one library lesson; their learning data stays their own
 * (FR-003), library sentences are read-only (FR-030a), and the list labels lessons (FR-005).
 */
describe('practising a library lesson (spec 004 US1)', () => {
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

  async function setup() {
    const libraryId = await libraryAccountIdForTest();
    const a = await loginAs(app, 'a@example.com');
    const b = await loginAs(app, 'b@example.com');
    await prisma.user.updateMany({ where: { id: { in: [a.userId, b.userId] } }, data: { libraryAccess: true } });
    const lib = await seedFixtureLesson(prisma, libraryId);
    await prisma.video.update({ where: { id: lib.videoId }, data: { origin: 'admin_link' } });
    const own = await seedFixtureLesson(prisma, a.userId, 'ownlessonaa');
    return { libraryId, a, b, lib, own };
  }

  /** Starts a session and finishes the first sentence as `completed`. */
  async function practiseFirstSentence(token: string, videoId: string, segmentId: string): Promise<void> {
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
  }

  it('keeps attempts, progress, notebook entries and reports per learner', async () => {
    const { a, b, lib } = await setup();
    const segmentId = lib.segmentIds[0]!;

    await practiseFirstSentence(a.accessToken, lib.videoId, segmentId);
    const note = await http()
      .post('/api/notebook')
      .set('Authorization', auth(a.accessToken))
      .send({ segmentId, text: 'I am 20.' });
    expect(note.status).toBe(201);
    const report = await http()
      .post(`/api/segments/${segmentId}/report`)
      .set('Authorization', auth(a.accessToken))
      .send({ kind: 'wrong_answer' });
    expect(report.status).toBe(204);

    // learner A has data; learner B has none
    const countFor = async (userId: string) => ({
      sessions: await prisma.practiceSession.count({ where: { userId, videoId: lib.videoId } }),
      attempts: await prisma.segmentAttempt.count({ where: { session: { userId } } }),
      progress: await prisma.lessonProgress.count({ where: { userId, videoId: lib.videoId } }),
      notebook: await prisma.notebookEntry.count({ where: { userId } }),
      reports: await prisma.segmentReport.count({ where: { userId } }),
    });
    expect(await countFor(a.userId)).toEqual({ sessions: 1, attempts: 1, progress: 1, notebook: 1, reports: 1 });
    expect(await countFor(b.userId)).toEqual({ sessions: 0, attempts: 0, progress: 0, notebook: 0, reports: 0 });

    // B sees a fresh lesson; A sees their own progress
    const bLesson = await http().get(`/api/videos/${lib.videoId}/lesson`).set('Authorization', auth(b.accessToken));
    expect(bLesson.status).toBe(200);
    expect(bLesson.body.progress.currentSegmentIdx).toBe(0);
    expect(bLesson.body.segmentStatus.every((s: { status: string }) => s.status === 'none')).toBe(true);
    expect(bLesson.body.video).toMatchObject({ origin: 'library', canCorrect: false });
    const aLesson = await http().get(`/api/videos/${lib.videoId}/lesson`).set('Authorization', auth(a.accessToken));
    expect(aLesson.body.progress.currentSegmentIdx).toBe(1);
    expect(aLesson.body.segmentStatus[0].status).toBe('completed');
    const bNotebook = await http().get('/api/notebook').set('Authorization', auth(b.accessToken));
    expect(bNotebook.status).toBe(200);
    expect(JSON.stringify(bNotebook.body)).not.toContain('I am 20.');

    // B practises too: two learners, two sets of rows on one lesson
    await practiseFirstSentence(b.accessToken, lib.videoId, segmentId);
    expect(await prisma.practiceSession.count({ where: { videoId: lib.videoId } })).toBe(2);
    expect(await prisma.lessonProgress.count({ where: { videoId: lib.videoId } })).toBe(2);
  });

  it('attempts answer 404 once the lesson is no longer readable: access turned off, or the lesson removed (security review L4)', async () => {
    const { a, b, lib } = await setup();
    const segmentId = lib.segmentIds[0]!;

    /** Session and in-progress attempt on the library lesson, while it is readable. */
    async function openAttempt(token: string) {
      const session = await http().post('/api/sessions').set('Authorization', auth(token)).send({ videoId: lib.videoId });
      expect(session.status).toBe(201);
      const attempt = await http()
        .post('/api/attempts')
        .set('Authorization', auth(token))
        .send({ sessionId: session.body.id, segmentId });
      expect(attempt.status).toBe(201);
      return { sessionId: session.body.id as string, attemptId: attempt.body.id as string };
    }
    async function expectAllNotFound(token: string, ids: { sessionId: string; attemptId: string }) {
      const start = await http().post('/api/attempts').set('Authorization', auth(token)).send({ sessionId: ids.sessionId, segmentId });
      expect(start.status).toBe(404);
      const save = await http()
        .patch(`/api/attempts/${ids.attemptId}`)
        .set('Authorization', auth(token))
        .send({ replaysFull: 1 });
      expect(save.status).toBe(404);
      const finish = await http()
        .post(`/api/attempts/${ids.attemptId}/finish`)
        .set('Authorization', auth(token))
        .send({ outcome: 'completed', firstSubmitText: FIXTURE_SEGMENTS[0]!.text });
      expect(finish.status).toBe(404);
      // nothing was graded
      const row = await prisma.segmentAttempt.findUniqueOrThrow({ where: { id: ids.attemptId } });
      expect(row).toMatchObject({ status: 'in_progress', score: null, firstSubmitAccuracy: null, replaysFull: 0 });
    }

    const aIds = await openAttempt(a.accessToken);
    const bIds = await openAttempt(b.accessToken);

    // A loses library access
    await prisma.user.update({ where: { id: a.userId }, data: { libraryAccess: false } });
    await expectAllNotFound(a.accessToken, aIds);

    // the admin removes the lesson: B (still with access) cannot practise it either
    await prisma.video.update({ where: { id: lib.videoId }, data: { removedAt: new Date() } });
    await expectAllNotFound(b.accessToken, bIds);
  });

  it('refuses to correct a library sentence with 403 library_read_only; own sentences still work', async () => {
    const { a, lib, own } = await setup();
    const res = await http()
      .patch(`/api/segments/${lib.segmentIds[0]}`)
      .set('Authorization', auth(a.accessToken))
      .send({ editedText: 'changed words' });
    expect(res.status).toBe(403);
    expectMatchesContract(res, 'PATCH', '/segments/{id}');
    expect(res.body.code).toBe('library_read_only');
    expect((await prisma.segment.findUniqueOrThrow({ where: { id: lib.segmentIds[0] } })).editedText).toBeNull();

    const mine = await http()
      .patch(`/api/segments/${own.segmentIds[0]}`)
      .set('Authorization', auth(a.accessToken))
      .send({ editedText: 'I am twenty.' });
    expect(mine.status).toBe(200);
  });

  it('a learner without library access gets 404 on a library sentence, not 403', async () => {
    const { lib } = await setup();
    const c = await loginAs(app, 'c@example.com');
    const res = await http()
      .patch(`/api/segments/${lib.segmentIds[0]}`)
      .set('Authorization', auth(c.accessToken))
      .send({ editedText: 'changed words' });
    expect(res.status).toBe(404);
  });

  it('labels lessons in GET /videos and filters by origin', async () => {
    const { a, lib, own } = await setup();
    const all = await http().get('/api/videos').set('Authorization', auth(a.accessToken));
    expect(all.status).toBe(200);
    expectMatchesContract(all, 'GET', '/videos');
    const byId = new Map((all.body as Array<{ id: string; origin: string; canCorrect: boolean }>).map((v) => [v.id, v]));
    expect(byId.get(lib.videoId)).toMatchObject({ origin: 'library', canCorrect: false });
    expect(byId.get(own.videoId)).toMatchObject({ origin: 'mine', canCorrect: true });

    const mine = await http().get('/api/videos').query({ origin: 'mine' }).set('Authorization', auth(a.accessToken));
    expect(mine.body.map((v: { id: string }) => v.id)).toEqual([own.videoId]);
    const library = await http().get('/api/videos').query({ origin: 'library' }).set('Authorization', auth(a.accessToken));
    expect(library.body.map((v: { id: string }) => v.id)).toEqual([lib.videoId]);
    const bad = await http().get('/api/videos').query({ origin: 'others' }).set('Authorization', auth(a.accessToken));
    expect(bad.status).toBe(422);
  });

  it('shows a lesson moved from the learner as library, read-only', async () => {
    const { libraryId, a, own } = await setup();
    await prisma.video.update({
      where: { id: own.videoId },
      data: { userId: libraryId, movedFromUserId: a.userId, origin: 'moved' },
    });
    await prisma.user.update({ where: { id: a.userId }, data: { libraryAccess: false } });
    const res = await http().get('/api/videos').query({ origin: 'library' }).set('Authorization', auth(a.accessToken));
    expect(res.body).toEqual([expect.objectContaining({ id: own.videoId, origin: 'library', canCorrect: false })]);
  });
});
