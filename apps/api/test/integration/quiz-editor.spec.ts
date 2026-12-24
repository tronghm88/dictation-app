import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { seedFixtureLesson } from '../../prisma/seed-fixture-lesson';
import { expectMatchesContract } from '../contract/openapi-validator';
import { auth, moderator } from './editor-fixture';
import { seedQuiz } from './quiz-fixture';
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
 * Spec 007 T067 (US5): moderators and the admin read, edit, delete and recreate the questions of
 * library lessons; learners recreate the quiz of their own lesson (FR-037, FR-038). Question `i`
 * of the seeded quiz has the correct option `i`.
 */
describe('quiz editor and recreate (spec 007 US5, api)', () => {
  let app: INestApplication;
  let cookie: string;
  let adminId: string;
  const prisma = testPrisma();
  const http = () => request(app.getHttpServer());

  type Actor = { userId: string; accessToken: string };
  let mod: Actor;

  async function lesson(ownerId?: string, youtubeId = 'libLesson01', quiz = true) {
    const libraryId = await libraryAccountIdForTest();
    const seeded = await seedFixtureLesson(prisma, ownerId ?? libraryId, youtubeId);
    if (!ownerId) await prisma.video.update({ where: { id: seeded.videoId }, data: { origin: 'admin_link' } });
    const quizId = quiz ? await seedQuiz(seeded.videoId) : uuidv7();
    const rows = await prisma.quizQuestion.findMany({ where: { quizId }, orderBy: { position: 'asc' } });
    return { ...seeded, quizId, q: rows.map((r) => r.id) };
  }

  async function reader(email: string): Promise<Actor> {
    const me = await loginAs(app, email);
    await prisma.user.update({ where: { id: me.userId }, data: { libraryAccess: true } });
    return me;
  }

  /** The two route families of one service. */
  const staff = (kind: 'moderator' | 'admin') => {
    const set = (req: request.Test) =>
      kind === 'admin' ? req.set('Origin', TEST_ORIGIN).set('Cookie', cookie) : req.set('Authorization', auth(mod.accessToken));
    const base = kind === 'admin' ? '/api/admin' : '/api/moderation';
    const lessonPath = (id: string) =>
      kind === 'admin' ? `${base}/library/${id}/editor/quiz` : `${base}/lessons/${id}/quiz`;
    return {
      kind,
      lessonTemplate: kind === 'admin' ? '/admin/library/{videoId}/editor/quiz' : '/moderation/lessons/{videoId}/quiz',
      questionTemplate: `/${kind === 'admin' ? 'admin' : 'moderation'}/quiz-questions/{questionId}`,
      read: (videoId: string) => set(http().get(lessonPath(videoId))),
      recreate: (videoId: string) => set(http().post(`${lessonPath(videoId)}/recreate`)),
      edit: (questionId: string, body: object) => set(http().put(`${base}/quiz-questions/${questionId}`)).send(body),
      remove: (questionId: string) => set(http().delete(`${base}/quiz-questions/${questionId}`)),
    };
  };

  const edit = { text: ' A better question? ', options: [' first ', 'second', 'third'], answerIdx: 2 };
  const state = async (id: string) => (await prisma.video.findUniqueOrThrow({ where: { id } })).quizState;
  const jobs = (videoId: string) => prisma.job.findMany({ where: { refId: videoId, type: 'create_quiz' } });
  const audit = (kind: 'quiz_question_edit' | 'quiz_question_remove' | 'quiz_recreate_request') =>
    prisma.auditEvent.findMany({ where: { kind } });
  const finishJobs = () => prisma.job.updateMany({ data: { status: 'done' } });

  async function submittedTry(l: Actor, videoId: string, q: string[]) {
    const call = (path: string) => http().post(`/api${path}`).set('Authorization', auth(l.accessToken));
    const tryId = (await call(`/videos/${videoId}/quiz/tries`)).body.id as string;
    await call(`/quiz-tries/${tryId}/listens`);
    await http()
      .patch(`/api/quiz-tries/${tryId}`)
      .set('Authorization', auth(l.accessToken))
      .send({ answers: Object.fromEntries(q.map((id, i) => [id, i])), listenEnded: true });
    return (await call(`/quiz-tries/${tryId}/submit`).send({ confirmBlank: true })).body;
  }

  beforeAll(async () => {
    app = await createTestApp({ QUIZ_ENABLED: 'true', LIBRARY_ENABLED: 'true' });
  });
  afterAll(async () => {
    await app.close();
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    await truncateAll();
    adminId = (await createAdmin()).id;
    cookie = await adminLogin(app);
    mod = await moderator(app, prisma);
  });

  describe.each(['moderator', 'admin'] as const)('%s', (kind) => {
    const api = () => staff(kind);
    const actor = () => (kind === 'admin' ? { adminId, actorUserId: null } : { adminId: null, actorUserId: mod.userId });

    it('reads the quiz with answers, evidence and its notices', async () => {
      const lib = await lesson();
      const res = await api().read(lib.videoId);
      expect(res.status).toBe(200);
      expectMatchesContract(res, 'GET', api().lessonTemplate);
      expect(res.body).toEqual({
        state: 'ready',
        outOfDate: false,
        levelDiffers: false,
        level: 'B1',
        promptVersion: 'quiz-v1',
        model: 'seed-model',
        jobOpen: false,
        questions: lib.q.map((id, i) => ({
          id,
          type: 'detail',
          text: `Seed ${i}?`,
          options: ['one', 'two', 'three'],
          answerIdx: i,
          evidence: [{ text: `Seed sentence ${i}.`, start: i, end: i + 1 }],
        })),
      });
      await prisma.video.update({ where: { id: lib.videoId }, data: { timelineVersion: 2, cefrLevel: 'C1' } });
      await prisma.job.create({
        data: { id: uuidv7(), userId: await libraryAccountIdForTest(), type: 'create_quiz', refId: lib.videoId },
      });
      expect((await api().read(lib.videoId)).body).toMatchObject({ outOfDate: true, levelDiffers: true, jobOpen: true });
    });

    it('a lesson without a quiz: the state, null fields, no questions', async () => {
      const lib = await lesson(undefined, 'libNoQuiz01', false);
      const res = await api().read(lib.videoId);
      expectMatchesContract(res, 'GET', api().lessonTemplate);
      expect(res.body).toEqual({
        state: 'preparing',
        outOfDate: false,
        levelDiffers: false,
        level: null,
        promptVersion: null,
        model: null,
        jobOpen: false,
        questions: [],
      });
      await prisma.video.update({ where: { id: lib.videoId }, data: { quizState: 'unavailable' } });
      expect((await api().read(lib.videoId)).body.state).toBe('unavailable');
    });

    it('edit: a new version keeps type, position and evidence; old results do not change', async () => {
      const lib = await lesson();
      const learner = await reader('a@example.com');
      const before = await submittedTry(learner, lib.videoId, lib.q);
      const res = await api().edit(lib.q[0]!, edit);
      expect(res.status).toBe(200);
      expectMatchesContract(res, 'PUT', api().questionTemplate);
      expect(res.body).toEqual({
        id: expect.any(String),
        type: 'detail',
        text: 'A better question?',
        options: ['first', 'second', 'third'],
        answerIdx: 2,
        evidence: [{ text: 'Seed sentence 0.', start: 0, end: 1 }],
      });
      expect(res.body.id).not.toBe(lib.q[0]);
      const rows = await prisma.quizQuestion.findMany({ where: { quizId: lib.quizId, position: 0 } });
      expect(rows.map((r) => [r.id, r.supersededAt !== null]).sort()).toEqual(
        [
          [lib.q[0], true],
          [res.body.id, false],
        ].sort(),
      );
      expect((await api().read(lib.videoId)).body.questions.map((x: { id: string }) => x.id)).toEqual([
        res.body.id,
        lib.q[1],
        lib.q[2],
      ]);
      const after = await http().get(`/api/quiz-tries/${before.tryId}`).set('Authorization', auth(learner.accessToken));
      expect(after.body).toEqual(before);

      const stale = await api().edit(lib.q[0]!, edit);
      expect([stale.status, stale.body.code]).toEqual([409, 'question_changed']);
      expectMatchesContract(stale, 'PUT', api().questionTemplate);
      const rows2 = await audit('quiz_question_edit');
      expect(rows2).toHaveLength(1);
      expect(rows2[0]).toMatchObject(actor());
      expect(rows2[0]!.detail).toEqual({
        videoId: lib.videoId,
        questionId: lib.q[0],
        newQuestionId: res.body.id,
        fields: ['text', 'options', 'answerIdx'],
      });
    });

    it.each([
      ['two options', { options: ['a', 'b'] }],
      ['options equal except for case and spaces', { options: ['Same', ' same ', 'c'] }],
      ['an option of spaces', { options: ['  ', 'b', 'c'] }],
      ['a text of control characters', { text: '\u0000 ' }],
      ['a text over 300 characters', { text: 'x'.repeat(301) }],
      ['answerIdx 3', { answerIdx: 3 }],
      ['an unknown field', { evidence: [] }],
    ])('edit: 422 for %s, nothing written', async (_name, change) => {
      const lib = await lesson();
      const res = await api().edit(lib.q[0]!, { ...edit, ...change });
      expect([res.status, res.body.code]).toEqual([422, 'validation_error']);
      expectMatchesContract(res, 'PUT', api().questionTemplate);
      expect(await prisma.quizQuestion.count()).toBe(3);
    });

    it('delete removes every version; a repeat or an older id answers 204 once audited', async () => {
      const lib = await lesson();
      const newId = (await api().edit(lib.q[1]!, edit)).body.id as string;
      const res = await api().remove(newId);
      expect(res.status).toBe(204);
      expectMatchesContract(res, 'DELETE', api().questionTemplate);
      expect((await api().remove(newId)).status).toBe(204);
      expect((await api().remove(lib.q[1]!)).status).toBe(204);
      const rows = await prisma.quizQuestion.findMany({ where: { quizId: lib.quizId, position: 1 } });
      expect(rows.every((r) => r.removedAt !== null)).toBe(true);
      expect((await api().read(lib.videoId)).body.questions).toHaveLength(2);
      expect((await api().edit(newId, edit)).body.code).toBe('question_changed');
      const events = await audit('quiz_question_remove');
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject(actor());
      expect(events[0]!.detail).toEqual({ videoId: lib.videoId, questionId: newId });
    });

    it('recreate: 202 with the job; an open job is returned again; no learner limit', async () => {
      const lib = await lesson();
      const res = await api().recreate(lib.videoId);
      expect(res.status).toBe(202);
      expectMatchesContract(res, 'POST', `${api().lessonTemplate}/recreate`);
      const [job] = await jobs(lib.videoId);
      expect(job).toMatchObject({ id: res.body.jobId, userId: await libraryAccountIdForTest(), status: 'queued' });
      expect(await state(lib.videoId)).toBe('ready');
      await prisma.job.update({ where: { id: job!.id }, data: { status: 'processing' } });
      expect((await api().recreate(lib.videoId)).body).toEqual({ jobId: job!.id });
      expect(await jobs(lib.videoId)).toHaveLength(1);

      await finishJobs();
      for (let i = 0; i < 3; i++) {
        expect((await api().recreate(lib.videoId)).status).toBe(202);
        await finishJobs();
      }
      expect((await prisma.video.findUniqueOrThrow({ where: { id: lib.videoId } })).quizRecreateCount).toBe(0);
      const events = await audit('quiz_recreate_request');
      expect(events).toHaveLength(4);
      expect(events[0]).toMatchObject(actor());
      expect(events[0]!.detail).toEqual({ videoId: lib.videoId, jobId: job!.id });

      await prisma.video.update({ where: { id: lib.videoId }, data: { quizState: 'unavailable' } });
      await api().recreate(lib.videoId);
      expect(await state(lib.videoId)).toBe('queued');
    });

    it("404 for a learner's own, removed, unfinished or unknown lesson and its questions", async () => {
      const learner = await reader('a@example.com');
      const own = await lesson(learner.userId, 'ownLesson01');
      const gone = await lesson(undefined, 'libGone0001');
      await prisma.video.update({ where: { id: gone.videoId }, data: { removedAt: new Date() } });
      for (const l of [own, gone]) {
        for (const res of [
          await api().read(l.videoId),
          await api().recreate(l.videoId),
          await api().edit(l.q[0]!, edit),
          await api().remove(l.q[0]!),
        ]) {
          expect([res.status, res.body.code]).toEqual([404, 'not_found']);
        }
      }
      const busy = await lesson(undefined, 'libBusy0001');
      await prisma.video.update({ where: { id: busy.videoId }, data: { status: 'processing' } });
      expect((await api().read(busy.videoId)).status).toBe(404);
      expect((await api().read('not-an-id')).status).toBe(404);
      expect((await api().edit(uuidv7(), edit)).status).toBe(404);
      expect((await api().remove('nope')).status).toBe(404);
      expect(await prisma.job.count()).toBe(0);
      expect(await prisma.quizQuestion.count({ where: { removedAt: { not: null } } })).toBe(0);
    });
  });

  it('refuses a learner without the role (403) and a learner token on the admin routes (401)', async () => {
    const lib = await lesson();
    const learner = await reader('a@example.com');
    const asLearner = (req: request.Test) => req.set('Authorization', auth(learner.accessToken)).set('Origin', TEST_ORIGIN);
    expect((await asLearner(http().get(`/api/moderation/lessons/${lib.videoId}/quiz`))).status).toBe(403);
    expect((await asLearner(http().delete(`/api/moderation/quiz-questions/${lib.q[0]}`))).status).toBe(403);
    expect((await asLearner(http().get(`/api/admin/library/${lib.videoId}/editor/quiz`))).status).toBe(401);
    expect((await asLearner(http().delete(`/api/admin/quiz-questions/${lib.q[0]}`))).status).toBe(401);
    expect((await http().post(`/api/videos/${lib.videoId}/quiz/recreate`)).status).toBe(401);
  });

  describe('learner recreate of an own lesson', () => {
    const recreate = (l: Actor, videoId: string) =>
      http().post(`/api/videos/${videoId}/quiz/recreate`).set('Authorization', auth(l.accessToken));
    const read = async (l: Actor, videoId: string) =>
      (await http().get(`/api/videos/${videoId}/quiz`).set('Authorization', auth(l.accessToken))).body;

    it('queues one job, counts the request and stops at the limit', async () => {
      const learner = await reader('a@example.com');
      const own = await lesson(learner.userId, 'ownLesson01');
      expect((await read(learner, own.videoId)).canRecreate).toBe(true);

      const res = await recreate(learner, own.videoId);
      expect(res.status).toBe(204);
      expectMatchesContract(res, 'POST', '/videos/{videoId}/quiz/recreate');
      expect(await jobs(own.videoId)).toMatchObject([{ userId: learner.userId, status: 'queued' }]);
      // the old quiz stays in use
      expect(await state(own.videoId)).toBe('ready');
      expect((await read(learner, own.videoId)).state).toBe('ready');
      const open = await recreate(learner, own.videoId);
      expect([open.status, open.body.code]).toEqual([409, 'quiz_job_open']);
      expectMatchesContract(open, 'POST', '/videos/{videoId}/quiz/recreate');

      await finishJobs();
      expect((await recreate(learner, own.videoId)).status).toBe(204);
      await finishJobs();
      const limit = await recreate(learner, own.videoId);
      expect([limit.status, limit.body.code]).toEqual([409, 'recreate_limit']);
      expect((await read(learner, own.videoId)).canRecreate).toBe(false);
      expect(await jobs(own.videoId)).toHaveLength(2);
      expect((await prisma.video.findUniqueOrThrow({ where: { id: own.videoId } })).quizRecreateCount).toBe(2);
      expect(await prisma.lessonQuotaUse.count()).toBe(0);
    });

    it('two presses at once make one job and count once', async () => {
      const learner = await reader('a@example.com');
      const own = await lesson(learner.userId, 'ownLesson01');
      const all = await Promise.all(Array.from({ length: 4 }, () => recreate(learner, own.videoId)));
      expect(all.map((r) => r.status).sort()).toEqual([204, 409, 409, 409]);
      expect(await jobs(own.videoId)).toHaveLength(1);
      expect((await prisma.video.findUniqueOrThrow({ where: { id: own.videoId } })).quizRecreateCount).toBe(1);
    });

    it('an unavailable quiz becomes queued; one still being prepared counts as an open job', async () => {
      const learner = await reader('a@example.com');
      const own = await lesson(learner.userId, 'ownLesson01', false);
      expect((await recreate(learner, own.videoId)).body.code).toBe('quiz_job_open');
      await prisma.video.update({ where: { id: own.videoId }, data: { quizState: 'unavailable' } });
      expect((await read(learner, own.videoId)).canRecreate).toBe(true);
      expect((await recreate(learner, own.videoId)).status).toBe(204);
      expect(await state(own.videoId)).toBe('queued');
    });

    it('refuses other lessons: library → 403 not_owner, unreadable → 404, not ready → 409', async () => {
      const learner = await reader('a@example.com');
      const lib = await lesson();
      const res = await recreate(learner, lib.videoId);
      expect([res.status, res.body.code]).toEqual([403, 'not_owner']);
      expectMatchesContract(res, 'POST', '/videos/{videoId}/quiz/recreate');
      expect((await read(learner, lib.videoId)).canRecreate).toBe(false);
      const own = await lesson(learner.userId, 'ownLesson01');
      expect((await recreate(await reader('b@example.com'), own.videoId)).status).toBe(404);
      await prisma.video.update({ where: { id: own.videoId }, data: { status: 'processing' } });
      expect((await recreate(learner, own.videoId)).body.code).toBe('video_not_ready');
      expect(await prisma.job.count()).toBe(0);
    });
  });
});

describe('learner recreate with QUIZ_ENABLED=false', () => {
  const prisma = testPrisma();
  let app: INestApplication;
  beforeAll(async () => {
    await truncateAll();
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
    await disconnectTestPrisma();
  });

  it('409 quiz_unavailable, nothing queued', async () => {
    const learner = await loginAs(app);
    const own = await seedFixtureLesson(prisma, learner.userId);
    await seedQuiz(own.videoId);
    const res = await request(app.getHttpServer())
      .post(`/api/videos/${own.videoId}/quiz/recreate`)
      .set('Authorization', auth(learner.accessToken));
    expect([res.status, res.body.code]).toEqual([409, 'quiz_unavailable']);
    expect(await prisma.job.count()).toBe(0);
  });
});
