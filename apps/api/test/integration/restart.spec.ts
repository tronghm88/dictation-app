import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { FIXTURE_SEGMENTS, seedFixtureLesson } from '../../prisma/seed-fixture-lesson';
import { expectMatchesContract } from '../contract/openapi-validator';
import { createTestApp, disconnectTestPrisma, loginAs, testPrisma, truncateAll } from './setup';

// POST /videos/{videoId}/restart (FR-032a, US2 scenario 10): a new pass over the lesson. Old
// attempts are kept unchanged; the lesson outline, scores and completion use only the new pass.
describe('restart lesson (US2, FR-032a)', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    await truncateAll();
  });

  const auth = (token: string) => `Bearer ${token}`;
  const restart = (token: string, videoId: string) =>
    http().post(`/api/videos/${videoId}/restart`).set('Authorization', auth(token));
  const getLesson = (token: string, videoId: string) =>
    http().get(`/api/videos/${videoId}/lesson`).set('Authorization', auth(token));
  const startAttempt = (token: string, sessionId: string, segmentId: string) =>
    http().post('/api/attempts').set('Authorization', auth(token)).send({ sessionId, segmentId });
  const finish = (token: string, id: string, body: unknown) =>
    http().post(`/api/attempts/${id}/finish`).set('Authorization', auth(token)).send(body as object);

  async function setup(email = 'owner@example.com') {
    const { userId, accessToken } = await loginAs(app, email);
    const { videoId, segmentIds } = await seedFixtureLesson(testPrisma(), userId);
    const s = await http().post('/api/sessions').set('Authorization', auth(accessToken)).send({ videoId });
    expect(s.status).toBe(201);
    return { userId, accessToken, videoId, segmentIds, sessionId: s.body.id as string };
  }

  /** Finishes every sentence once; returns the `lessonCompleted` flag of each finish. */
  async function finishAll(token: string, sessionId: string, segmentIds: string[]): Promise<boolean[]> {
    const flags: boolean[] = [];
    for (const [i, segmentId] of segmentIds.entries()) {
      const a = await startAttempt(token, sessionId, segmentId);
      expect([200, 201]).toContain(a.status);
      const res = await finish(token, a.body.id, { outcome: i === 1 ? 'skipped' : 'completed', finalProgress: { replaysFull: 1 } });
      expect(res.status).toBe(200);
      flags.push(res.body.lessonCompleted as boolean);
    }
    return flags;
  }

  it('204: a completed lesson starts again at sentence 1 with no status, score or open attempt; old attempts are kept unchanged', async () => {
    const { userId, accessToken, videoId, segmentIds, sessionId } = await setup();
    await finishAll(accessToken, sessionId, segmentIds);
    await http().put(`/api/progress/${videoId}`).set('Authorization', auth(accessToken)).send({ currentSegmentIdx: 7 }).expect(204);
    const before = await testPrisma().segmentAttempt.findMany({ orderBy: { id: 'asc' } });

    const res = await restart(accessToken, videoId);
    expect(res.status).toBe(204);
    expectMatchesContract(res, 'POST', '/videos/{videoId}/restart');

    const after = await testPrisma().segmentAttempt.findMany({ orderBy: { id: 'asc' } });
    expect(after).toEqual(before);
    const progress = await testPrisma().lessonProgress.findUniqueOrThrow({ where: { userId_videoId: { userId, videoId } } });
    expect(progress.currentSegmentIdx).toBe(0);
    expect(progress.passStartedAt).toBeInstanceOf(Date);

    const lesson = await getLesson(accessToken, videoId);
    expect(lesson.status).toBe(200);
    expectMatchesContract(lesson, 'GET', '/videos/{id}/lesson');
    expect(lesson.body.progress).toEqual({ currentSegmentIdx: 0, openAttempt: null });
    expect(lesson.body.segmentStatus).toEqual(segmentIds.map((segmentId) => ({ segmentId, status: 'none' })));
    expect(lesson.body.segmentScore).toEqual(segmentIds.map(() => null));
  });

  it('works without saved progress (creates the row) and before the lesson is finished', async () => {
    const { userId, accessToken, videoId } = await setup();
    expect((await restart(accessToken, videoId)).status).toBe(204);
    const progress = await testPrisma().lessonProgress.findUniqueOrThrow({ where: { userId_videoId: { userId, videoId } } });
    expect(progress).toMatchObject({ currentSegmentIdx: 0 });
    expect(progress.passStartedAt).toBeInstanceOf(Date);
  });

  it('the new pass counts only its own attempts: status, score and lessonCompleted (FR-072)', async () => {
    const { accessToken, videoId, segmentIds, sessionId } = await setup();
    const firstPass = await finishAll(accessToken, sessionId, segmentIds);
    expect(firstPass.at(-1)).toBe(true);

    await restart(accessToken, videoId).expect(204);

    // sentence 1 again, with 2 replays: 100 − 3×2 = 94
    const a = await startAttempt(accessToken, sessionId, segmentIds[0]!);
    expect(a.status).toBe(201);
    expect(a.body).toMatchObject({ replaysFull: 0, submits: 0, hintLevel: 0, revealedWordIdx: [], timeSpentMs: 0, partialRanges: [] });
    const done = await finish(accessToken, a.body.id, { outcome: 'completed', finalProgress: { replaysFull: 2 } });
    expect(done.body).toMatchObject({ score: 94, lessonCompleted: false });

    const lesson = await getLesson(accessToken, videoId);
    expect(lesson.body.segmentStatus[0]).toEqual({ segmentId: segmentIds[0], status: 'completed' });
    expect(lesson.body.segmentStatus[1]).toEqual({ segmentId: segmentIds[1], status: 'none' });
    expect(lesson.body.segmentScore[0]).toBe(94);
    expect(lesson.body.segmentScore.slice(1)).toEqual(segmentIds.slice(1).map(() => null));

    // finishing every other sentence of the new pass completes the lesson again
    const rest = await finishAll(accessToken, sessionId, segmentIds.slice(1));
    expect(rest).toEqual([...Array(FIXTURE_SEGMENTS.length - 2).fill(false), true]);
    expect(await testPrisma().segmentAttempt.count()).toBe(2 * FIXTURE_SEGMENTS.length);
  });

  it('an in-progress attempt from before the restart is not resumed in the new pass and stays unchanged', async () => {
    const { accessToken, videoId, segmentIds, sessionId } = await setup();
    const old = await startAttempt(accessToken, sessionId, segmentIds[0]!);
    await http()
      .patch(`/api/attempts/${old.body.id}`)
      .set('Authorization', auth(accessToken))
      .send({ replaysFull: 7, submits: 2, timeSpentMs: 5000 })
      .expect(204);
    const oldBefore = await testPrisma().segmentAttempt.findUniqueOrThrow({ where: { id: old.body.id } });

    await restart(accessToken, videoId).expect(204);

    const lesson = await getLesson(accessToken, videoId);
    expect(lesson.body.progress).toEqual({ currentSegmentIdx: 0, openAttempt: null });
    expect(lesson.body.segmentStatus[0]).toEqual({ segmentId: segmentIds[0], status: 'none' });

    const fresh = await startAttempt(accessToken, sessionId, segmentIds[0]!);
    expect(fresh.status).toBe(201);
    expect(fresh.body.id).not.toBe(old.body.id);
    expect(fresh.body).toMatchObject({ replaysFull: 0, submits: 0, timeSpentMs: 0 });
    // the new in-progress attempt is the one resumed from now on
    const again = await startAttempt(accessToken, sessionId, segmentIds[0]!);
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(fresh.body.id);
    expect((await getLesson(accessToken, videoId)).body.progress.openAttempt.id).toBe(fresh.body.id);

    expect(await testPrisma().segmentAttempt.findUniqueOrThrow({ where: { id: old.body.id } })).toEqual(oldBefore);
  });

  it("404 for another learner's video (their progress is unchanged), an unknown or malformed id", async () => {
    const owner = await setup();
    await http()
      .put(`/api/progress/${owner.videoId}`)
      .set('Authorization', auth(owner.accessToken))
      .send({ currentSegmentIdx: 5 })
      .expect(204);
    const other = await loginAs(app, 'other@example.com');

    const res = await restart(other.accessToken, owner.videoId);
    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toMatch(/application\/problem\+json/);
    expect(res.body).toMatchObject({ status: 404, code: 'video_not_found' });
    const row = await testPrisma().lessonProgress.findFirstOrThrow({ where: { videoId: owner.videoId } });
    expect(row).toMatchObject({ userId: owner.userId, currentSegmentIdx: 5, passStartedAt: null });
    expect(await testPrisma().lessonProgress.count({ where: { userId: other.userId } })).toBe(0);

    expect((await restart(owner.accessToken, uuidv7())).status).toBe(404);
    expect((await restart(owner.accessToken, 'not-a-uuid')).status).toBe(404);
  });

  it('409 video_not_ready when the video is not ready', async () => {
    const { userId, accessToken } = await loginAs(app);
    const video = await testPrisma().video.create({ data: { id: uuidv7(), userId, youtubeId: 'dQw4w9WgXcQ', status: 'processing' } });
    const res = await restart(accessToken, video.id);
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ status: 409, code: 'video_not_ready' });
    expect(await testPrisma().lessonProgress.count()).toBe(0);
  });

  it('401 without an access token', async () => {
    expect((await http().post(`/api/videos/${uuidv7()}/restart`)).status).toBe(401);
  });
});
