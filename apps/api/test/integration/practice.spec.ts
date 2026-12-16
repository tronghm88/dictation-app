import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { FIXTURE_SEGMENTS, seedFixtureLesson } from '../../prisma/seed-fixture-lesson';
import { expectMatchesContract } from '../contract/openapi-validator';
import { createTestApp, disconnectTestPrisma, loginAs, testPrisma, truncateAll } from './setup';

// T062 (US2): sessions, attempts (FR-032a, FR-032b, clarification Q3) and lesson progress (F-18).
describe('practice: sessions, attempts and progress (US2)', () => {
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
  const startSession = (token: string, videoId: string) =>
    http().post('/api/sessions').set('Authorization', auth(token)).send({ videoId });
  const startAttempt = (token: string, sessionId: string, segmentId: string) =>
    http().post('/api/attempts').set('Authorization', auth(token)).send({ sessionId, segmentId });
  const patchAttempt = (token: string, id: string, body: unknown) =>
    http().patch(`/api/attempts/${id}`).set('Authorization', auth(token)).send(body as object);
  const finish = (token: string, id: string, body: unknown) =>
    http().post(`/api/attempts/${id}/finish`).set('Authorization', auth(token)).send(body as object);
  const putProgress = (token: string, videoId: string, body: unknown) =>
    http().put(`/api/progress/${videoId}`).set('Authorization', auth(token)).send(body as object);

  /** Learner with the fixture lesson and an open session. */
  async function setup(email = 'owner@example.com') {
    const { userId, accessToken } = await loginAs(app, email);
    const { videoId, segmentIds } = await seedFixtureLesson(testPrisma(), userId);
    const s = await startSession(accessToken, videoId);
    expect(s.status).toBe(201);
    return { userId, accessToken, videoId, segmentIds, sessionId: s.body.id as string };
  }

  describe('POST /api/sessions and /api/sessions/{id}/end', () => {
    it('201: starts a session on an own ready video', async () => {
      const { userId, sessionId, videoId } = await setup();
      const row = await testPrisma().practiceSession.findUniqueOrThrow({ where: { id: sessionId } });
      expect(row).toMatchObject({ userId, videoId, endedAt: null });
    });

    it("404 for another learner's video; 400 for an invalid body", async () => {
      const { videoId } = await setup();
      const other = await loginAs(app, 'other@example.com');
      expect((await startSession(other.accessToken, videoId)).status).toBe(404);
      const bad = await http().post('/api/sessions').set('Authorization', auth(other.accessToken)).send({ videoId: 'x' });
      expect(bad.status).toBe(400);
      expect(await testPrisma().practiceSession.count({ where: { userId: other.userId } })).toBe(0);
    });

    it('204: ends a session once (repeat is a no-op); a new attempt in an ended session is refused (409)', async () => {
      const { accessToken, sessionId, segmentIds } = await setup();
      const end = () => http().post(`/api/sessions/${sessionId}/end`).set('Authorization', auth(accessToken));
      expect((await end()).status).toBe(204);
      const first = await testPrisma().practiceSession.findUniqueOrThrow({ where: { id: sessionId } });
      expect(first.endedAt).toBeInstanceOf(Date);
      expect((await end()).status).toBe(204);
      const again = await testPrisma().practiceSession.findUniqueOrThrow({ where: { id: sessionId } });
      expect(again.endedAt).toEqual(first.endedAt);

      const res = await startAttempt(accessToken, sessionId, segmentIds[0]!);
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('session_ended');
    });

    it("404 when ending another learner's session", async () => {
      const { sessionId } = await setup();
      const other = await loginAs(app, 'other@example.com');
      const res = await http().post(`/api/sessions/${sessionId}/end`).set('Authorization', auth(other.accessToken));
      expect(res.status).toBe(404);
    });
  });

  describe('POST /api/attempts', () => {
    it('201: creates an in-progress attempt with all counts at 0', async () => {
      const { accessToken, sessionId, segmentIds } = await setup();
      const res = await startAttempt(accessToken, sessionId, segmentIds[0]!);
      expect(res.status).toBe(201);
      expectMatchesContract(res, 'POST', '/attempts');
      expect(res.body).toEqual({
        id: expect.any(String),
        segmentId: segmentIds[0],
        status: 'in_progress',
        replaysFull: 0,
        replaysPartial: 0,
        partialRanges: [],
        submits: 0,
        hintLevel: 0,
        revealedWordIdx: [],
        hintsUsed: [],
        timeSpentMs: 0,
      });
    });

    it('200: returns the existing in-progress attempt with its saved progress, also from a new session (FR-032b)', async () => {
      const { accessToken, videoId, sessionId, segmentIds } = await setup();
      const first = await startAttempt(accessToken, sessionId, segmentIds[4]!);
      const ranges = [{ fromS: 13.1, toS: 14.0 }];
      await patchAttempt(accessToken, first.body.id, {
        replaysFull: 9,
        submits: 2,
        hintLevel: 2,
        revealedWordIdx: [3],
        partialRanges: ranges,
        hintsUsed: [{ level: 1, at: '2026-12-10T08:00:00.000Z' }, { level: 2, wordIdx: 3, at: '2026-12-10T08:01:00.000Z' }],
        timeSpentMs: 31000,
      }).expect(204);

      // another computer: new session, same sentence
      const s2 = await startSession(accessToken, videoId);
      const again = await startAttempt(accessToken, s2.body.id, segmentIds[4]!);
      expect(again.status).toBe(200);
      expectMatchesContract(again, 'POST', '/attempts');
      expect(again.body).toMatchObject({ id: first.body.id, replaysFull: 9, submits: 2, hintLevel: 2, revealedWordIdx: [3] });
      // time spent and replayed ranges come back too, so the next save continues them
      expect(again.body).toMatchObject({ partialRanges: ranges, timeSpentMs: 31000 });
      // hints used come back too, so a resumed client continues the list instead of losing it
      expect(again.body.hintsUsed).toEqual([
        { level: 1, at: '2026-12-10T08:00:00.000Z' },
        { level: 2, wordIdx: 3, at: '2026-12-10T08:01:00.000Z' },
      ]);
      expect(await testPrisma().segmentAttempt.count()).toBe(1);
    });

    it('parallel starts on the same sentence create one in-progress attempt', async () => {
      const { accessToken, sessionId, segmentIds } = await setup();
      const results = await Promise.all([0, 1, 2, 3].map(() => startAttempt(accessToken, sessionId, segmentIds[1]!)));
      expect(results.map((r) => r.status).sort()).toEqual([200, 200, 200, 201]);
      expect(new Set(results.map((r) => r.body.id)).size).toBe(1);
      expect(await testPrisma().segmentAttempt.count({ where: { status: 'in_progress' } })).toBe(1);
    });

    it('redo: after a finished attempt a new attempt starts at 0 and the old one is kept unchanged (FR-032a)', async () => {
      const { accessToken, sessionId, segmentIds } = await setup();
      const first = await startAttempt(accessToken, sessionId, segmentIds[0]!);
      await finish(accessToken, first.body.id, {
        outcome: 'completed',
        firstSubmitText: 'I am twenty',
        finalProgress: { replaysFull: 2, submits: 1 },
      }).expect(200);
      const before = await testPrisma().segmentAttempt.findUniqueOrThrow({ where: { id: first.body.id } });

      const redo = await startAttempt(accessToken, sessionId, segmentIds[0]!);
      expect(redo.status).toBe(201);
      expect(redo.body.id).not.toBe(first.body.id);
      expect(redo.body).toMatchObject({
        status: 'in_progress',
        replaysFull: 0,
        submits: 0,
        hintLevel: 0,
        revealedWordIdx: [],
        partialRanges: [],
        timeSpentMs: 0,
      });

      const after = await testPrisma().segmentAttempt.findUniqueOrThrow({ where: { id: first.body.id } });
      expect(after).toEqual(before);
      expect(await testPrisma().segmentAttempt.count({ where: { segmentId: segmentIds[0]! } })).toBe(2);
    });

    it("404 for another learner's session; 422 for a segment of another video", async () => {
      const owner = await setup();
      const other = await setup('other@example.com');
      expect((await startAttempt(other.accessToken, owner.sessionId, owner.segmentIds[0]!)).status).toBe(404);
      const res = await startAttempt(owner.accessToken, owner.sessionId, other.segmentIds[0]!);
      expect(res.status).toBe(422);
      expect(res.body.code).toBe('segment_not_in_lesson');
      expect(await testPrisma().segmentAttempt.count()).toBe(0);
    });
  });

  describe('PATCH /api/attempts/{id}', () => {
    it('204: saves counts, ranges, hint level, revealed words, hints used and time spent', async () => {
      const { accessToken, sessionId, segmentIds } = await setup();
      const a = await startAttempt(accessToken, sessionId, segmentIds[2]!);
      const body = {
        replaysFull: 9,
        replaysPartial: 2,
        partialRanges: [
          { fromS: 6.0, toS: 7.2 },
          { fromS: 6.5, toS: 7.0 },
        ],
        submits: 3,
        hintLevel: 2,
        revealedWordIdx: [1, 4],
        hintsUsed: [{ level: 1, at: '2026-12-08T10:00:00Z' }],
        timeSpentMs: 42000,
      };
      const res = await patchAttempt(accessToken, a.body.id, body);
      expect(res.status).toBe(204);

      const row = await testPrisma().segmentAttempt.findUniqueOrThrow({ where: { id: a.body.id } });
      expect(row).toMatchObject({
        status: 'in_progress',
        replaysFull: 9,
        replaysPartial: 2,
        partialRanges: body.partialRanges,
        submits: 3,
        hintLevel: 2,
        revealedWordIdx: [1, 4],
        hintsUsed: body.hintsUsed,
        timeSpentMs: 42000,
      });
    });

    it('rejects any text field (clarification Q3): 400 and nothing is stored', async () => {
      const { accessToken, sessionId, segmentIds } = await setup();
      const a = await startAttempt(accessToken, sessionId, segmentIds[2]!);
      for (const extra of [{ typedText: 'the story' }, { text: 'the story' }, { typed: 'the story' }, { firstSubmitText: 'x' }]) {
        const res = await patchAttempt(accessToken, a.body.id, { replaysFull: 3, ...extra });
        expect(res.status).toBe(400);
      }
      const row = await testPrisma().segmentAttempt.findUniqueOrThrow({ where: { id: a.body.id } });
      expect(row.replaysFull).toBe(0);
      expect(JSON.stringify(row)).not.toContain('the story');
    });

    it('400 for invalid values (hint level above 4, negative counts)', async () => {
      const { accessToken, sessionId, segmentIds } = await setup();
      const a = await startAttempt(accessToken, sessionId, segmentIds[2]!);
      expect((await patchAttempt(accessToken, a.body.id, { hintLevel: 5 })).status).toBe(400);
      expect((await patchAttempt(accessToken, a.body.id, { replaysFull: -1 })).status).toBe(400);
      expect((await patchAttempt(accessToken, a.body.id, { partialRanges: [{ fromS: 1 }] })).status).toBe(400);
    });

    it('a late save from another computer never lowers counts or removes revealed words', async () => {
      const { accessToken, sessionId, segmentIds } = await setup();
      const a = await startAttempt(accessToken, sessionId, segmentIds[2]!);
      await patchAttempt(accessToken, a.body.id, { replaysFull: 9, submits: 3, hintLevel: 2, revealedWordIdx: [1, 4] }).expect(204);
      await patchAttempt(accessToken, a.body.id, { replaysFull: 6, submits: 4, hintLevel: 1, revealedWordIdx: [2] }).expect(204);

      const row = await testPrisma().segmentAttempt.findUniqueOrThrow({ where: { id: a.body.id } });
      expect(row).toMatchObject({ replaysFull: 9, submits: 4, hintLevel: 2, revealedWordIdx: [1, 2, 4] });
    });

    it('422 for a revealed word index outside the original words of the expected text; nothing is stored', async () => {
      const { accessToken, sessionId, segmentIds } = await setup();
      // "I am 21." has 3 original words but 4 tokens (i am twenty one): indexes are word indexes.
      await testPrisma().segment.update({ where: { id: segmentIds[0]! }, data: { editedText: 'I am 21.' } });
      const a = await startAttempt(accessToken, sessionId, segmentIds[0]!);
      const res = await patchAttempt(accessToken, a.body.id, { replaysFull: 2, revealedWordIdx: [1, 3] });
      expect(res.status).toBe(422);
      expect(res.body.code).toBe('revealed_word_out_of_range');
      expectMatchesContract(res, 'PATCH', '/attempts/{id}');
      const row = await testPrisma().segmentAttempt.findUniqueOrThrow({ where: { id: a.body.id } });
      expect(row).toMatchObject({ replaysFull: 0, revealedWordIdx: [] });
      await patchAttempt(accessToken, a.body.id, { revealedWordIdx: [2] }).expect(204);
    });

    it('drops stored out-of-range indexes (old token indexes) on the next save', async () => {
      const { accessToken, sessionId, segmentIds } = await setup();
      const a = await startAttempt(accessToken, sessionId, segmentIds[0]!); // "I am 20." — 3 words
      await testPrisma().segmentAttempt.update({ where: { id: a.body.id }, data: { revealedWordIdx: [1, 5] } });
      await patchAttempt(accessToken, a.body.id, { replaysFull: 1 }).expect(204);
      const row = await testPrisma().segmentAttempt.findUniqueOrThrow({ where: { id: a.body.id } });
      expect(row.revealedWordIdx).toEqual([1]);
    });

    it('409 once the attempt is finished', async () => {
      const { accessToken, sessionId, segmentIds } = await setup();
      const a = await startAttempt(accessToken, sessionId, segmentIds[2]!);
      await finish(accessToken, a.body.id, { outcome: 'skipped' }).expect(200);
      const res = await patchAttempt(accessToken, a.body.id, { replaysFull: 1 });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('attempt_finished');
    });

    it("404 for another learner's attempt", async () => {
      const owner = await setup();
      const other = await loginAs(app, 'other@example.com');
      const a = await startAttempt(owner.accessToken, owner.sessionId, owner.segmentIds[2]!);
      expect((await patchAttempt(other.accessToken, a.body.id, { replaysFull: 1 })).status).toBe(404);
      expect((await patchAttempt(other.accessToken, 'nope', { replaysFull: 1 })).status).toBe(404);
    });
  });

  describe('POST /api/attempts/{id}/finish', () => {
    it('completed: score from @dictation/grading (100 − 3×replays − 10×revealed) and first-check accuracy', async () => {
      const { accessToken, sessionId, segmentIds } = await setup();
      const a = await startAttempt(accessToken, sessionId, segmentIds[0]!);
      await patchAttempt(accessToken, a.body.id, { replaysFull: 4, revealedWordIdx: [1] }).expect(204);

      const res = await finish(accessToken, a.body.id, {
        outcome: 'completed',
        firstSubmitText: 'I am twenty!',
        finalProgress: { replaysFull: 4, replaysPartial: 3, submits: 1, revealedWordIdx: [1, 2], timeSpentMs: 9000 },
      });
      expect(res.status).toBe(200);
      expectMatchesContract(res, 'POST', '/attempts/{id}/finish');
      // partial replays do not count for the score; 100 − 3×4 − 10×2 = 68
      expect(res.body).toEqual({ score: 68, firstSubmitAccuracy: 1, lessonCompleted: false });

      const row = await testPrisma().segmentAttempt.findUniqueOrThrow({ where: { id: a.body.id } });
      expect(row).toMatchObject({
        status: 'completed',
        score: 68,
        firstSubmitAccuracy: 1,
        replaysFull: 4,
        replaysPartial: 3,
        submits: 1,
        revealedWordIdx: [1, 2],
        timeSpentMs: 9000,
      });
      expect(row.endedAt).toBeInstanceOf(Date);
    });

    it('typed text is never stored as a whole: only the word errors of the first check (FR-061)', async () => {
      const { accessToken, sessionId, segmentIds } = await setup();
      const a = await startAttempt(accessToken, sessionId, segmentIds[1]!);
      const typed = 'professor whitmann teaches mystery';
      const res = await finish(accessToken, a.body.id, { outcome: 'completed', firstSubmitText: typed });
      expect(res.status).toBe(200);
      expect(res.body.firstSubmitAccuracy).toBeCloseTo(2 / 6, 3);

      const row = await testPrisma().segmentAttempt.findUniqueOrThrow({ where: { id: a.body.id } });
      expect(JSON.stringify(row)).not.toContain('whitmann');
      const errors = await testPrisma().wordError.findMany({ orderBy: { wordIndex: 'asc' }, select: { expected: true, typed: true } });
      expect(errors).toEqual([
        { expected: 'whitman', typed: 'whitmann' },
        { expected: 'history', typed: 'mystery' },
        { expected: 'at', typed: '' },
        { expected: 'oxford', typed: '' },
      ]);
      const hits = await testPrisma().$queryRawUnsafe<Array<{ n: bigint }>>(
        `SELECT count(*) AS n FROM segment_attempts a WHERE a::text ILIKE '%whitmann%'`,
      );
      expect(Number(hits[0]!.n)).toBe(0);
    });

    it('keeps contractions: "I\'m twenty" is not "I am 20" (owner decision 2026-12-10)', async () => {
      const { accessToken, sessionId, segmentIds } = await setup();
      const a = await startAttempt(accessToken, sessionId, segmentIds[0]!);
      const res = await finish(accessToken, a.body.id, { outcome: 'completed', firstSubmitText: "I'm twenty" });
      expect(res.body.firstSubmitAccuracy).toBeCloseTo(1 / 3, 3);
    });

    it('score counts only revealed indexes inside the original words; out-of-range ones are refused (422)', async () => {
      const { accessToken, sessionId, segmentIds } = await setup();
      const a = await startAttempt(accessToken, sessionId, segmentIds[0]!); // "I am 20." — 3 words
      const bad = await finish(accessToken, a.body.id, { outcome: 'completed', finalProgress: { revealedWordIdx: [3] } });
      expect(bad.status).toBe(422);
      expect(bad.body.code).toBe('revealed_word_out_of_range');
      expectMatchesContract(bad, 'POST', '/attempts/{id}/finish');
      expect((await testPrisma().segmentAttempt.findUniqueOrThrow({ where: { id: a.body.id } })).status).toBe('in_progress');

      // an old in-progress attempt that stored token indexes: the stale ones are ignored
      await testPrisma().segmentAttempt.update({ where: { id: a.body.id }, data: { revealedWordIdx: [0, 4, 9] } });
      const ok = await finish(accessToken, a.body.id, { outcome: 'completed', finalProgress: { revealedWordIdx: [2] } });
      expect(ok.body.score).toBe(80);
      const row = await testPrisma().segmentAttempt.findUniqueOrThrow({ where: { id: a.body.id } });
      expect(row.revealedWordIdx).toEqual([0, 2]);
    });

    it('grades against the corrected answer when there is one (FR-030)', async () => {
      const { accessToken, sessionId, segmentIds } = await setup();
      await testPrisma().segment.update({ where: { id: segmentIds[0]! }, data: { editedText: 'I am 21.' } });
      const a = await startAttempt(accessToken, sessionId, segmentIds[0]!);
      const res = await finish(accessToken, a.body.id, { outcome: 'completed', firstSubmitText: 'I am twenty one' });
      expect(res.body.firstSubmitAccuracy).toBe(1);
    });

    it('skipped and revealed give score 0; no first check gives accuracy null', async () => {
      const { accessToken, sessionId, segmentIds } = await setup();
      const a = await startAttempt(accessToken, sessionId, segmentIds[0]!);
      const skipped = await finish(accessToken, a.body.id, { outcome: 'skipped', firstSubmitText: null });
      expect(skipped.body).toMatchObject({ score: 0, firstSubmitAccuracy: null });

      const b = await startAttempt(accessToken, sessionId, segmentIds[1]!);
      const revealed = await finish(accessToken, b.body.id, { outcome: 'revealed' });
      expect(revealed.body).toMatchObject({ score: 0, firstSubmitAccuracy: null });
      expect((await testPrisma().segmentAttempt.findUniqueOrThrow({ where: { id: b.body.id } })).status).toBe('revealed');
    });

    it('uses the score floor and the learner score weights from settings (Principle VII)', async () => {
      const { userId, accessToken, sessionId, segmentIds } = await setup();
      const a = await startAttempt(accessToken, sessionId, segmentIds[0]!);
      const floor = await finish(accessToken, a.body.id, { outcome: 'completed', finalProgress: { replaysFull: 40 } });
      expect(floor.body.score).toBe(10);

      await testPrisma().user.update({ where: { id: userId }, data: { settings: { score: { replayPenalty: 5 } } } });
      const b = await startAttempt(accessToken, sessionId, segmentIds[1]!);
      const weighted = await finish(accessToken, b.body.id, { outcome: 'completed', finalProgress: { replaysFull: 2 } });
      expect(weighted.body.score).toBe(90);
    });

    it('a repeated finish with the same outcome returns the stored result; a different outcome is 409', async () => {
      const { accessToken, sessionId, segmentIds } = await setup();
      const a = await startAttempt(accessToken, sessionId, segmentIds[0]!);
      const first = await finish(accessToken, a.body.id, { outcome: 'completed', firstSubmitText: 'I am 20', finalProgress: { replaysFull: 1 } });
      const again = await finish(accessToken, a.body.id, { outcome: 'completed', firstSubmitText: 'nothing like it' });
      expect(again.status).toBe(200);
      expect(again.body).toEqual(first.body);
      const other = await finish(accessToken, a.body.id, { outcome: 'skipped' });
      expect(other.status).toBe(409);
    });

    it('400 for an invalid body (unknown outcome, typed text too long, text in finalProgress)', async () => {
      const { accessToken, sessionId, segmentIds } = await setup();
      const a = await startAttempt(accessToken, sessionId, segmentIds[0]!);
      expect((await finish(accessToken, a.body.id, { outcome: 'done' })).status).toBe(400);
      expect((await finish(accessToken, a.body.id, { outcome: 'completed', firstSubmitText: 'a'.repeat(1001) })).status).toBe(400);
      expect((await finish(accessToken, a.body.id, { outcome: 'completed', finalProgress: { typedText: 'x' } })).status).toBe(400);
      expect((await testPrisma().segmentAttempt.findUniqueOrThrow({ where: { id: a.body.id } })).status).toBe('in_progress');
    });

    it("404 for another learner's attempt", async () => {
      const owner = await setup();
      const other = await loginAs(app, 'other@example.com');
      const a = await startAttempt(owner.accessToken, owner.sessionId, owner.segmentIds[0]!);
      expect((await finish(other.accessToken, a.body.id, { outcome: 'skipped' })).status).toBe(404);
    });

    it('lessonCompleted becomes true when the last sentence of the lesson is finished (FR-072)', async () => {
      const { accessToken, sessionId, segmentIds } = await setup();
      const results: boolean[] = [];
      for (const [i, segmentId] of segmentIds.entries()) {
        const a = await startAttempt(accessToken, sessionId, segmentId);
        const res = await finish(accessToken, a.body.id, { outcome: i % 3 === 0 ? 'skipped' : 'completed' });
        results.push(res.body.lessonCompleted as boolean);
      }
      expect(results).toEqual([...Array(FIXTURE_SEGMENTS.length - 1).fill(false), true]);
    });
  });

  describe('PUT /api/progress/{videoId}', () => {
    it('204: saves the position; the last write wins, also when it goes back (F-18)', async () => {
      const { userId, accessToken, videoId } = await setup();
      expect((await putProgress(accessToken, videoId, { currentSegmentIdx: 7 })).status).toBe(204);
      expect((await putProgress(accessToken, videoId, { currentSegmentIdx: 3 })).status).toBe(204);
      const row = await testPrisma().lessonProgress.findUniqueOrThrow({ where: { userId_videoId: { userId, videoId } } });
      expect(row.currentSegmentIdx).toBe(3);

      const lesson = await http().get(`/api/videos/${videoId}/lesson`).set('Authorization', auth(accessToken));
      expect(lesson.body.progress.currentSegmentIdx).toBe(3);
    });

    it('400 for an invalid body; 422 for a sentence index outside the lesson', async () => {
      const { accessToken, videoId } = await setup();
      expect((await putProgress(accessToken, videoId, { currentSegmentIdx: -1 })).status).toBe(400);
      expect((await putProgress(accessToken, videoId, {})).status).toBe(400);
      expect((await putProgress(accessToken, videoId, { currentSegmentIdx: FIXTURE_SEGMENTS.length })).status).toBe(422);
    });

    it("404 for another learner's video; their progress is unchanged", async () => {
      const owner = await setup();
      await putProgress(owner.accessToken, owner.videoId, { currentSegmentIdx: 5 }).expect(204);
      const other = await loginAs(app, 'other@example.com');
      expect((await putProgress(other.accessToken, owner.videoId, { currentSegmentIdx: 1 })).status).toBe(404);
      const row = await testPrisma().lessonProgress.findFirstOrThrow({ where: { videoId: owner.videoId } });
      expect(row).toMatchObject({ userId: owner.userId, currentSegmentIdx: 5 });
    });
  });

  describe('spec 002 US4: audio lessons', () => {
    /**
     * Stats and daily activity are built from these rows (segment_attempts with score and
     * ended_at, practice_sessions, lesson_progress); the stats endpoints themselves are not built
     * yet (spec 001 US5). An audio lesson must give the same rows as a YouTube lesson.
     */
    it('finishing attempts on an audio lesson stores the same practice data as on a YouTube lesson', async () => {
      const { userId, accessToken } = await loginAs(app);
      const yt = await seedFixtureLesson(testPrisma(), userId, 'youtubeAaaa');
      const audio = await seedFixtureLesson(testPrisma(), userId, 'audioBbbbbb');
      await testPrisma().video.update({
        where: { id: audio.videoId },
        data: { source: 'audio', youtubeId: null, audioSha256: 'd'.repeat(64), audioKey: 'audio/0b6f3c2e-8d1a-4c9b-9f3e-2a7d5c1e4b61.m4a' },
      });

      const practise = async (videoId: string, segmentIds: string[]) => {
        const s = await startSession(accessToken, videoId);
        expect(s.status).toBe(201);
        const finished: Array<Record<string, unknown>> = [];
        for (const [i, segmentId] of segmentIds.entries()) {
          const a = await startAttempt(accessToken, s.body.id as string, segmentId);
          expect(a.status).toBe(201);
          const res = await finish(accessToken, a.body.id, {
            outcome: 'completed',
            firstSubmitText: FIXTURE_SEGMENTS[i]!.text,
            finalProgress: { replaysFull: 1, replaysPartial: 0, submits: 1, revealedWordIdx: [], timeSpentMs: 5000 },
          });
          expect(res.status).toBe(200);
          finished.push(res.body as Record<string, unknown>);
        }
        expect((await putProgress(accessToken, videoId, { currentSegmentIdx: segmentIds.length - 1 })).status).toBe(204);
        return finished;
      };

      const ytResults = await practise(yt.videoId, yt.segmentIds);
      const audioResults = await practise(audio.videoId, audio.segmentIds);
      expect(audioResults).toEqual(ytResults);
      expect(audioResults.at(-1)).toMatchObject({ lessonCompleted: true });

      const rows = (videoId: string) =>
        testPrisma().segmentAttempt.findMany({
          where: { session: { userId, videoId } },
          select: { status: true, score: true, firstSubmitAccuracy: true, timeSpentMs: true, endedAt: true },
          orderBy: { startedAt: 'asc' },
        });
      const ytRows = await rows(yt.videoId);
      const audioRows = await rows(audio.videoId);
      expect(audioRows).toHaveLength(FIXTURE_SEGMENTS.length);
      const comparable = (r: Awaited<ReturnType<typeof rows>>) => r.map(({ endedAt, ...rest }) => ({ ...rest, ended: endedAt !== null }));
      expect(comparable(audioRows)).toEqual(comparable(ytRows));
      expect(await testPrisma().lessonProgress.findFirst({ where: { userId, videoId: audio.videoId } })).toMatchObject({
        currentSegmentIdx: FIXTURE_SEGMENTS.length - 1,
      });
    });
  });
});
