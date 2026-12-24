import type { INestApplication } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { FIXTURE_SEGMENTS, seedFixtureLesson } from '../../prisma/seed-fixture-lesson';
import { storeQuiz } from '../../src/quiz/quiz-store';
import { shortParts } from '../../src/quiz/short-parts';
import { expectMatchesContract } from '../contract/openapi-validator';
import { quizResult, seedQuiz } from './quiz-fixture';
import {
  createTestApp,
  disconnectTestPrisma,
  libraryAccountIdForTest,
  loginAs,
  testPrisma,
  truncateAll,
} from './setup';

/**
 * Spec 007 T036 (US1): the quiz read and the try lifecycle of contracts/learner-api.md. Limits are
 * counted by the server and hold under parallel calls (SC-008). The seeded quiz has three
 * questions; question `i` has the correct option `i`.
 */
const ENV = {
  QUIZ_ENABLED: 'true',
  LIBRARY_ENABLED: 'true',
  QUIZ_SHORT_PART_MIN_S: '5',
  QUIZ_SHORT_PART_MAX_S: '10',
};
const PARTS = shortParts(FIXTURE_SEGMENTS, 5, 10);

describe('quiz tries (spec 007 US1, api)', () => {
  let app: INestApplication;
  const prisma = testPrisma();
  const http = () => request(app.getHttpServer());

  interface Learner {
    userId: string;
    accessToken: string;
  }

  const as = (learner: Learner) => {
    const auth = `Bearer ${learner.accessToken}`;
    return {
      read: (videoId: string) => http().get(`/api/videos/${videoId}/quiz`).set('Authorization', auth),
      start: (videoId: string) => http().post(`/api/videos/${videoId}/quiz/tries`).set('Authorization', auth),
      listen: (tryId: string) => http().post(`/api/quiz-tries/${tryId}/listens`).set('Authorization', auth),
      save: (tryId: string, body: object) => http().patch(`/api/quiz-tries/${tryId}`).set('Authorization', auth).send(body),
      short: (tryId: string, startS: number) =>
        http().post(`/api/quiz-tries/${tryId}/short-plays`).set('Authorization', auth).send({ startS }),
      submit: (tryId: string, confirmBlank = true) =>
        http().post(`/api/quiz-tries/${tryId}/submit`).set('Authorization', auth).send({ confirmBlank }),
      result: (tryId: string) => http().get(`/api/quiz-tries/${tryId}`).set('Authorization', auth),
    };
  };

  /** A learner with an own ready lesson that has a quiz. */
  async function lesson(email = 'owner@example.com', youtubeId = 'quizLesson1') {
    const learner = await loginAs(app, email);
    const seeded = await seedFixtureLesson(prisma, learner.userId, youtubeId);
    const quizId = await seedQuiz(seeded.videoId);
    const rows = await prisma.quizQuestion.findMany({ where: { quizId }, orderBy: { position: 'asc' } });
    const q = rows.map((r) => r.id);
    return { learner, quiz: as(learner), videoId: seeded.videoId, quizId, q };
  }

  /** `lesson()` with an open try. */
  async function started() {
    const l = await lesson();
    const res = await l.quiz.start(l.videoId);
    expect(res.status).toBe(200);
    return { ...l, tryId: res.body.id as string };
  }

  /** One whole listen. */
  async function hear(quiz: ReturnType<typeof as>, tryId: string) {
    expect((await quiz.listen(tryId)).status).toBe(200);
    const ended = await quiz.save(tryId, { listenEnded: true });
    expect(ended.status).toBe(200);
    return ended.body;
  }

  const row = (tryId: string) => prisma.quizTry.findUniqueOrThrow({ where: { id: tryId } });
  const replaceQuiz = (userId: string, videoId: string) =>
    prisma.$transaction((tx) =>
      storeQuiz(tx, userId, videoId, quizResult(), { minQuestions: 3, maxQuestions: 10 }),
    );
  const code = (res: request.Response) => [res.status, res.body.code];

  describe('with the quiz on', () => {
    beforeAll(async () => {
      app = await createTestApp(ENV);
    });
    afterAll(async () => {
      await app.close();
    });
    beforeEach(async () => {
      await truncateAll();
    });

    describe('the read', () => {
      it('gives the lesson, limits and questions without answers or evidence', async () => {
        const l = await lesson();
        await prisma.video.update({ where: { id: l.videoId }, data: { durationS: 40 } });
        const res = await l.quiz.read(l.videoId);
        expect(res.status).toBe(200);
        expectMatchesContract(res, 'GET', '/videos/{videoId}/quiz');
        expect(res.body).toEqual({
          lesson: {
            videoId: l.videoId,
            title: expect.any(String),
            source: 'youtube',
            youtubeId: 'quizLesson1',
            durationS: 40,
            level: null,
            levelIsEstimate: false,
          },
          state: 'ready',
          // an own lesson with requests left (FR-037)
          canRecreate: true,
          lastTab: null,
          hasDictationProgress: false,
          limits: { listens: 2, shortPlays: 3, fullSpeeds: [1], laterSpeeds: [0.75, 1] },
          questions: l.q.map((id, i) => ({ id, type: 'detail', text: `Seed ${i}?`, options: ['one', 'two', 'three'] })),
          openTry: null,
          results: { first: null, latest: null },
        });
        expect(res.text).not.toMatch(/answerIdx|"correct"|evidence|Seed sentence|Whitman teaches/);
        // reading starts no try
        expect(await prisma.quizTry.count()).toBe(0);
      });

      it('says whether the learner has dictation progress', async () => {
        const l = await lesson();
        await prisma.lessonProgress.create({ data: { userId: l.learner.userId, videoId: l.videoId, currentSegmentIdx: 1 } });
        expect((await l.quiz.read(l.videoId)).body.hasDictationProgress).toBe(true);
        const other = await loginAs(app, 'other@example.com');
        const own = await seedFixtureLesson(prisma, other.userId, 'otherLesson');
        expect((await as(other).read(own.videoId)).body.hasDictationProgress).toBe(false);
      });

      it.each([
        [null, 'preparing'],
        ['queued' as const, 'preparing'],
        ['unavailable' as const, 'unavailable'],
      ])('quiz_state %p → %s, no questions', async (quizState, state) => {
        const learner = await loginAs(app);
        const own = await seedFixtureLesson(prisma, learner.userId);
        await prisma.video.update({ where: { id: own.videoId }, data: { quizState } });
        const res = await as(learner).read(own.videoId);
        expect(res.body).toMatchObject({ state, questions: [], openTry: null });
        expect(code(await as(learner).start(own.videoId))).toEqual([409, 'quiz_unavailable']);
      });

      it('fewer than 3 active questions left: unavailable, and no new try', async () => {
        const l = await lesson();
        await prisma.quizQuestion.update({ where: { id: l.q[0]! }, data: { removedAt: new Date() } });
        expect((await l.quiz.read(l.videoId)).body).toMatchObject({ state: 'unavailable', questions: [] });
        expect(code(await l.quiz.start(l.videoId))).toEqual([409, 'quiz_unavailable']);
        expect(await prisma.quizTry.count()).toBe(0);
      });

      it('shows the confirmed level of a library lesson only, and the estimate of an own lesson', async () => {
        const learner = await loginAs(app);
        await prisma.user.update({ where: { id: learner.userId }, data: { libraryAccess: true } });
        const estimate = { level: 'B2', confidence: 'low', reasons: ['x'], hardWords: [] };
        const lib = await seedFixtureLesson(prisma, await libraryAccountIdForTest(), 'libLesson01');
        const own = await seedFixtureLesson(prisma, learner.userId, 'ownLesson01');
        await prisma.video.updateMany({ data: { levelEstimate: estimate } });
        const level = async (id: string) => {
          const res = await as(learner).read(id);
          expectMatchesContract(res, 'GET', '/videos/{videoId}/quiz');
          return [res.body.lesson.level, res.body.lesson.levelIsEstimate];
        };
        // an estimate is marked as one (spec 004 FR-043); a library lesson never shows its estimate
        expect([await level(own.videoId), await level(lib.videoId)]).toEqual([
          ['B2', true],
          [null, false],
        ]);
        await prisma.video.update({ where: { id: lib.videoId }, data: { cefrLevel: 'A2' } });
        expect(await level(lib.videoId)).toEqual(['A2', false]);
        await prisma.video.update({ where: { id: own.videoId }, data: { levelEstimate: Prisma.DbNull } });
        expect(await level(own.videoId)).toEqual([null, false]);
      });

      it('404 for a lesson the learner may not open, 409 when not ready, 401 without a token', async () => {
        const l = await lesson();
        const stranger = as(await loginAs(app, 'stranger@example.com'));
        expect(code(await stranger.read(l.videoId))).toEqual([404, 'video_not_found']);
        expect(code(await stranger.start(l.videoId))).toEqual([404, 'video_not_found']);
        expect(code(await l.quiz.read('not-an-id'))).toEqual([404, 'video_not_found']);
        const lib = await seedFixtureLesson(prisma, await libraryAccountIdForTest(), 'libLesson01');
        await seedQuiz(lib.videoId);
        expect((await stranger.read(lib.videoId)).status).toBe(404);
        expect((await http().get(`/api/videos/${l.videoId}/quiz`)).status).toBe(401);
        expect((await http().post(`/api/quiz-tries/${uuidv7()}/listens`)).status).toBe(401);

        await prisma.video.update({ where: { id: l.videoId }, data: { status: 'processing' } });
        const res = await l.quiz.read(l.videoId);
        expect(code(res)).toEqual([409, 'video_not_ready']);
        expect(code(await l.quiz.start(l.videoId))).toEqual([409, 'video_not_ready']);
      });
    });

    describe('starting a try', () => {
      it('creates one try, then returns it (200 both times)', async () => {
        const l = await lesson();
        const res = await l.quiz.start(l.videoId);
        expect(res.status).toBe(200);
        expectMatchesContract(res, 'POST', '/videos/{videoId}/quiz/tries');
        expect(res.body).toEqual({
          id: expect.any(String),
          number: 1,
          answers: {},
          listensStarted: 0,
          listensFinished: 0,
          shortPlaysUsed: 0,
          positionS: 0,
          shortParts: [],
        });
        expect((await l.quiz.start(l.videoId)).body.id).toBe(res.body.id);
        expect((await l.quiz.read(l.videoId)).body.openTry).toEqual(res.body);
        expect(await row(res.body.id)).toMatchObject({ userId: l.learner.userId, quizId: l.quizId, questionIds: l.q });
      });

      it('parallel calls make one try', async () => {
        const l = await lesson();
        const all = await Promise.all(Array.from({ length: 6 }, () => l.quiz.start(l.videoId)));
        expect(all.map((r) => r.status)).toEqual(Array(6).fill(200));
        expect(new Set(all.map((r) => r.body.id)).size).toBe(1);
        expect(await prisma.quizTry.count()).toBe(1);
      });

      it('waits while a quiz is being replaced, then uses the new quiz', async () => {
        const l = await lesson();
        let pending: Promise<request.Response> | undefined;
        await prisma.$transaction(async (tx) => {
          await storeQuiz(tx, l.learner.userId, l.videoId, quizResult(), { minQuestions: 3, maxQuestions: 10 });
          pending = l.quiz.start(l.videoId).then((r) => r);
          await new Promise((resolve) => setTimeout(resolve, 300));
          expect(await prisma.quizTry.count()).toBe(0);
        });
        const res = await pending!;
        expect(res.status).toBe(200);
        expect((await row(res.body.id)).quizId).not.toBe(l.quizId);
      });
    });

    describe('listens', () => {
      it('counts a listen once, resumes it, and allows two', async () => {
        const s = await started();
        const first = await s.quiz.listen(s.tryId);
        expect(first.status).toBe(200);
        expectMatchesContract(first, 'POST', '/quiz-tries/{tryId}/listens');
        expect(first.body).toMatchObject({ listensStarted: 1, listensFinished: 0 });

        await s.quiz.save(s.tryId, { positionS: 7.5 });
        const resumed = await s.quiz.listen(s.tryId);
        expect(resumed.body).toMatchObject({ listensStarted: 1, listensFinished: 0, positionS: 7.5 });

        const ended = await s.quiz.save(s.tryId, { listenEnded: true });
        expect(ended.body).toMatchObject({ listensStarted: 1, listensFinished: 1, positionS: 0, shortParts: [] });

        expect((await s.quiz.listen(s.tryId)).body).toMatchObject({ listensStarted: 2, positionS: 0 });
        const done = await s.quiz.save(s.tryId, { listenEnded: true });
        expect(done.body).toMatchObject({ listensStarted: 2, listensFinished: 2, shortParts: PARTS });
        expect(code(await s.quiz.listen(s.tryId))).toEqual([409, 'listen_limit']);
      });

      it('starting a new listen resets the position, so a refresh does not resume near the end', async () => {
        const s = await started();
        await s.quiz.listen(s.tryId);
        await s.quiz.save(s.tryId, { positionS: 30 });
        await s.quiz.save(s.tryId, { listenEnded: true });
        await s.quiz.listen(s.tryId);
        expect((await s.quiz.read(s.videoId)).body.openTry.positionS).toBe(0);
        // forward only inside this listen, whatever the last listen reached
        expect((await s.quiz.save(s.tryId, { positionS: 5 })).body.positionS).toBe(5);
      });

      it('a repeated end report on a closed listen is harmless', async () => {
        const s = await started();
        await s.quiz.listen(s.tryId);
        const body = { answers: { [s.q[0]!]: 0 }, listenEnded: true };
        const first = await s.quiz.save(s.tryId, body);
        const again = await s.quiz.save(s.tryId, body);
        expect(again.status).toBe(200);
        expect(again.body).toEqual(first.body);
        expect(again.body).toMatchObject({ listensStarted: 1, listensFinished: 1 });
      });

      it('parallel calls count one listen', async () => {
        const s = await started();
        const listen = () => Promise.all(Array.from({ length: 6 }, () => s.quiz.listen(s.tryId)));
        expect((await listen()).map((r) => r.body.listensStarted)).toEqual(Array(6).fill(1));
        await s.quiz.save(s.tryId, { listenEnded: true });
        expect((await listen()).map((r) => r.body.listensStarted)).toEqual(Array(6).fill(2));
        expect(await row(s.tryId)).toMatchObject({ listensStarted: 2, listensFinished: 1 });
      });

      it('fixes the first answers when listen 2 starts', async () => {
        const s = await started();
        await s.quiz.save(s.tryId, { answers: { [s.q[0]!]: 0 } });
        await hear(s.quiz, s.tryId);
        await s.quiz.save(s.tryId, { answers: { [s.q[1]!]: 0 } });
        expect((await row(s.tryId)).firstAnswers).toBeNull();
        await s.quiz.listen(s.tryId);
        await s.quiz.save(s.tryId, { answers: { [s.q[1]!]: 1, [s.q[2]!]: 2 } });
        expect(await row(s.tryId)).toMatchObject({
          firstAnswers: { [s.q[0]!]: 0, [s.q[1]!]: 0 },
          answers: { [s.q[0]!]: 0, [s.q[1]!]: 1, [s.q[2]!]: 2 },
        });
        // resuming listen 2 does not fix them again
        await s.quiz.listen(s.tryId);
        expect((await row(s.tryId)).firstAnswers).toEqual({ [s.q[0]!]: 0, [s.q[1]!]: 0 });
      });
    });

    describe('saving', () => {
      it('takes the whole answers map on each save, during and between listens', async () => {
        const s = await started();
        await s.quiz.save(s.tryId, { answers: { [s.q[0]!]: 2 } });
        const res = await s.quiz.save(s.tryId, { answers: { [s.q[0]!]: 2, [s.q[1]!]: 1 } });
        expectMatchesContract(res, 'PATCH', '/quiz-tries/{tryId}');
        expect(res.body.answers).toEqual({ [s.q[0]!]: 2, [s.q[1]!]: 1 });
        // a map that lacks an answer (another device) does not erase it
        const other = await s.quiz.save(s.tryId, { answers: { [s.q[2]!]: 0 } });
        expect(other.body.answers).toEqual({ [s.q[0]!]: 2, [s.q[1]!]: 1, [s.q[2]!]: 0 });
      });

      it('moves the position forward only, and only inside a listen', async () => {
        const s = await started();
        expect((await s.quiz.save(s.tryId, { positionS: 9 })).body.positionS).toBe(0);
        await s.quiz.listen(s.tryId);
        expect((await s.quiz.save(s.tryId, { positionS: 12 })).body.positionS).toBe(12);
        expect((await s.quiz.save(s.tryId, { positionS: 4 })).body.positionS).toBe(12);
        expect((await s.quiz.save(s.tryId, { positionS: 13 })).body.positionS).toBe(13);
      });

      it.each([
        ['an unknown question', () => ({ answers: { [uuidv7()]: 0 } })],
        ['an unknown option', (q: string) => ({ answers: { [q]: 3 } })],
        ['a key that is no id', () => ({ answers: { nope: 1 } })],
      ])('422 for %s (the client reads this as "the quiz changed")', async (_name, body) => {
        const s = await started();
        const res = await s.quiz.save(s.tryId, body(s.q[0]!));
        expect(code(res)).toEqual([422, 'validation_error']);
        expectMatchesContract(res, 'PATCH', '/quiz-tries/{tryId}');
        expect((await row(s.tryId)).answers).toEqual({});
      });

      it.each([
        ['an unknown field', { listensStarted: 0 }],
        ['a negative position', { positionS: -1 }],
        ['answers that are not a map', { answers: [0] }],
      ])('400, not 422, for %s', async (_name, body) => {
        const s = await started();
        expect((await s.quiz.save(s.tryId, body)).status).toBe(400);
        expect(await row(s.tryId)).toMatchObject({ answers: {}, positionS: 0 });
      });
    });

    describe('short plays', () => {
      it('are locked until both listens have finished; three in one try', async () => {
        const s = await started();
        expect(code(await s.quiz.short(s.tryId, PARTS[0]!.startS))).toEqual([409, 'short_plays_locked']);
        await hear(s.quiz, s.tryId);
        await s.quiz.listen(s.tryId);
        expect(code(await s.quiz.short(s.tryId, PARTS[0]!.startS))).toEqual([409, 'short_plays_locked']);
        await s.quiz.save(s.tryId, { listenEnded: true });

        expect((await s.quiz.short(s.tryId, PARTS[0]!.startS + 1)).status).toBe(400);
        for (const used of [1, 2, 3]) {
          const res = await s.quiz.short(s.tryId, PARTS[1]!.startS);
          expect(res.status).toBe(200);
          expectMatchesContract(res, 'POST', '/quiz-tries/{tryId}/short-plays');
          expect(res.body.shortPlaysUsed).toBe(used);
        }
        expect(code(await s.quiz.short(s.tryId, PARTS[0]!.startS))).toEqual([409, 'short_play_limit']);
      });

      it('parallel calls never pass the limit', async () => {
        const s = await started();
        await hear(s.quiz, s.tryId);
        await hear(s.quiz, s.tryId);
        const all = await Promise.all(Array.from({ length: 8 }, () => s.quiz.short(s.tryId, PARTS[0]!.startS)));
        expect(all.filter((r) => r.status === 200)).toHaveLength(3);
        expect(all.filter((r) => r.body.code === 'short_play_limit')).toHaveLength(5);
        expect((await row(s.tryId)).shortPlaysUsed).toBe(3);
      });
    });

    describe('submit and result', () => {
      it('needs one finished listen and a confirmation of blanks', async () => {
        const s = await started();
        expect(code(await s.quiz.submit(s.tryId))).toEqual([409, 'listen_not_finished']);
        await s.quiz.listen(s.tryId);
        expect(code(await s.quiz.submit(s.tryId))).toEqual([409, 'listen_not_finished']);
        await s.quiz.save(s.tryId, { listenEnded: true, answers: { [s.q[1]!]: 1 } });
        const res = await s.quiz.submit(s.tryId, false);
        expect(code(res)).toEqual([409, 'blank_answers']);
        expectMatchesContract(res, 'POST', '/quiz-tries/{tryId}/submit');
        expect(res.body.questionIds).toEqual([s.q[0], s.q[2]]);
        expect((await row(s.tryId)).submittedAt).toBeNull();
        expect(code(await s.quiz.result(s.tryId))).toEqual([409, 'try_not_submitted']);
      });

      it('gives both scores, answers, evidence and the transcript; a second submit changes nothing', async () => {
        const s = await started();
        await prisma.segment.updateMany({ where: { videoId: s.videoId, idx: 0 }, data: { editedText: 'A corrected line.' } });
        await s.quiz.save(s.tryId, { answers: { [s.q[0]!]: 0, [s.q[1]!]: 0 } });
        await hear(s.quiz, s.tryId);
        await s.quiz.listen(s.tryId);
        await s.quiz.save(s.tryId, { listenEnded: true, answers: { [s.q[1]!]: 1, [s.q[2]!]: 2 } });

        const res = await s.quiz.submit(s.tryId, false);
        expect(res.status).toBe(200);
        expectMatchesContract(res, 'POST', '/quiz-tries/{tryId}/submit');
        expect(res.body).toEqual({
          tryId: s.tryId,
          number: 1,
          firstScore: 33,
          finalScore: 100,
          total: 3,
          listensUsed: 2,
          shortPlaysUsed: 0,
          submittedAt: expect.any(String),
          questions: [0, 1, 2].map((i) => ({
            id: s.q[i],
            text: `Seed ${i}?`,
            options: ['one', 'two', 'three'],
            firstAnswer: [0, 0, null][i],
            finalAnswer: i,
            correct: i,
            evidence: [{ text: `Seed sentence ${i}.`, start: i, end: i + 1 }],
            removed: false,
            reported: false,
            reportable: false,
          })),
          transcript: FIXTURE_SEGMENTS.map((f) => ({
            text: f.idx === 0 ? 'A corrected line.' : f.text,
            start: f.start,
            end: f.end,
          })),
        });
        expect((await s.quiz.submit(s.tryId)).body).toEqual(res.body);
        const read = await s.quiz.result(s.tryId);
        expectMatchesContract(read, 'GET', '/quiz-tries/{tryId}');
        expect(read.body).toEqual(res.body);
        for (const call of [
          s.quiz.listen(s.tryId),
          s.quiz.save(s.tryId, { answers: { [s.q[0]!]: 1 } }),
          s.quiz.short(s.tryId, PARTS[0]!.startS),
        ]) {
          expect(code(await call)).toEqual([409, 'try_submitted']);
        }
      });

      it('parallel submits fix one result', async () => {
        const s = await started();
        await hear(s.quiz, s.tryId);
        const all = await Promise.all(Array.from({ length: 4 }, () => s.quiz.submit(s.tryId)));
        expect(all.map((r) => r.status)).toEqual([200, 200, 200, 200]);
        expect(new Set(all.map((r) => r.body.submittedAt)).size).toBe(1);
      });

      it('leaves a removed question out of the scores and marks it', async () => {
        const s = await started();
        await s.quiz.save(s.tryId, { answers: { [s.q[0]!]: 0 } });
        await hear(s.quiz, s.tryId);
        await s.quiz.submit(s.tryId);
        await prisma.quizQuestion.update({ where: { id: s.q[0]! }, data: { removedAt: new Date() } });
        const res = await s.quiz.result(s.tryId);
        expect(res.body).toMatchObject({ firstScore: 0, finalScore: 0, total: 2 });
        expect(res.body.questions.map((x: { removed: boolean }) => x.removed)).toEqual([true, false, false]);
      });

      it('does not ask for a removed question, and does not show it in an open try', async () => {
        const s = await started();
        await prisma.quizQuestion.update({ where: { id: s.q[2]! }, data: { removedAt: new Date() } });
        await s.quiz.save(s.tryId, { answers: { [s.q[0]!]: 0, [s.q[1]!]: 1 } });
        await hear(s.quiz, s.tryId);
        expect((await s.quiz.read(s.videoId)).body.questions.map((x: { id: string }) => x.id)).toEqual(s.q.slice(0, 2));
        expect((await s.quiz.submit(s.tryId, false)).body).toMatchObject({ finalScore: 100, total: 2 });
      });

      it('does not count for the streak or the day (FR-030)', async () => {
        const s = await started();
        await hear(s.quiz, s.tryId);
        await s.quiz.submit(s.tryId);
        expect(await prisma.dailyActivity.count()).toBe(0);
        expect(await prisma.lessonCompletion.count()).toBe(0);
      });

      it('accepts the activity kind quiz', async () => {
        const l = await lesson();
        const res = await http()
          .post('/api/activity')
          .set('Authorization', `Bearer ${l.learner.accessToken}`)
          .send({ activeSeconds: 30, kind: 'quiz' });
        expect(res.status).toBe(204);
      });

      it('the read shows the first and latest result; a new try starts empty', async () => {
        const s = await started();
        await hear(s.quiz, s.tryId);
        await s.quiz.submit(s.tryId);
        const second = await s.quiz.start(s.videoId);
        expect(second.body).toMatchObject({ number: 2, answers: {}, listensStarted: 0, shortPlaysUsed: 0 });
        await s.quiz.save(second.body.id, { answers: { [s.q[0]!]: 0 } });
        await hear(s.quiz, second.body.id);
        await s.quiz.submit(second.body.id);
        const res = await s.quiz.read(s.videoId);
        expectMatchesContract(res, 'GET', '/videos/{videoId}/quiz');
        const summary = { firstScore: 0, finalScore: 0, total: 3, submittedAt: expect.any(String) };
        expect(res.body.results).toEqual({
          first: { ...summary, tryId: s.tryId, number: 1 },
          latest: { ...summary, tryId: second.body.id, number: 2, firstScore: 33, finalScore: 33 },
        });
      });
    });

    describe('retake and past results (US4)', () => {
      it('every retake starts empty with fresh limits; old tries do not change; first and latest of three', async () => {
        const s = await started();
        await s.quiz.save(s.tryId, { answers: { [s.q[0]!]: 0 } });
        await hear(s.quiz, s.tryId);
        await hear(s.quiz, s.tryId);
        for (let i = 0; i < 3; i++) await s.quiz.short(s.tryId, PARTS[0]!.startS);
        await s.quiz.submit(s.tryId);
        const firstRow = await row(s.tryId);

        const ids = [s.tryId];
        for (const number of [2, 3]) {
          const next = await s.quiz.start(s.videoId);
          expect(next.body).toEqual({
            id: expect.any(String),
            number,
            answers: {},
            listensStarted: 0,
            listensFinished: 0,
            shortPlaysUsed: 0,
            positionS: 0,
            shortParts: [],
          });
          ids.push(next.body.id);
          await s.quiz.save(next.body.id, { answers: { [s.q[0]!]: 0, [s.q[1]!]: 1 } });
          await hear(s.quiz, next.body.id);
          await s.quiz.submit(next.body.id);
        }
        expect(await row(s.tryId)).toEqual(firstRow);
        const results = (await s.quiz.read(s.videoId)).body.results;
        expect(results.first).toMatchObject({ tryId: ids[0], number: 1, finalScore: 33 });
        expect(results.latest).toMatchObject({ tryId: ids[2], number: 3, finalScore: 67 });
        for (const id of ids) expect((await s.quiz.result(id)).status).toBe(200);
      });

      it('with fewer than 3 questions left the read is unavailable but keeps the results', async () => {
        const s = await started();
        await s.quiz.save(s.tryId, { answers: { [s.q[1]!]: 1 } });
        await hear(s.quiz, s.tryId);
        await s.quiz.submit(s.tryId);
        await prisma.quizQuestion.update({ where: { id: s.q[0]! }, data: { removedAt: new Date() } });
        const res = await s.quiz.read(s.videoId);
        expectMatchesContract(res, 'GET', '/videos/{videoId}/quiz');
        expect(res.body).toMatchObject({ state: 'unavailable', questions: [], openTry: null });
        expect(res.body.results.latest).toMatchObject({ tryId: s.tryId, finalScore: 50, total: 2 });
        expect(res.body.results.first).toEqual(res.body.results.latest);
        expect((await s.quiz.result(s.tryId)).status).toBe(200);
        expect(code(await s.quiz.start(s.videoId))).toEqual([409, 'quiz_unavailable']);
      });
    });

    it("another learner's try is 404 on every route, and a learner who lost access gets 404 too", async () => {
      const learner = await loginAs(app);
      await prisma.user.update({ where: { id: learner.userId }, data: { libraryAccess: true } });
      const lib = await seedFixtureLesson(prisma, await libraryAccountIdForTest(), 'libLesson01');
      await seedQuiz(lib.videoId);
      const tryId = (await as(learner).start(lib.videoId)).body.id as string;
      await hear(as(learner), tryId);

      const stranger = await loginAs(app, 'stranger@example.com');
      await prisma.user.update({ where: { id: stranger.userId }, data: { libraryAccess: true } });
      const calls = (who: ReturnType<typeof as>) => [
        who.listen(tryId),
        who.save(tryId, { positionS: 1 }),
        who.short(tryId, 0),
        who.submit(tryId),
        who.result(tryId),
      ];
      for (const call of calls(as(stranger))) expect(code(await call)).toEqual([404, 'quiz_try_not_found']);
      expect((await as(stranger).result('not-an-id')).status).toBe(404);
      // the stranger's own try on the same library lesson is a different one
      expect((await as(stranger).start(lib.videoId)).body.id).not.toBe(tryId);

      await prisma.user.update({ where: { id: learner.userId }, data: { libraryAccess: false } });
      for (const call of calls(as(learner))) expect(code(await call)).toEqual([404, 'quiz_try_not_found']);
      expect((await row(tryId)).submittedAt).toBeNull();
    });

    it('a replaced quiz: every call on the open try says quiz_changed; a new try uses the new quiz', async () => {
      const s = await started();
      await s.quiz.save(s.tryId, { answers: { [s.q[0]!]: 0 } });
      await hear(s.quiz, s.tryId);
      await replaceQuiz(s.learner.userId, s.videoId);

      for (const call of [
        () => s.quiz.listen(s.tryId),
        () => s.quiz.save(s.tryId, { answers: { [s.q[0]!]: 1 } }),
        () => s.quiz.short(s.tryId, PARTS[0]!.startS),
        () => s.quiz.submit(s.tryId),
        () => s.quiz.save(s.tryId, { positionS: 3 }),
      ]) {
        expect(code(await call())).toEqual([409, 'quiz_changed']);
      }
      expect((await s.quiz.result(s.tryId)).status).toBe(409);

      const read = await s.quiz.read(s.videoId);
      expect(read.body).toMatchObject({ state: 'ready', openTry: null });
      expect(read.body.questions.map((x: { text: string }) => x.text)).toContain('Sample question 0?');

      const fresh = await s.quiz.start(s.videoId);
      expect(fresh.body).toMatchObject({ number: 1, answers: {}, listensStarted: 0 });
      expect(fresh.body.id).not.toBe(s.tryId);
      // nothing of the old try is kept
      expect(await prisma.quizTry.findMany({ select: { id: true, submittedAt: true } })).toEqual([
        { id: fresh.body.id, submittedAt: null },
      ]);
    });

    it('a submitted try keeps its result after the quiz is replaced', async () => {
      const s = await started();
      await hear(s.quiz, s.tryId);
      const submitted = await s.quiz.submit(s.tryId);
      await replaceQuiz(s.learner.userId, s.videoId);
      expect((await s.quiz.result(s.tryId)).body).toEqual(submitted.body);
      expect((await s.quiz.submit(s.tryId)).body).toEqual(submitted.body);
      expect((await s.quiz.read(s.videoId)).body.results.latest.tryId).toBe(s.tryId);
    });
  });

  describe('with QUIZ_ENABLED=false', () => {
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

    it('withdraws open tries and results: every try route answers 409 quiz_unavailable', async () => {
      const l = await lesson();
      const tryRow = (number: number, submittedAt: Date | null) =>
        prisma.quizTry.create({
          data: {
            id: uuidv7(),
            userId: l.learner.userId,
            videoId: l.videoId,
            quizId: l.quizId,
            number,
            questionIds: l.q,
            answers: { [l.q[0]!]: 0 },
            listensStarted: 2,
            listensFinished: 2,
            submittedAt,
          },
        });
      const done = await tryRow(1, new Date());
      const open = await tryRow(2, null);
      const before = await prisma.quizTry.findMany({ orderBy: { number: 'asc' } });

      const calls = [
        [() => l.quiz.start(l.videoId), 'POST', '/videos/{videoId}/quiz/tries'],
        [() => l.quiz.listen(open.id), 'POST', '/quiz-tries/{tryId}/listens'],
        [() => l.quiz.save(open.id, { answers: { [l.q[1]!]: 1 } }), 'PATCH', '/quiz-tries/{tryId}'],
        [() => l.quiz.short(open.id, 0), 'POST', '/quiz-tries/{tryId}/short-plays'],
        [() => l.quiz.submit(open.id), 'POST', '/quiz-tries/{tryId}/submit'],
        [() => l.quiz.submit(done.id), 'POST', '/quiz-tries/{tryId}/submit'],
        [() => l.quiz.result(done.id), 'GET', '/quiz-tries/{tryId}'],
      ] as const;
      for (const [call, method, path] of calls) {
        const res = await call();
        expect(code(res)).toEqual([409, 'quiz_unavailable']);
        expectMatchesContract(res, method, path);
        expect(res.text).not.toMatch(/Seed|answers|correct|evidence/);
      }
      expect(await prisma.quizTry.findMany({ orderBy: { number: 'asc' } })).toEqual(before);
    });

    it('the read says off with no questions, and no new try starts', async () => {
      const l = await lesson();
      const res = await l.quiz.read(l.videoId);
      expectMatchesContract(res, 'GET', '/videos/{videoId}/quiz');
      expect(res.body).toMatchObject({
        state: 'off',
        questions: [],
        openTry: null,
        results: { first: null, latest: null },
      });
      expect(code(await l.quiz.start(l.videoId))).toEqual([409, 'quiz_unavailable']);
      expect(await prisma.quizTry.count()).toBe(0);
    });
  });
});
