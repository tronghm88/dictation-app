import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { FIXTURE_SEGMENTS, FIXTURE_TITLE, FIXTURE_YOUTUBE_ID, seedFixtureLesson } from '../../prisma/seed-fixture-lesson';
import { expectMatchesContract } from '../contract/openapi-validator';
import { createTestApp, disconnectTestPrisma, loginAs, testPrisma, truncateAll } from './setup';

// T061 (US2): GET /videos/{id}/lesson — one response with everything to practise (research R15).
const SEGMENT_KEYS = [
  'editedText',
  'end',
  'id',
  'idx',
  'lowConfidenceWordIdx',
  'properNouns',
  'start',
  'text',
  'translationVi',
  'vocab',
].sort();

describe('lesson (US2)', () => {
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

  const getLesson = (accessToken: string, videoId: string) =>
    http().get(`/api/videos/${videoId}/lesson`).set('Authorization', `Bearer ${accessToken}`);

  async function openSession(userId: string, videoId: string): Promise<string> {
    const id = uuidv7();
    await testPrisma().practiceSession.create({ data: { id, userId, videoId } });
    return id;
  }

  it('200: returns video, ordered segments, vocabulary, default progress, statuses and effective config', async () => {
    const { userId, accessToken } = await loginAs(app);
    const { videoId, segmentIds } = await seedFixtureLesson(testPrisma(), userId);

    const res = await getLesson(accessToken, videoId);
    expect(res.status).toBe(200);
    expectMatchesContract(res, 'GET', '/videos/{id}/lesson');

    expect(res.body.video).toMatchObject({ id: videoId, youtubeId: FIXTURE_YOUTUBE_ID, title: FIXTURE_TITLE, status: 'ready' });
    expect(res.body.segments).toHaveLength(FIXTURE_SEGMENTS.length);
    expect(res.body.segments.map((s: { idx: number }) => s.idx)).toEqual(FIXTURE_SEGMENTS.map((s) => s.idx));
    expect(res.body.segments.map((s: { id: string }) => s.id)).toEqual(segmentIds);
    expect(res.body.segments[1]).toMatchObject({
      text: 'Professor Whitman teaches history at Oxford.',
      editedText: null,
      translationVi: 'Giáo sư Whitman dạy lịch sử ở Oxford.',
      lowConfidenceWordIdx: [1],
      properNouns: ['Whitman', 'Oxford'],
      vocab: [],
    });
    expect(res.body.segments[3].vocab).toEqual([
      expect.objectContaining({ type: 'phrasal_verb', text: 'picked up', lemma: 'pick up', wordFrom: 1, wordTo: 3, cefr: 'A2' }),
    ]);

    expect(res.body.progress).toEqual({ currentSegmentIdx: 0, openAttempt: null });
    expect(res.body.segmentStatus).toEqual(segmentIds.map((segmentId) => ({ segmentId, status: 'none' })));
    expect(res.body.segmentScore).toEqual(segmentIds.map(() => null));
    expect(res.body.config).toEqual({
      hint: { replaysPerLevel: [5, 3, 3, 3] },
      score: { replayPenalty: 3, revealPenalty: 10, min: 10 },
      nearMiss: { minWordLen: 3, shortWordMaxLen: 5, shortMaxDistance: 1, longMaxDistance: 2 },
      player: { padMs: 200, minRangeS: 0.5 },
    });
  });

  it('never sends word timings (clarification Q4)', async () => {
    const { userId, accessToken } = await loginAs(app);
    const { videoId } = await seedFixtureLesson(testPrisma(), userId);

    const res = await getLesson(accessToken, videoId);
    expect(res.status).toBe(200);
    expect(res.body).not.toHaveProperty('words');
    for (const s of res.body.segments) expect(Object.keys(s).sort()).toEqual(SEGMENT_KEYS);
    // the raw word list of the fixture has per-word start/end/score values
    expect(res.text).not.toMatch(/"score"\s*:\s*0\.95/);
    expect(res.text).not.toContain('"w":');
  });

  it('is gzip-compressed when the client accepts it (research R15)', async () => {
    const { userId, accessToken } = await loginAs(app);
    const { videoId } = await seedFixtureLesson(testPrisma(), userId);

    const res = await getLesson(accessToken, videoId).set('Accept-Encoding', 'gzip');
    expect(res.status).toBe(200);
    expect(res.headers['content-encoding']).toBe('gzip');
  });

  it('hides vocabulary that no longer matches a corrected answer (FR-030a)', async () => {
    const { userId, accessToken } = await loginAs(app);
    const { videoId, segmentIds } = await seedFixtureLesson(testPrisma(), userId);
    await testPrisma().segment.update({
      where: { id: segmentIds[3]! },
      data: { editedText: 'She lifted it on her way to the station.' },
    });
    await testPrisma().segment.update({
      where: { id: segmentIds[6]! },
      data: { editedText: 'There was a lot of rain in London yesterday.' },
    });

    const res = await getLesson(accessToken, videoId);
    expect(res.status).toBe(200);
    expect(res.body.segments[3]).toMatchObject({ editedText: 'She lifted it on her way to the station.', vocab: [] });
    expect(res.body.segments[6].vocab).toEqual([expect.objectContaining({ text: 'a lot of' })]);
    expect(res.body.segments[8].vocab).toEqual([expect.objectContaining({ text: 'take a break' })]);
  });

  it('returns the saved position, the open attempt of the current sentence and the latest status per sentence', async () => {
    const { userId, accessToken } = await loginAs(app);
    const { videoId, segmentIds } = await seedFixtureLesson(testPrisma(), userId);
    const sessionId = await openSession(userId, videoId);
    const at = (s: number) => new Date(Date.UTC(2026, 11, 8, 10, 0, s));
    await testPrisma().segmentAttempt.createMany({
      data: [
        { id: uuidv7(), sessionId, segmentId: segmentIds[0]!, status: 'completed', score: 100, startedAt: at(1), endedAt: at(2) },
        { id: uuidv7(), sessionId, segmentId: segmentIds[1]!, status: 'skipped', score: 0, startedAt: at(3), endedAt: at(4) },
        // redo of sentence 0: the newer attempt decides the outline status
        { id: uuidv7(), sessionId, segmentId: segmentIds[0]!, status: 'in_progress', startedAt: at(5) },
      ],
    });
    const openId = uuidv7();
    await testPrisma().segmentAttempt.create({
      data: {
        id: openId,
        sessionId,
        segmentId: segmentIds[2]!,
        replaysFull: 9,
        replaysPartial: 2,
        submits: 3,
        hintLevel: 2,
        revealedWordIdx: [1],
        partialRanges: [{ fromS: 6.5, toS: 7.0 }],
        hintsUsed: [{ level: 1 }],
        timeSpentMs: 42000,
        startedAt: at(6),
      },
    });
    await testPrisma().lessonProgress.create({ data: { userId, videoId, currentSegmentIdx: 2 } });

    const res = await getLesson(accessToken, videoId);
    expect(res.status).toBe(200);
    expectMatchesContract(res, 'GET', '/videos/{id}/lesson');
    expect(res.body.progress).toEqual({
      currentSegmentIdx: 2,
      openAttempt: {
        id: openId,
        segmentId: segmentIds[2],
        status: 'in_progress',
        replaysFull: 9,
        replaysPartial: 2,
        partialRanges: [{ fromS: 6.5, toS: 7.0 }],
        submits: 3,
        hintLevel: 2,
        revealedWordIdx: [1],
        hintsUsed: [{ level: 1 }],
        timeSpentMs: 42000,
      },
    });
    const status = Object.fromEntries(
      res.body.segmentStatus.map((s: { segmentId: string; status: string }) => [s.segmentId, s.status]),
    );
    expect(status[segmentIds[0]!]).toBe('in_progress');
    expect(status[segmentIds[1]!]).toBe('skipped');
    expect(status[segmentIds[2]!]).toBe('in_progress');
    expect(status[segmentIds[3]!]).toBe('none');
  });

  it('segmentScore: score of the latest finished attempt per sentence, in idx order, else null', async () => {
    const { userId, accessToken } = await loginAs(app);
    const { videoId, segmentIds } = await seedFixtureLesson(testPrisma(), userId);
    const sessionId = await openSession(userId, videoId);
    const at = (s: number) => new Date(Date.UTC(2026, 11, 8, 10, 0, s));
    await testPrisma().segmentAttempt.createMany({
      data: [
        { id: uuidv7(), sessionId, segmentId: segmentIds[0]!, status: 'completed', score: 70, startedAt: at(1), endedAt: at(2) },
        { id: uuidv7(), sessionId, segmentId: segmentIds[0]!, status: 'completed', score: 94, startedAt: at(3), endedAt: at(4) },
        { id: uuidv7(), sessionId, segmentId: segmentIds[1]!, status: 'skipped', score: 0, startedAt: at(5), endedAt: at(6) },
        // redo in progress: the last finished attempt still gives the score
        { id: uuidv7(), sessionId, segmentId: segmentIds[2]!, status: 'completed', score: 88, startedAt: at(7), endedAt: at(8) },
        { id: uuidv7(), sessionId, segmentId: segmentIds[2]!, status: 'in_progress', startedAt: at(9) },
        // only in progress: no score yet
        { id: uuidv7(), sessionId, segmentId: segmentIds[3]!, status: 'in_progress', startedAt: at(10) },
      ],
    });

    const res = await getLesson(accessToken, videoId);
    expect(res.status).toBe(200);
    expectMatchesContract(res, 'GET', '/videos/{id}/lesson');
    expect(res.body.segmentScore).toHaveLength(FIXTURE_SEGMENTS.length);
    expect(res.body.segmentScore.slice(0, 5)).toEqual([94, 0, 88, null, null]);
    expect(res.body.segmentStatus[2]).toEqual({ segmentId: segmentIds[2], status: 'in_progress' });
  });

  it("segmentScore and segmentStatus never use another learner's attempts", async () => {
    const owner = await loginAs(app);
    const other = await loginAs(app, 'other@example.com');
    const mine = await seedFixtureLesson(testPrisma(), owner.userId);
    const theirs = await seedFixtureLesson(testPrisma(), other.userId);
    const sessionId = await openSession(other.userId, theirs.videoId);
    await testPrisma().segmentAttempt.create({
      data: { id: uuidv7(), sessionId, segmentId: theirs.segmentIds[0]!, status: 'completed', score: 91, endedAt: new Date() },
    });

    const res = await getLesson(owner.accessToken, mine.videoId);
    expect(res.body.segmentScore.every((s: number | null) => s === null)).toBe(true);
    expect(res.body.segmentStatus.every((s: { status: string }) => s.status === 'none')).toBe(true);
  });

  it('uses learner overrides from users.settings in the effective config (Principle VII)', async () => {
    const { userId, accessToken } = await loginAs(app);
    const { videoId } = await seedFixtureLesson(testPrisma(), userId);
    await testPrisma().user.update({
      where: { id: userId },
      data: { settings: { locale: 'en', hint: { replaysPerLevel: [2, 2, 2, 2] }, player: { padMs: 150 } } },
    });

    const res = await getLesson(accessToken, videoId);
    expect(res.status).toBe(200);
    expect(res.body.config.hint).toEqual({ replaysPerLevel: [2, 2, 2, 2] });
    expect(res.body.config.player).toEqual({ padMs: 150, minRangeS: 0.5 });
    expect(res.body.config.score).toEqual({ replayPenalty: 3, revealPenalty: 10, min: 10 });
  });

  it('409 when the video is not ready', async () => {
    const { userId, accessToken } = await loginAs(app);
    const video = await testPrisma().video.create({ data: { id: uuidv7(), userId, youtubeId: 'dQw4w9WgXcQ', status: 'processing' } });

    const res = await getLesson(accessToken, video.id);
    expect(res.status).toBe(409);
    expect(res.headers['content-type']).toMatch(/application\/problem\+json/);
    expect(res.body).toMatchObject({ status: 409, code: 'video_not_ready' });
  });

  it("404 for another learner's video and for an unknown or malformed id", async () => {
    const owner = await loginAs(app);
    const other = await loginAs(app, 'other@example.com');
    const { videoId } = await seedFixtureLesson(testPrisma(), owner.userId);

    const res = await getLesson(other.accessToken, videoId);
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ status: 404 });
    expect(JSON.stringify(res.body)).not.toContain('Whitman');

    expect((await getLesson(owner.accessToken, uuidv7())).status).toBe(404);
    expect((await getLesson(owner.accessToken, 'not-a-uuid')).status).toBe(404);
  });

  it('401 without an access token', async () => {
    const res = await http().get(`/api/videos/${uuidv7()}/lesson`);
    expect(res.status).toBe(401);
  });
});
