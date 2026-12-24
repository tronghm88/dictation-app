import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { seedFixtureLesson } from '../../prisma/seed-fixture-lesson';
import { storeQuiz } from '../../src/quiz/quiz-store';
import { expectMatchesContract } from '../contract/openapi-validator';
import { auth, moderator } from './editor-fixture';
import { quizResult, seedQuiz } from './quiz-fixture';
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
 * Spec 007 T066 (US5): learners report quiz questions of library lessons; moderators and the admin
 * accept or dismiss them (contracts/staff-api.md). No staff answer carries a learner's answers or
 * scores (FR-043). The seeded quiz has four questions; question `i` has the correct option `i % 3`.
 */
describe('quiz question reports (spec 007 US5, api)', () => {
  let app: INestApplication;
  let appOff: INestApplication;
  let cookie: string;
  const prisma = testPrisma();
  const http = () => request(app.getHttpServer());
  const ENV = { QUIZ_ENABLED: 'true', LIBRARY_ENABLED: 'true' };

  beforeAll(async () => {
    appOff = await createTestApp({ QUIZ_ENABLED: 'true', LIBRARY_ENABLED: 'false' });
    app = await createTestApp(ENV);
  });
  afterAll(async () => {
    await app.close();
    await appOff.close();
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    await truncateAll();
    await createAdmin();
    cookie = await adminLogin(app);
  });

  type Learner = { userId: string; accessToken: string };

  async function lesson(ownerId?: string, youtubeId = 'libLesson01') {
    const libraryId = await libraryAccountIdForTest();
    const seeded = await seedFixtureLesson(prisma, ownerId ?? libraryId, youtubeId);
    if (!ownerId) await prisma.video.update({ where: { id: seeded.videoId }, data: { origin: 'admin_link' } });
    const quizId = await seedQuiz(seeded.videoId);
    await prisma.quizQuestion.create({
      data: {
        id: uuidv7(),
        quizId,
        position: 3,
        type: 'inference',
        text: 'Seed 3?',
        options: ['one', 'two', 'three'],
        answerIdx: 0,
        evidence: [{ text: 'Seed sentence 3.', start: 3, end: 4 }],
      },
    });
    const rows = await prisma.quizQuestion.findMany({ where: { quizId }, orderBy: { position: 'asc' } });
    return { ...seeded, quizId, q: rows.map((r) => r.id) };
  }

  async function reader(email: string, displayName: string | null = null): Promise<Learner> {
    const me = await loginAs(app, email);
    await prisma.user.update({ where: { id: me.userId }, data: { libraryAccess: true, displayName } });
    return me;
  }

  /** One submitted try through the api, all answers right. */
  async function doQuiz(l: Learner, lessonData: { videoId: string; q: string[] }): Promise<string> {
    const call = (path: string) => http().post(`/api${path}`).set('Authorization', auth(l.accessToken));
    const tryId = (await call(`/videos/${lessonData.videoId}/quiz/tries`)).body.id as string;
    await call(`/quiz-tries/${tryId}/listens`);
    const answers = Object.fromEntries(lessonData.q.map((id, i) => [id, i % 3]));
    await http()
      .patch(`/api/quiz-tries/${tryId}`)
      .set('Authorization', auth(l.accessToken))
      .send({ answers, listenEnded: true });
    expect((await call(`/quiz-tries/${tryId}/submit`).send({ confirmBlank: true })).status).toBe(200);
    return tryId;
  }

  const report = (l: Learner, questionId: string, body: object = { reason: 'unclear' }) =>
    http().post(`/api/quiz-questions/${questionId}/report`).set('Authorization', auth(l.accessToken)).send(body);
  const result = (l: Learner, tryId: string) =>
    http().get(`/api/quiz-tries/${tryId}`).set('Authorization', auth(l.accessToken));
  const list = (token: string, query: Record<string, string | number> = {}) =>
    http().get('/api/moderation/quiz-reports').query(query).set('Authorization', auth(token));
  const adminList = (query: Record<string, string | number> = {}) =>
    http().get('/api/admin/quiz-reports').query(query).set('Cookie', cookie);
  const setStatus = (token: string, id: string, status: string) =>
    http().put(`/api/moderation/quiz-reports/${id}/status`).set('Authorization', auth(token)).send({ status });
  const adminSetStatus = (id: string, status: string) =>
    http().put(`/api/admin/quiz-reports/${id}/status`).set('Origin', TEST_ORIGIN).set('Cookie', cookie).send({ status });
  const reportOf = async (userId: string, questionId: string) =>
    prisma.quizQuestionReport.findFirstOrThrow({ where: { userId, questionId } });

  /** Two learners who reported: A questions 0 and 1, B question 0. */
  async function reported() {
    const lib = await lesson();
    const a = await reader('anna@example.com', 'Anna');
    const b = await reader('bob@example.com');
    const tryA = await doQuiz(a, lib);
    const tryB = await doQuiz(b, lib);
    expect((await report(a, lib.q[1]!, { reason: 'other', note: '  second  ' })).status).toBe(204);
    expect((await report(a, lib.q[0]!, { reason: 'wrong_answer', note: 'first' })).status).toBe(204);
    expect((await report(b, lib.q[0]!, { reason: 'not_in_audio' })).status).toBe(204);
    const mod = await moderator(app, prisma);
    return { lib, a, b, tryA, tryB, mod };
  }

  describe('reporting', () => {
    it('needs a submitted try with the question; a repeat changes nothing', async () => {
      const lib = await lesson();
      const a = await reader('a@example.com');
      expect((await report(a, lib.q[0]!)).status).toBe(404);
      await http().post(`/api/videos/${lib.videoId}/quiz/tries`).set('Authorization', auth(a.accessToken));
      expect((await report(a, lib.q[0]!)).status).toBe(404);
      await prisma.quizTry.deleteMany();

      const tryId = await doQuiz(a, lib);
      const before = (await result(a, tryId)).body.questions;
      expect(before.map((q: { reportable: boolean; reported: boolean }) => [q.reportable, q.reported])).toEqual(
        Array(4).fill([true, false]),
      );
      const res = await report(a, lib.q[0]!, { reason: 'wrong_answer', note: ' a note ' });
      expect(res.status).toBe(204);
      expectMatchesContract(res, 'POST', '/quiz-questions/{questionId}/report');
      expect((await report(a, lib.q[0]!, { reason: 'other', note: 'again' })).status).toBe(204);
      const rows = await prisma.quizQuestionReport.findMany();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        userId: a.userId,
        videoId: lib.videoId,
        questionId: lib.q[0],
        reason: 'wrong_answer',
        note: 'a note',
        status: 'open',
      });
      const after = (await result(a, tryId)).body.questions;
      expect(after.map((q: { reported: boolean }) => q.reported)).toEqual([true, false, false, false]);
      // no score changes yet
      expect((await result(a, tryId)).body).toMatchObject({ finalScore: 100, total: 4 });
    });

    it('refuses a bad body, an unknown question and a learner who may not read the lesson', async () => {
      const lib = await lesson();
      const a = await reader('a@example.com');
      await doQuiz(a, lib);
      for (const body of [{}, { reason: 'bad' }, { reason: 'other', note: 'x'.repeat(501) }, { reason: 'other', extra: 1 }]) {
        const res = await report(a, lib.q[0]!, body);
        expect(res.status).toBe(400);
        expectMatchesContract(res, 'POST', '/quiz-questions/{questionId}/report');
      }
      expect((await report(a, uuidv7())).status).toBe(404);
      expect((await report(a, 'not-an-id')).status).toBe(404);
      await prisma.user.update({ where: { id: a.userId }, data: { libraryAccess: false } });
      expect((await report(a, lib.q[0]!)).status).toBe(404);
      expect(await prisma.quizQuestionReport.count()).toBe(0);
    });

    it('is for library lessons only, and not for a removed question', async () => {
      const a = await reader('a@example.com');
      const own = await lesson(a.userId, 'ownLesson01');
      const tryId = await doQuiz(a, own);
      const res = await report(a, own.q[0]!);
      expect([res.status, res.body.code]).toEqual([409, 'not_reportable']);
      expectMatchesContract(res, 'POST', '/quiz-questions/{questionId}/report');
      expect((await result(a, tryId)).body.questions[0].reportable).toBe(false);

      const lib = await lesson();
      const libTry = await doQuiz(a, lib);
      await prisma.quizQuestion.update({ where: { id: lib.q[0]! }, data: { removedAt: new Date() } });
      expect((await report(a, lib.q[0]!)).body.code).toBe('not_reportable');
      expect((await result(a, libTry)).body.questions[0]).toMatchObject({ removed: true, reportable: false });
      expect(await prisma.quizQuestionReport.count()).toBe(0);
    });
  });

  describe('staff list', () => {
    it('groups by question, newest first, with no email or id for moderators and no answers or scores', async () => {
      const { lib, mod } = await reported();
      const res = await list(mod.accessToken);
      expect(res.status).toBe(200);
      expectMatchesContract(res, 'GET', '/moderation/quiz-reports');
      expect(res.body).toMatchObject({ page: 1, total: 2 });
      expect(res.body.items[0]).toEqual({
        questionId: lib.q[0],
        videoId: lib.videoId,
        videoTitle: expect.any(String),
        text: 'Seed 0?',
        options: ['one', 'two', 'three'],
        answerIdx: 0,
        evidence: [{ text: 'Seed sentence 0.', start: 0, end: 1 }],
        count: 2,
        latestAt: expect.any(String),
        changed: false,
        reports: [
          expect.objectContaining({ reason: 'not_in_audio', note: null, status: 'open', reporterLabel: 'b***@example.com' }),
          expect.objectContaining({ reason: 'wrong_answer', note: 'first', reporterLabel: 'Anna' }),
        ],
      });
      expect(res.body.items[1]).toMatchObject({ questionId: lib.q[1], count: 1, reports: [{ note: 'second' }] });
      expect(res.text).not.toMatch(/anna@|bob@|userId|reporterEmail|Answers|[sS]core|listens/);

      const admin = await adminList();
      expectMatchesContract(admin, 'GET', '/admin/quiz-reports');
      expect(admin.body.items[1].reports[0]).toMatchObject({ reporterName: 'Anna', reporterEmail: 'anna@example.com' });
      expect(admin.text).not.toMatch(/Answers|[sS]core|listens/);
    });

    it('filters by status and lesson, and pages by group', async () => {
      const { lib, mod, a } = await reported();
      const other = await lesson(undefined, 'libLesson02');
      await doQuiz(a, other);
      await report(a, other.q[0]!);
      expect((await list(mod.accessToken)).body.total).toBe(3);
      expect((await list(mod.accessToken, { videoId: lib.videoId })).body.total).toBe(2);
      expect((await list(mod.accessToken, { status: 'dismissed' })).body).toEqual({ items: [], page: 1, total: 0 });
      expect((await list(mod.accessToken, { page: 2 })).body).toEqual({ items: [], page: 2, total: 3 });
      expect((await list(mod.accessToken, { status: 'resolved' })).status).toBe(400);
      expect((await adminList({ page: 0 })).status).toBe(400);
    });

    it('marks a group as changed after an edit, a removal or a new quiz', async () => {
      const { lib, mod } = await reported();
      const changed = async () =>
        Object.fromEntries(
          ((await list(mod.accessToken)).body.items as Array<{ questionId: string; changed: boolean }>).map((g) => [
            g.questionId,
            g.changed,
          ]),
        );
      expect(await changed()).toEqual({ [lib.q[0]!]: false, [lib.q[1]!]: false });
      const edited = await http()
        .put(`/api/moderation/quiz-questions/${lib.q[0]}`)
        .set('Authorization', auth(mod.accessToken))
        .send({ text: 'Fixed?', options: ['one', 'two', 'three'], answerIdx: 1 });
      expect(edited.status).toBe(200);
      expect(await changed()).toEqual({ [lib.q[0]!]: true, [lib.q[1]!]: false });
      // the group shows the question as the reporters saw it
      expect((await list(mod.accessToken)).body.items[0]).toMatchObject({ text: 'Seed 0?', answerIdx: 0 });

      const libraryId = await libraryAccountIdForTest();
      await prisma.$transaction((tx) =>
        storeQuiz(tx, libraryId, lib.videoId, quizResult(), { minQuestions: 3, maxQuestions: 10 }),
      );
      expect(await changed()).toEqual({ [lib.q[0]!]: true, [lib.q[1]!]: true });
    });

    it('drops the reports of a lesson that went back to its learner', async () => {
      const { lib, mod, a } = await reported();
      const id = (await reportOf(a.userId, lib.q[0]!)).id;
      await prisma.video.update({ where: { id: lib.videoId }, data: { userId: a.userId, origin: 'learner' } });
      expect((await list(mod.accessToken)).body.total).toBe(0);
      expect((await adminList()).body.total).toBe(0);
      expect((await setStatus(mod.accessToken, id, 'accepted')).status).toBe(404);
      expect(await prisma.quizQuestion.count({ where: { removedAt: { not: null } } })).toBe(0);
    });
  });

  describe('accept, dismiss, reopen', () => {
    it('accept removes the question for everyone, closes its other open reports and is final', async () => {
      const { lib, mod, a, b, tryA, tryB } = await reported();
      // a corrected version of the reported question goes with it
      const edited = await http()
        .put(`/api/moderation/quiz-questions/${lib.q[0]}`)
        .set('Authorization', auth(mod.accessToken))
        .send({ text: 'Fixed?', options: ['one', 'two', 'three'], answerIdx: 1 });
      const mine = await reportOf(a.userId, lib.q[0]!);
      const res = await setStatus(mod.accessToken, mine.id, 'accepted');
      expect(res.status).toBe(200);
      expectMatchesContract(res, 'PUT', '/moderation/quiz-reports/{reportId}/status');
      expect(res.body).toMatchObject({ id: mine.id, status: 'accepted', reporterLabel: 'Anna' });

      const versions = await prisma.quizQuestion.findMany({ where: { quizId: lib.quizId, position: 0 } });
      expect(versions.map((v) => [v.id, v.removedAt !== null]).sort()).toEqual(
        [
          [lib.q[0], true],
          [edited.body.id, true],
        ].sort(),
      );
      expect((await reportOf(b.userId, lib.q[0]!)).status).toBe('accepted');
      expect((await reportOf(a.userId, lib.q[1]!)).status).toBe('open');
      expect((await reportOf(a.userId, lib.q[0]!)).statusChangedByUserId).toBe(mod.userId);

      // past scores are computed without it; nothing stored changed
      for (const [who, tryId] of [[a, tryA], [b, tryB]] as const) {
        const body = (await result(who, tryId)).body;
        expect(body).toMatchObject({ finalScore: 100, firstScore: 100, total: 3 });
        expect(body.questions[0]).toMatchObject({ removed: true, finalAnswer: 0 });
      }
      const next = await reader('next@example.com');
      const read = await http().get(`/api/videos/${lib.videoId}/quiz`).set('Authorization', auth(next.accessToken));
      expect(read.body.questions.map((q: { id: string }) => q.id)).toEqual(lib.q.slice(1));

      for (const status of ['open', 'dismissed', 'accepted']) {
        const again = await setStatus(mod.accessToken, mine.id, status);
        expect([again.status, again.body.code]).toEqual([409, 'report_final']);
        expectMatchesContract(again, 'PUT', '/moderation/quiz-reports/{reportId}/status');
      }
      const audit = await prisma.auditEvent.findMany({ where: { kind: 'quiz_report_status_set' } });
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({ actorUserId: mod.userId, adminId: null });
      expect(audit[0]!.detail).toMatchObject({ reportId: mine.id, videoId: lib.videoId, from: 'open', to: 'accepted' });
      expect(JSON.stringify(audit[0]!.detail)).not.toMatch(/Seed|Fixed|first/);
    });

    it('dismiss and reopen change nothing else; the admin can do the same', async () => {
      const { lib, mod, a, b, tryA } = await reported();
      const mine = await reportOf(a.userId, lib.q[0]!);
      expect((await setStatus(mod.accessToken, mine.id, 'dismissed')).body.status).toBe('dismissed');
      expect((await reportOf(b.userId, lib.q[0]!)).status).toBe('open');
      expect((await result(a, tryA)).body).toMatchObject({ total: 4, finalScore: 100 });
      const dismissed = await list(mod.accessToken, { status: 'dismissed' });
      expect(dismissed.body.items).toMatchObject([{ questionId: lib.q[0], count: 1 }]);

      const reopened = await adminSetStatus(mine.id, 'open');
      expect(reopened.status).toBe(200);
      expectMatchesContract(reopened, 'PUT', '/admin/quiz-reports/{reportId}/status');
      expect(reopened.body).toMatchObject({ status: 'open', reporterEmail: 'anna@example.com' });
      expect(await reportOf(a.userId, lib.q[0]!)).toMatchObject({ statusChangedByUserId: null, status: 'open' });
      expect(await prisma.quizQuestion.count({ where: { removedAt: { not: null } } })).toBe(0);
      expect(await prisma.auditEvent.count({ where: { kind: 'quiz_report_status_set' } })).toBe(2);

      // accepting one leaves a dismissed report of the same question dismissed
      await setStatus(mod.accessToken, mine.id, 'dismissed');
      await adminSetStatus((await reportOf(b.userId, lib.q[0]!)).id, 'accepted');
      expect((await reportOf(a.userId, lib.q[0]!)).status).toBe('dismissed');
    });

    it('422 for a bad body, 404 for an unknown report', async () => {
      const { mod, a, lib } = await reported();
      const id = (await reportOf(a.userId, lib.q[0]!)).id;
      expect((await setStatus(mod.accessToken, id, 'resolved')).status).toBe(422);
      expect((await setStatus(mod.accessToken, uuidv7(), 'open')).status).toBe(404);
      expect((await setStatus(mod.accessToken, 'nope', 'open')).status).toBe(404);
    });
  });

  describe('counts and access', () => {
    it('both report counts and the list badge include open quiz reports', async () => {
      const { lib, mod, a } = await reported();
      await http()
        .post(`/api/segments/${lib.segmentIds[0]}/report`)
        .set('Authorization', auth(a.accessToken))
        .send({ kind: 'wrong_answer' });
      const counts = async () => {
        const moderatorCount = await http().get('/api/moderation/reports/count').set('Authorization', auth(mod.accessToken));
        expectMatchesContract(moderatorCount, 'GET', '/moderation/reports/count');
        const adminCount = await http().get('/api/admin/reports/count').set('Cookie', cookie);
        expect(adminCount.body).toEqual(moderatorCount.body);
        return moderatorCount.body;
      };
      expect(await counts()).toEqual({ open: 4, byVideo: { [lib.videoId]: 4 } });
      const videos = await http().get('/api/videos').set('Authorization', auth(mod.accessToken));
      expect(videos.body.find((v: { id: string }) => v.id === lib.videoId).openReports).toBe(4);

      await setStatus(mod.accessToken, (await reportOf(a.userId, lib.q[0]!)).id, 'accepted');
      expect(await counts()).toEqual({ open: 2, byVideo: { [lib.videoId]: 2 } });
    });

    it('refuses learners, and moderators while the library is off; the admin still works', async () => {
      const { mod, a, lib } = await reported();
      const id = (await reportOf(a.userId, lib.q[0]!)).id;
      expect((await list(a.accessToken)).status).toBe(403);
      expect((await setStatus(a.accessToken, id, 'accepted')).status).toBe(403);
      expect((await http().get('/api/moderation/quiz-reports')).status).toBe(401);
      expect((await http().get('/api/admin/quiz-reports').set('Authorization', auth(mod.accessToken))).status).toBe(401);
      const off = request(appOff.getHttpServer());
      expect((await off.get('/api/moderation/quiz-reports').set('Authorization', auth(mod.accessToken))).status).toBe(404);
      expect((await off.get('/api/admin/quiz-reports').set('Cookie', cookie)).body.total).toBe(2);
      expect((await reportOf(a.userId, lib.q[0]!)).status).toBe('open');
    });
  });
});
