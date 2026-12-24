import { createHash, randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import ingestSchemaJson from '@dictation/contracts/schemas/ingest.schema.json';
import Ajv2020 from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { FIXTURE_SEGMENTS, seedFixtureLesson } from '../../prisma/seed-fixture-lesson';
import { QuizSweeper } from '../../src/quiz/quiz-sweeper';
import { FakeAudioStore } from './fake-audio-store';
import { quizQuestion, quizResult, seedQuiz, seedTry } from './quiz-fixture';
import { sampleResult } from './sample-result';
import {
  createDeviceToken,
  createTestApp,
  createUser,
  disconnectTestPrisma,
  libraryAccountIdForTest,
  loginAs,
  testPrisma,
  truncateAll,
} from './setup';

/**
 * Spec 007 T014 (US2): the worker sends quizzes with a prepared lesson or for a `create_quiz`
 * job; the api checks them and copies the evidence from its own sentences.
 */
const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
const schemaOf = (name: string) => ajv.compile({ $defs: ingestSchemaJson.$defs, $ref: `#/$defs/${name}` });

const SETTINGS = {
  enabled: true,
  minQuestions: 3,
  maxQuestions: 10,
  minDurationS: 45,
  countByDuration: [
    { underS: 180, count: 4 },
    { underS: 420, count: 6 },
    { underS: 900, count: 8 },
    { underS: null, count: 10 },
  ],
  levelDelta: { A1: -1, A2: -1, B1: 0, B2: 0, C1: 1, C2: 1 },
  maxWords: 6000,
  guessRuns: 2,
};

const YOUTUBE_ID = 'dQw4w9WgXcQ';

describe('quiz creation (spec 007 US2, api)', () => {
  const store = new FakeAudioStore();
  let app: INestApplication;
  const prisma = testPrisma();
  const http = () => request(app.getHttpServer());

  const ingest = (token: string, path: string, body?: unknown) =>
    http()
      .post(`/api/ingest${path}`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Ingest-Contract', '1')
      .send(body as object);
  const next = (token: string, types = ['transcribe', 'transcribe_audio', 'create_quiz']) =>
    ingest(token, '/jobs/next', { types });
  const result = (token: string, jobId: string, body: unknown) => ingest(token, `/jobs/${jobId}/result`, body);
  const fail = (token: string, jobId: string, retryable = true) =>
    ingest(token, `/jobs/${jobId}/fail`, { error: 'model failed', retryable });

  const video = (id: string) => prisma.video.findUniqueOrThrow({ where: { id } });
  const job = (id: string) => prisma.job.findUniqueOrThrow({ where: { id } });
  const quizzes = (videoId: string) =>
    prisma.quiz.findMany({
      where: { videoId },
      orderBy: { createdAt: 'asc' },
      include: { questions: { orderBy: { position: 'asc' } } },
    });
  const claimedToday = async () => (await prisma.workerDayCount.findMany()).reduce((n, r) => n + r.claimed, 0);

  async function libraryDevice() {
    const owner = await createUser(`operator${uuidv7()}@example.com`);
    const d = await createDeviceToken(owner.id);
    await prisma.device.update({ where: { id: d.deviceId }, data: { servesLibrary: true } });
    return d;
  }

  /** A learner adds a YouTube video and the worker claims its transcribe job. */
  async function transcribeJob() {
    const learner = await loginAs(app);
    const device = await createDeviceToken(learner.userId);
    const add = await http()
      .post('/api/videos')
      .set('Authorization', `Bearer ${learner.accessToken}`)
      .send({ url: `https://youtu.be/${YOUTUBE_ID}` });
    expect(add.status).toBe(201);
    const claim = await next(device.token);
    expect(claim.status).toBe(200);
    return { learner, device, videoId: add.body.id as string, jobId: claim.body.jobId as string, claim: claim.body };
  }

  /** A learner's ready lesson, its device and the job the sweeper queued for it. */
  async function readyLesson(data: Record<string, unknown> = {}) {
    const learner = await loginAs(app);
    const device = await createDeviceToken(learner.userId);
    const lesson = await seedFixtureLesson(prisma, learner.userId);
    await prisma.video.update({ where: { id: lesson.videoId }, data });
    expect(await app.get(QuizSweeper).sweep()).toBe(1);
    const row = await prisma.job.findFirstOrThrow({ where: { refId: lesson.videoId, type: 'create_quiz' } });
    return { learner, device, videoId: lesson.videoId, segmentIds: lesson.segmentIds, jobId: row.id };
  }

  async function claimedQuizJob(data: Record<string, unknown> = {}) {
    const lesson = await readyLesson(data);
    const claim = await next(lesson.device.token, ['create_quiz']);
    expect(claim.status).toBe(200);
    expect(claim.body.jobId).toBe(lesson.jobId);
    return { ...lesson, claim: claim.body };
  }

  describe('with QUIZ_ENABLED=true', () => {
    beforeAll(async () => {
      app = await createTestApp(
        { QUIZ_ENABLED: 'true', LIBRARY_ENABLED: 'true', LESSON_DAILY_QUOTA_DEFAULT: '10' },
        { audioStore: store },
      );
    });
    afterAll(async () => {
      await app.close();
    });
    beforeEach(async () => {
      await truncateAll();
      store.reset();
    });

    describe('quiz made during preparation', () => {
      it('transcribe payload carries the quiz settings of the configuration', async () => {
        const { claim } = await transcribeJob();
        expect(claim.payload.quiz).toEqual(SETTINGS);
        expect(schemaOf('TranscribePayload')(claim.payload)).toBe(true);
      });

      it('stores the quiz with evidence copied from its own sentences, ordered by time', async () => {
        const { device, videoId, jobId } = await transcribeJob();
        const res = await result(device.token, jobId, sampleResult({ quiz: quizResult([[1], [0], [1, 0]]) }));
        expect(res.status).toBe(204);

        expect(await video(videoId)).toMatchObject({ status: 'ready', quizState: 'ready' });
        const [quiz, ...rest] = await quizzes(videoId);
        expect(rest).toEqual([]);
        expect(quiz).toMatchObject({
          level: 'B1',
          promptVersion: 'quiz-v1',
          model: 'test-model',
          timelineVersion: 0,
          retiredAt: null,
        });
        const first = { text: 'Hello world', start: 0, end: 0.9 };
        const second = { text: 'Good morning', start: 1.2, end: 2 };
        expect(quiz!.questions.map((q) => [q.position, q.text, q.evidence])).toEqual([
          [0, 'Sample question 1?', [first]],
          [1, 'Sample question 2?', [first, second]],
          [2, 'Sample question 0?', [second]],
        ]);
        expect(quiz!.questions[0]).toMatchObject({ type: 'detail', options: ['Red', 'Green', 'Blue'], answerIdx: 0 });
      });

      it('a repeated result is a no-op', async () => {
        const { device, videoId, jobId } = await transcribeJob();
        const body = sampleResult({ quiz: quizResult() });
        expect((await result(device.token, jobId, body)).status).toBe(204);
        expect((await result(device.token, jobId, body)).status).toBe(204);
        expect(await quizzes(videoId)).toHaveLength(1);
      });

      it('drops only the bad question and keeps the rest', async () => {
        const { device, videoId, jobId } = await transcribeJob();
        const quiz = quizResult();
        quiz.questions.push(quizQuestion({ text: 'No such sentence?', evidence: [9] }));
        quiz.questions.push(quizQuestion({ text: 'Two options?', options: ['a', 'b'] }));
        expect((await result(device.token, jobId, sampleResult({ quiz }))).status).toBe(204);
        expect((await quizzes(videoId))[0]!.questions).toHaveLength(3);
      });

      it.each([
        ['text instead of a quiz', 'nonsense', null],
        ['an unknown level', quizResult(undefined, { level: 'D1' }), null],
        ['an unknown field', quizResult(undefined, { extra: true }), null],
        ['too few good questions', quizResult([[0], [1], [9]]), 'unavailable'],
        ['no question', quizResult([]), 'unavailable'],
      ])('never rejects the lesson: %s', async (_name, quiz, state) => {
        const { device, videoId, jobId } = await transcribeJob();
        expect((await result(device.token, jobId, sampleResult({ quiz }))).status).toBe(204);
        expect(await video(videoId)).toMatchObject({ status: 'ready', quizState: state });
        expect(await prisma.segment.count({ where: { videoId } })).toBe(2);
        expect(await prisma.quiz.count()).toBe(0);
        expect((await job(jobId)).status).toBe('done');
      });

      it('ignores the quiz when the sentences of an edited lesson are kept (its numbers point elsewhere)', async () => {
        const learner = await loginAs(app);
        const device = await createDeviceToken(learner.userId);
        const lesson = await seedFixtureLesson(prisma, learner.userId);
        await prisma.video.update({ where: { id: lesson.videoId }, data: { timelineVersion: 1, status: 'queued' } });
        await prisma.job.create({ data: { id: uuidv7(), userId: learner.userId, type: 'transcribe', refId: lesson.videoId } });
        const claim = await next(device.token);
        expect((await result(device.token, claim.body.jobId, sampleResult({ quiz: quizResult() }))).status).toBe(204);
        expect(await video(lesson.videoId)).toMatchObject({ status: 'ready', quizState: null });
        expect(await prisma.quiz.count()).toBe(0);
      });

      it('transcribe_audio: settings in the payload, quiz stored with the result', async () => {
        const learner = await loginAs(app);
        const device = await createDeviceToken(learner.userId);
        const file = Buffer.concat([Buffer.from('ID3\u0004\u0000\u0000\u0000\u0000\u0000\u0000', 'latin1'), randomBytes(2048)]);
        const upload = await http()
          .post('/api/videos/audio')
          .set('Authorization', `Bearer ${learner.accessToken}`)
          .attach('file', file, { filename: 'Sample.mp3', contentType: 'audio/mpeg' });
        expect(upload.status).toBe(201);
        const claim = await next(device.token);
        expect(claim.body.type).toBe('transcribe_audio');
        expect(claim.body.payload.quiz).toEqual(SETTINGS);
        expect(claim.body.payload.sha256).toBe(createHash('sha256').update(file).digest('hex'));
        const url = await ingest(device.token, `/jobs/${claim.body.jobId}/audio-upload-url`);
        store.put(url.body.key as string, 1000, 'audio/mp4');
        const res = await result(
          device.token,
          claim.body.jobId,
          sampleResult({ title: null, audioKey: url.body.key, quiz: quizResult() }),
        );
        expect(res.status).toBe(204);
        expect(await video(upload.body.id)).toMatchObject({ status: 'ready', quizState: 'ready' });
        expect(await prisma.quiz.count({ where: { videoId: upload.body.id } })).toBe(1);
      });

      it('folder import: lookup sends the settings, result.quiz is stored, an invalid one is dropped', async () => {
        const d = await libraryDevice();
        const audio = (method: 'post' | 'put', path: string, body: object) =>
          http()
            [method](`/api/ingest/audio-lessons${path}`)
            .set('Authorization', `Bearer ${d.token}`)
            .set('X-Ingest-Contract', '1')
            .send(body);
        const lookup = await audio('post', '/lookup', { sha256: ['a'.repeat(64)] });
        expect(lookup.body.quiz).toEqual(SETTINGS);
        expect(schemaOf('AudioLookupResponse')(lookup.body)).toBe(true);

        const put = async (sha: string, quiz: unknown) => {
          const url = await audio('post', '/upload-url', { sha256: sha, sizeBytes: 1000, contentType: 'audio/mp4' });
          store.put(url.body.key as string, 1000);
          return audio('put', `/${sha}`, {
            title: 'Sample episode',
            sourceName: 'sample.mp3',
            audioKey: url.body.key,
            result: sampleResult({ title: null, quiz }),
          });
        };
        const good = await put('a'.repeat(64), quizResult());
        expect(good.status).toBe(201);
        const bad = await put('b'.repeat(64), { level: 'B1' });
        expect(bad.status).toBe(201);
        expect((await video(good.body.videoId)).quizState).toBe('ready');
        expect((await video(bad.body.videoId)).quizState).toBeNull();
        expect((await quizzes(good.body.videoId))[0]!.questions).toHaveLength(3);
        expect(await prisma.quiz.count()).toBe(1);
      });
    });

    describe('create_quiz jobs', () => {
      it('claim: active sentences with corrected text, the level, the settings; no account data; one cap use, no quota', async () => {
        const learner = await loginAs(app);
        const device = await createDeviceToken(learner.userId);
        const lesson = await seedFixtureLesson(prisma, learner.userId);
        const estimate = { level: 'B2', confidence: 'low', reasons: ['x'], hardWords: [] };
        await prisma.video.update({ where: { id: lesson.videoId }, data: { levelEstimate: estimate, durationS: 61.5 } });
        await prisma.segment.update({ where: { id: lesson.segmentIds[0]! }, data: { editedText: 'A corrected sentence.' } });
        await prisma.segment.update({ where: { id: lesson.segmentIds[1]! }, data: { retiredAt: new Date() } });
        await app.get(QuizSweeper).sweep();

        const res = await next(device.token, ['create_quiz']);
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ type: 'create_quiz', attempt: 1 });
        expect(schemaOf('JobEnvelope')(res.body)).toBe(true);
        expect(schemaOf('CreateQuizPayload')(res.body.payload)).toBe(true);
        const active = FIXTURE_SEGMENTS.filter((s) => s.idx !== 1);
        expect(res.body.payload).toEqual({
          level: 'B2',
          durationS: 61.5,
          sentences: active.map((s) => ({
            idx: s.idx,
            start: s.start,
            end: s.end,
            text: s.idx === 0 ? 'A corrected sentence.' : s.text,
          })),
          quiz: SETTINGS,
        });
        expect(JSON.stringify(res.body)).not.toMatch(/email|userId|owner@example.com/i);
        expect(await claimedToday()).toBe(1);
        expect(await prisma.lessonQuotaUse.count()).toBe(0);
        expect((await video(lesson.videoId)).status).toBe('ready');
      });

      it('claim: the confirmed level of a library lesson wins; a lesson without any level sends null', async () => {
        const libraryId = await libraryAccountIdForTest();
        const lib = await seedFixtureLesson(prisma, libraryId);
        const estimate = { level: 'B2', confidence: 'low', reasons: ['x'], hardWords: [] };
        await prisma.video.update({
          where: { id: lib.videoId },
          data: { origin: 'admin_link', cefrLevel: 'A2', levelEstimate: estimate },
        });
        const d = await libraryDevice();
        await app.get(QuizSweeper).sweep();
        expect((await next(d.token, ['create_quiz'])).body.payload.level).toBe('A2');

        const { claim } = await claimedQuizJob();
        expect(claim.payload.level).toBeNull();
      });

      it('the worker may report writing_quiz; the result stores the quiz; a repeat is a no-op', async () => {
        const { device, videoId, jobId } = await claimedQuizJob();
        expect((await ingest(device.token, `/jobs/${jobId}/stage`, { stage: 'writing_quiz' })).status).toBe(204);
        const body = { quiz: quizResult([[2], [3], [4]]) };
        expect((await result(device.token, jobId, body)).status).toBe(204);
        expect((await result(device.token, jobId, body)).status).toBe(204);
        expect((await job(jobId)).status).toBe('done');
        expect(await video(videoId)).toMatchObject({ status: 'ready', quizState: 'ready' });
        const stored = await quizzes(videoId);
        expect(stored).toHaveLength(1);
        expect(stored[0]!.questions[0]!.evidence).toEqual([
          { text: FIXTURE_SEGMENTS[2]!.text, start: FIXTURE_SEGMENTS[2]!.start, end: FIXTURE_SEGMENTS[2]!.end },
        ]);
      });

      it('a new quiz retires the old one; tries stay (an open one then answers quiz_changed)', async () => {
        const { learner, device, videoId, jobId } = await claimedQuizJob();
        const oldId = await seedQuiz(videoId);
        const submitted = await seedTry(learner.userId, videoId, oldId, 1, true);
        const open = await seedTry(learner.userId, videoId, oldId, 2, false);
        expect((await result(device.token, jobId, { quiz: quizResult() })).status).toBe(204);
        const [old, fresh] = await quizzes(videoId);
        expect(old!.id).toBe(oldId);
        expect(old!.retiredAt).not.toBeNull();
        expect(fresh!.retiredAt).toBeNull();
        const kept = await prisma.quizTry.findMany({ orderBy: { number: 'asc' } });
        expect(kept.map((t) => t.id)).toEqual([submitted.id, open.id]);
      });

      it('too few questions → unavailable; with an older quiz the lesson stays ready and nothing is retired', async () => {
        const first = await claimedQuizJob();
        expect((await result(first.device.token, first.jobId, { quiz: quizResult([[0], [1]]) })).status).toBe(204);
        expect((await video(first.videoId)).quizState).toBe('unavailable');
        expect((await job(first.jobId)).status).toBe('done');

        await prisma.video.update({ where: { id: first.videoId }, data: { quizState: null } });
        await app.get(QuizSweeper).sweep();
        const second = (await next(first.device.token, ['create_quiz'])).body.jobId as string;
        const oldId = await seedQuiz(first.videoId);
        await seedTry(first.learner.userId, first.videoId, oldId, 1, false);
        expect((await result(first.device.token, second, { quiz: quizResult([]) })).status).toBe(204);
        expect((await video(first.videoId)).quizState).toBe('ready');
        expect((await quizzes(first.videoId)).map((q) => [q.id, q.retiredAt])).toEqual([[oldId, null]]);
        expect(await prisma.quizTry.count()).toBe(1);
      });

      it.each([
        ['no quiz', {}],
        ['an unknown field', { quiz: quizResult(), extra: 1 }],
        ['an unreadable quiz', { quiz: { level: 'B1' } }],
      ])('rejects a result with %s (422) and tries again; the last failure → unavailable', async (_name, body) => {
        const { device, videoId, jobId } = await claimedQuizJob();
        expect((await result(device.token, jobId, body)).status).toBe(422);
        expect((await job(jobId)).status).toBe('queued');
        expect((await video(videoId)).quizState).toBe('queued');
        for (let attempt = 2; attempt <= 3; attempt++) {
          expect((await next(device.token, ['create_quiz'])).body.attempt).toBe(attempt);
          expect((await result(device.token, jobId, body)).status).toBe(422);
        }
        expect((await job(jobId)).status).toBe('failed');
        expect(await video(videoId)).toMatchObject({ status: 'ready', quizState: 'unavailable', lastError: null });
      });

      it('a final failure keeps ready when an older quiz exists', async () => {
        const { device, videoId, jobId } = await claimedQuizJob();
        await seedQuiz(videoId);
        expect((await fail(device.token, jobId, false)).status).toBe(204);
        expect((await job(jobId)).status).toBe('failed');
        expect(await video(videoId)).toMatchObject({ status: 'ready', quizState: 'ready', lastError: null });
      });

      it('a removed lesson or one without sentences completes the job at claim time', async () => {
        const removed = await readyLesson();
        await prisma.video.update({ where: { id: removed.videoId }, data: { removedAt: new Date() } });
        expect((await next(removed.device.token, ['create_quiz'])).status).toBe(204);
        expect((await job(removed.jobId)).status).toBe('done');

        const empty = await seedFixtureLesson(prisma, removed.learner.userId, 'emptyLesson');
        await prisma.segment.deleteMany({ where: { videoId: empty.videoId } });
        await app.get(QuizSweeper).sweep();
        expect((await next(removed.device.token, ['create_quiz'])).status).toBe(204);
        expect((await video(empty.videoId)).quizState).toBe('unavailable');
        expect(await prisma.job.count({ where: { status: { not: 'done' } } })).toBe(0);
      });

      it('a result for a lesson removed meanwhile completes the job and stores nothing', async () => {
        const { device, videoId, jobId } = await claimedQuizJob();
        await prisma.video.update({ where: { id: videoId }, data: { removedAt: new Date() } });
        expect((await result(device.token, jobId, { quiz: quizResult() })).status).toBe(204);
        expect((await job(jobId)).status).toBe('done');
        expect(await prisma.quiz.count()).toBe(0);
      });

      it('sentences saved while the model worked: nothing is stored and the job runs again, attempt not counted', async () => {
        const { device, videoId, jobId } = await claimedQuizJob();
        await prisma.video.update({
          where: { id: videoId },
          data: { timelineVersion: 1, timelineSavedAt: new Date(Date.now() + 1000) },
        });
        expect((await result(device.token, jobId, { quiz: quizResult() })).status).toBe(204);
        expect(await job(jobId)).toMatchObject({ status: 'queued', attempts: 0 });
        expect((await video(videoId)).quizState).toBe('queued');
        expect(await prisma.quiz.count()).toBe(0);
      });
    });
  });

  describe('with QUIZ_ENABLED=false', () => {
    beforeAll(async () => {
      app = await createTestApp({ LESSON_DAILY_QUOTA_DEFAULT: '10' });
    });
    afterAll(async () => {
      await app.close();
      await disconnectTestPrisma();
    });
    beforeEach(async () => {
      await truncateAll();
    });

    it('claims no create_quiz job, so a rollback marks nothing; other jobs are claimed as before', async () => {
      const learner = await loginAs(app);
      const device = await createDeviceToken(learner.userId);
      const lesson = await seedFixtureLesson(prisma, learner.userId);
      await prisma.video.update({ where: { id: lesson.videoId }, data: { quizState: 'queued' } });
      const jobId = uuidv7();
      await prisma.job.create({ data: { id: jobId, userId: learner.userId, type: 'create_quiz', refId: lesson.videoId } });

      expect((await next(device.token, ['create_quiz'])).status).toBe(204);
      expect((await next(device.token)).status).toBe(204);
      expect(await job(jobId)).toMatchObject({ status: 'queued', attempts: 0 });
      expect((await video(lesson.videoId)).quizState).toBe('queued');
      expect(await claimedToday()).toBe(0);
    });

    it('sends the settings as off', async () => {
      const { claim } = await transcribeJob();
      expect(claim.payload.quiz).toMatchObject({ enabled: false });
    });
  });
});
