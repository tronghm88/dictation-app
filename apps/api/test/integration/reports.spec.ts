import type { INestApplication } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import type { WordErrorType } from '@prisma/client';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { FIXTURE_SEGMENTS, FIXTURE_TITLE, seedFixtureLesson } from '../../prisma/seed-fixture-lesson';
import type { AppConfig } from '../../src/common/config/config';
import { APP_CONFIG } from '../../src/common/config/config.module';
import type { Clock } from '../../src/common/time/clock';
import type { ReportInput } from '../../src/reports/report-types';
import { REPORTS_INTERVAL, ReportScheduler } from '../../src/reports/report-scheduler';
import { ReportsService } from '../../src/reports/reports.service';
import { practiceAggregates } from '../../src/stats/aggregates';
import { expectMatchesContract } from '../contract/openapi-validator';
import { createTestApp, createUser, disconnectTestPrisma, libraryAccountIdForTest, loginAs, testPrisma, truncateAll } from './setup';

/** Spec 001 T114 (all but the AI step), T124: report triggers and GET /reports. */
describe('reports', () => {
  let app: INestApplication;
  let fixedNow: Date | null = null;
  const clock: Clock = { now: () => fixedNow ?? new Date() };
  const prisma = testPrisma();
  const http = () => request(app.getHttpServer());
  const config = () => app.get<AppConfig>(APP_CONFIG);
  const runAt = (iso: string) => {
    fixedNow = new Date(iso);
    return app.get(ReportScheduler).createDueReports();
  };

  beforeAll(async () => {
    app = await createTestApp({ LIBRARY_ENABLED: 'true' }, { clock });
  });
  afterAll(async () => {
    await app.close();
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    await truncateAll();
    fixedNow = null;
  });
  afterEach(() => {
    jest.restoreAllMocks();
    config().ai.enabled = false;
  });

  async function learner(email?: string) {
    const { userId, accessToken } = await loginAs(app, email);
    const auth = { Authorization: `Bearer ${accessToken}` };
    const post = (url: string, body: object) => http().post(`/api${url}`).set(auth).send(body);
    /** GET /reports, checked against the contract. */
    const reports = async (query = '') => {
      const res = await http().get(`/api/reports${query}`).set(auth);
      expect(res.status).toBe(200);
      expectMatchesContract(res, 'get', '/reports');
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- response body, checked by the contract
      return res.body as any[];
    };
    /** Finishes the sentences through the api. */
    const practise = async (videoId: string, segmentIds: string[], typed: (i: number) => string) => {
      const sessionId = (await post('/sessions', { videoId })).body.id as string;
      let last: request.Response | undefined;
      for (const [i, segmentId] of segmentIds.entries()) {
        const attempt = await post('/attempts', { sessionId, segmentId });
        last = await post(`/attempts/${attempt.body.id}/finish`, {
          outcome: 'completed',
          firstSubmitText: typed(i),
          finalProgress: { replaysFull: i },
        });
        expect(last.status).toBe(200);
      }
      return last!;
    };
    return { userId, auth, post, reports, practise };
  }

  /** Finished attempts written directly, so they can lie in the past. */
  async function past(userId: string, at: string[], errors: Array<[string, string, WordErrorType]> = [], youtubeId?: string) {
    const { videoId, segmentIds } = await seedFixtureLesson(prisma, userId, youtubeId);
    const sessionId = uuidv7();
    await prisma.practiceSession.create({ data: { id: sessionId, userId, videoId } });
    for (const [i, iso] of at.entries()) {
      await prisma.segmentAttempt.create({
        data: {
          id: uuidv7(),
          sessionId,
          segmentId: segmentIds[i]!,
          status: 'completed',
          score: 50 + i,
          firstSubmitAccuracy: 0.5,
          endedAt: new Date(iso),
          wordErrors: { create: errors.map(([expected, typed, errorType], k) => ({ id: uuidv7(), wordIndex: k, expected, typed, errorType })) },
        },
      });
    }
    return { videoId, segmentIds };
  }

  const complete = (userId: string, videoId: string, at: string) =>
    prisma.lessonCompletion.create({ data: { userId, videoId, completedAt: new Date(at), localDate: new Date(at.slice(0, 10)) } });

  /** The sentence with one wrong word typed the same way each time. */
  const typedWithMistake = (i: number) => FIXTURE_SEGMENTS[i]!.text.replace(/\bthe\b/i, 'za');

  describe('lesson report', () => {
    it('is there at once after the last sentence, with the numbers of the statistics', async () => {
      const me = await learner();
      const { videoId, segmentIds } = await seedFixtureLesson(prisma, me.userId);
      await me.practise(videoId, segmentIds.slice(0, 9), typedWithMistake);
      expect(await me.reports()).toEqual([]);
      const last = await me.practise(videoId, segmentIds.slice(9), () => FIXTURE_SEGMENTS[9]!.text);
      expect(last.body.lessonCompleted).toBe(true);

      const [report, ...rest] = await me.reports('?scope=lesson');
      expect(rest).toEqual([]);
      const completion = await prisma.lessonCompletion.findFirstOrThrow();
      const day = completion.localDate.toISOString().slice(0, 10);
      expect(report).toMatchObject({
        scope: 'lesson',
        periodStart: day,
        periodEnd: day,
        videoId,
        videoTitle: FIXTURE_TITLE,
        locale: 'vi',
        aiStatus: 'disabled',
        provider: null,
        model: null,
        promptVersion: null,
      });

      const window = { from: new Date(0), to: new Date(Date.now() + 1000), videoId };
      const { errorPairs, hardestSegmentIds, ...current } = await practiceAggregates(prisma, me.userId, window, config().defaults);
      expect(current.sentences).toBe(10);
      expect(report.input).toEqual({
        version: 1,
        scope: 'lesson',
        periodStart: day,
        periodEnd: day,
        current,
        previous: null,
        qualifiedDays: null,
        errorPairs: errorPairs.map((p, i) => ({ ref: i + 1, ...p })),
        hardestSegmentIds,
      });
      expect(report.practiceSentences.map((s: { segmentId: string }) => s.segmentId)).toEqual(hardestSegmentIds);
      const first = report.practiceSentences[0];
      expect(first).toEqual({ segmentId: first.segmentId, videoId, idx: first.idx, text: FIXTURE_SEGMENTS[first.idx]!.text });
      const pair = errorPairs.find((p) => p.expected === 'the' && p.typed === 'za')!;
      expect(pair.count).toBeGreaterThanOrEqual(2);
      const byCode = new Map(report.insights.map((i: { code: string; text: string }) => [i.code, i.text]));
      expect(byCode.get('REPEATED_MISTAKES')).toContain(`the → za (${pair.count} lần)`);
      expect(byCode.get('PRACTICE_SENTENCES')).toContain(`${hardestSegmentIds.length} câu`);
      expect(byCode.get('SENTENCES_COMPLETED')).toContain('10 câu');
    });

    it('is made once: not for a redo, a repeated or a parallel call', async () => {
      const me = await learner();
      const { videoId, segmentIds } = await seedFixtureLesson(prisma, me.userId);
      await me.practise(videoId, segmentIds, typedWithMistake);
      const before = await me.reports();
      await me.practise(videoId, segmentIds, () => 'nothing right');
      const service = app.get(ReportsService);
      await Promise.all([1, 2, 3].map(() => service.lessonCompleted(me.userId, videoId)));
      await app.get(ReportScheduler).createDueReports();
      expect(await me.reports()).toEqual(before);

      await prisma.report.deleteMany();
      await Promise.all([1, 2, 3].map(() => service.lessonCompleted(me.userId, videoId)));
      expect(await prisma.report.count()).toBe(1);
      // made again later: the redo is after the completion and is not counted
      expect((await me.reports())[0].input).toEqual(before[0].input);
    });

    it('does nothing for a lesson that is not completed', async () => {
      const me = await learner();
      const { videoId } = await past(me.userId, ['2026-12-10T03:00:00Z']);
      await app.get(ReportsService).lessonCompleted(me.userId, videoId);
      expect(await prisma.report.count()).toBe(0);
    });

    it('is compared with the lesson completed before', async () => {
      const me = await learner();
      const a = await past(me.userId, ['2026-12-09T03:00:00Z', '2026-12-09T03:05:00Z']);
      const b = await past(me.userId, ['2026-12-10T03:00:00Z'], [], 'bbbbbbbbbbb');
      await complete(me.userId, a.videoId, '2026-12-09T03:05:00Z');
      await complete(me.userId, b.videoId, '2026-12-10T03:00:00Z');
      await app.get(ReportsService).lessonCompleted(me.userId, b.videoId);
      const [report] = await me.reports();
      expect(report.input.previous).toEqual({ sentences: 2, avgScore: 50.5, avgFirstSubmitAccuracy: 0.5, errorTotal: 0 });
      expect(report.insights.find((i: { section: string }) => i.section === 'comparison').text).toContain('bài trước');
    });

    it('a failing report does not fail finish; the next run makes it', async () => {
      const me = await learner();
      const { videoId, segmentIds } = await seedFixtureLesson(prisma, me.userId);
      const failing = jest.spyOn(app.get(ReportsService), 'lessonCompleted').mockRejectedValue(new Error('no report today'));
      const last = await me.practise(videoId, segmentIds, typedWithMistake);
      expect(failing).toHaveBeenCalledTimes(1);
      expect(last.body.lessonCompleted).toBe(true);
      expect(await me.reports()).toEqual([]);

      failing.mockRestore();
      expect(await app.get(ReportScheduler).createDueReports()).toEqual({ lesson: 1, week: 0, month: 0 });
      expect(await me.reports()).toMatchObject([{ scope: 'lesson', videoId }]);
    });

    it('old completions of the backfill get no report', async () => {
      const me = await learner();
      const a = await past(me.userId, ['2026-12-15T02:59:00Z']);
      const b = await past(me.userId, ['2026-12-15T03:01:00Z'], [], 'bbbbbbbbbbb');
      await complete(me.userId, a.videoId, '2026-12-15T02:59:00Z');
      await complete(me.userId, b.videoId, '2026-12-15T03:01:00Z');
      expect(await runAt('2026-12-16T03:00:00Z')).toEqual({ lesson: 1, week: 0, month: 0 });
      expect((await me.reports())[0].videoId).toBe(b.videoId);
    });
  });

  describe('AI status of a new report', () => {
    it('waits for the AI when AI reports are on', async () => {
      config().ai.enabled = true;
      const { userId } = await learner();
      await past(userId, ['2026-12-09T03:00:00Z']);
      await runAt('2026-12-14T03:00:00Z');
      expect(await prisma.report.findMany()).toMatchObject([
        { aiStatus: 'pending', aiNextAttemptAt: new Date('2026-12-14T03:00:00Z'), aiAttempts: 0, aiInsights: null },
      ]);
    });
    it('is disabled when they are off', async () => {
      const { userId } = await learner();
      await past(userId, ['2026-12-09T03:00:00Z']);
      await runAt('2026-12-14T03:00:00Z');
      expect(await prisma.report.findMany()).toMatchObject([{ aiStatus: 'disabled', aiNextAttemptAt: null }]);
    });
  });

  describe('week and month', () => {
    it('makes the week report on Monday at 00:30 of each learner, with the practice of the local week', async () => {
      const hcm = await learner('hcm@example.com');
      const ny = await learner('ny@example.com');
      await prisma.user.update({ where: { id: ny.userId }, data: { timezone: 'America/New_York' } });
      // Sunday 00:00 of the week before, Monday 00:00, Sunday 23:59 and Monday 00:05 after it, in Asia/Ho_Chi_Minh (+07)
      await past(hcm.userId, ['2026-12-06T16:59:59Z', '2026-12-06T17:00:00Z', '2026-12-13T16:59:00Z', '2026-12-13T17:05:00Z']);
      // the same instants in New York (-05) are all inside the week of Monday 2026-12-07, but the first two
      await past(ny.userId, ['2026-12-07T04:59:59Z', '2026-12-07T05:00:00Z', '2026-12-13T17:05:00Z', '2026-12-14T04:59:00Z']);
      await prisma.dailyActivity.createMany({
        data: ['2026-12-06', '2026-12-07', '2026-12-13', '2026-12-14'].map((d) => ({ userId: hcm.userId, date: new Date(d), qualified: true })),
      });

      expect(await runAt('2026-12-13T17:29:59Z')).toMatchObject({ week: 2 }); // the week before for both
      await prisma.report.deleteMany();
      await prisma.segmentAttempt.deleteMany({ where: { endedAt: { lt: new Date('2026-12-06T17:00:00Z') } } });

      expect(await runAt('2026-12-13T17:30:00Z')).toMatchObject({ week: 2 });
      const [week] = await hcm.reports('?scope=week');
      expect(week).toMatchObject({ scope: 'week', periodStart: '2026-12-07', periodEnd: '2026-12-13', videoId: null, videoTitle: null });
      expect(week.input).toMatchObject({ current: { sentences: 2 }, qualifiedDays: 2, previous: null });
      // spec 010 FR-020: a report that exists keeps what it was made from
      await prisma.dailyActivity.create({ data: { userId: hcm.userId, date: new Date('2026-12-09'), activeSeconds: 700 } });
      await runAt('2026-12-13T17:31:00Z');
      expect((await hcm.reports('?scope=week'))[0].input).toMatchObject({ qualifiedDays: 2 });
      expect((await ny.reports('?scope=week')).map((r) => r.periodStart)).toEqual(['2026-11-30']);

      expect(await runAt('2026-12-14T05:29:59Z')).toMatchObject({ week: 0 });
      expect(await runAt('2026-12-14T05:30:00Z')).toMatchObject({ week: 1 });
      const [nyWeek] = await ny.reports('?scope=week');
      expect(nyWeek).toMatchObject({ periodStart: '2026-12-07', periodEnd: '2026-12-13' });
      expect(nyWeek.input).toMatchObject({ current: { sentences: 3 }, previous: { sentences: 1 } });
      expect(await hcm.reports()).toHaveLength(1);
    });

    it('makes the month report on day 1 at 00:30, equal to the statistics of the month', async () => {
      const me = await learner();
      await past(me.userId, ['2026-11-30T16:59:00Z', '2026-11-30T17:01:00Z'], [['there', 'their', 'spelling']]);
      expect((await runAt('2026-11-30T17:29:00Z')).month).toBe(0);
      expect((await runAt('2026-11-30T17:30:00Z')).month).toBe(1);
      const [month] = await me.reports('?scope=month');
      expect(month).toMatchObject({ periodStart: '2026-11-01', periodEnd: '2026-11-30' });
      const window = { from: new Date('2026-10-31T17:00:00Z'), to: new Date('2026-11-30T17:00:00Z') };
      const { errorPairs: _pairs, hardestSegmentIds, ...current } = await practiceAggregates(prisma, me.userId, window, config().defaults);
      expect(month.input).toMatchObject({ current, hardestSegmentIds });
      expect(current.sentences).toBe(1);
    });

    it('catches up after the api was down, once, and only for the last period', async () => {
      const me = await learner();
      await past(me.userId, ['2026-10-10T03:00:00Z', '2026-11-25T03:00:00Z', '2026-12-02T03:00:00Z', '2026-12-09T03:00:00Z']);
      const runs = await Promise.all([runAt('2026-12-17T03:00:00Z'), runAt('2026-12-17T03:00:00Z')]);
      // either run may win each report, but never both
      expect([runs[0].week + runs[1].week, runs[0].month + runs[1].month]).toEqual([1, 1]);
      expect(await runAt('2026-12-18T03:00:00Z')).toEqual({ lesson: 0, week: 0, month: 0 });
      expect((await me.reports()).map((r) => [r.scope, r.periodStart]).sort()).toEqual([
        ['month', '2026-11-01'],
        ['week', '2026-12-07'],
      ]);
    });

    it('makes no report for a period without practice, or for an account that is not active', async () => {
      const idle = await learner('idle@example.com');
      await past(idle.userId, ['2026-12-15T03:00:00Z']);
      const { id } = await createUser('off@example.com', 'correct horse battery', 'disabled');
      await past(id, ['2026-12-09T03:00:00Z']);
      expect(await runAt('2026-12-16T03:00:00Z')).toEqual({ lesson: 0, week: 0, month: 0 });
    });

    it('a failure for one learner does not stop the others', async () => {
      const a = await learner('a@example.com');
      const b = await learner('b@example.com');
      await past(a.userId, ['2026-12-09T03:00:00Z']);
      await past(b.userId, ['2026-12-09T03:00:00Z']);
      const service = app.get(ReportsService);
      const original = service.createPeriodReport.bind(service);
      jest.spyOn(service, 'createPeriodReport').mockImplementation((user, ...rest) =>
        user.id === a.userId ? Promise.reject(new Error('broken')) : original(user, ...rest),
      );
      expect(await runAt('2026-12-16T03:00:00Z')).toMatchObject({ week: 1 });
      expect(await b.reports()).toHaveLength(1);
    });

    it('runs on a timer that does not keep the process alive', () => {
      const timer = app.get(SchedulerRegistry).getInterval(REPORTS_INTERVAL) as NodeJS.Timeout;
      expect(timer.hasRef()).toBe(false);
    });
  });

  describe('GET /reports', () => {
    it('needs a signed-in learner and a known scope', async () => {
      expect((await http().get('/api/reports')).status).toBe(401);
      const me = await learner();
      expect((await http().get('/api/reports?scope=year').set(me.auth)).status).toBe(400);
    });

    it('shows only the own reports, newest first', async () => {
      const a = await learner('a@example.com');
      const b = await learner('b@example.com');
      await past(a.userId, ['2026-12-02T03:00:00Z', '2026-12-09T03:00:00Z']);
      await past(b.userId, ['2026-12-09T03:00:00Z', '2026-12-09T03:01:00Z', '2026-12-09T03:02:00Z']);
      await runAt('2026-12-08T03:00:00Z');
      await runAt('2026-12-15T03:00:00Z');
      expect((await a.reports()).map((r) => [r.periodStart, r.input.current.sentences])).toEqual([
        ['2026-12-07', 1],
        ['2026-11-30', 1],
      ]);
      expect((await b.reports()).map((r) => [r.periodStart, r.input.current.sentences])).toEqual([['2026-12-07', 3]]);
    });

    it('follows the language setting without changing the stored report', async () => {
      const me = await learner();
      await past(me.userId, ['2026-12-09T03:00:00Z', '2026-12-09T03:01:00Z'], [['there', 'their', 'spelling']]);
      await runAt('2026-12-15T03:00:00Z');
      await prisma.report.updateMany({
        data: {
          aiStatus: 'ready',
          aiInsights: [{ code: 'CONFUSES_SOUND_ALIKE', pairRefs: [1, 7] }],
          provider: 'anthropic',
          model: 'test-model',
          promptVersion: 'report-v1',
        },
      });
      const stored = await prisma.report.findMany();
      const [vi] = await me.reports();
      await prisma.user.update({ where: { id: me.userId }, data: { settings: { locale: 'en' } } });
      const [en] = await me.reports();

      expect([vi.locale, en.locale]).toEqual(['vi', 'en']);
      const text = (r: typeof vi) => r.insights.find((i: { source: string }) => i.source === 'ai').text as string;
      expect(text(vi)).toContain('there → their (2 lần)');
      expect(text(en)).toContain('there → their (2 times)');
      expect({ ...en, locale: 'vi', insights: vi.insights }).toEqual(vi);
      expect(en).toMatchObject({ aiStatus: 'ready', provider: 'anthropic', model: 'test-model', promptVersion: 'report-v1' });
      expect(await prisma.report.findMany()).toEqual(stored);
    });

    it('keeps the report of a deleted lesson, without its title and sentences', async () => {
      const me = await learner();
      const { videoId, segmentIds } = await seedFixtureLesson(prisma, me.userId);
      await me.practise(videoId, segmentIds, typedWithMistake);
      const [before] = await me.reports();
      expect(before.practiceSentences).not.toEqual([]);
      expect((await http().delete(`/api/videos/${videoId}`).set(me.auth)).status).toBe(204);
      expect(await me.reports()).toEqual([{ ...before, videoId: null, videoTitle: null, practiceSentences: [] }]);
    });

    it('shows sentences and title of a library lesson only while the learner may read it', async () => {
      const me = await learner();
      const libraryId = await libraryAccountIdForTest();
      const { videoId, segmentIds } = await seedFixtureLesson(prisma, libraryId);
      const access = (libraryAccess: boolean) => prisma.user.update({ where: { id: me.userId }, data: { libraryAccess } });
      await access(true);
      await prisma.segment.update({ where: { id: segmentIds[9]! }, data: { editedText: 'The edited sentence.' } });
      await me.practise(videoId, segmentIds, typedWithMistake);
      const [open] = await me.reports();
      expect(open).toMatchObject({ videoId, videoTitle: FIXTURE_TITLE });
      expect(open.practiceSentences).toContainEqual({ segmentId: segmentIds[9], videoId, idx: 9, text: 'The edited sentence.' });
      await access(false);
      expect(await me.reports()).toMatchObject([{ videoId: null, videoTitle: null, practiceSentences: [] }]);
    });

    it('stores the same input for an audio lesson as for a YouTube lesson (spec 002 US4)', async () => {
      const yt = await learner('yt@example.com');
      const au = await learner('au@example.com');
      const inputs: ReportInput[] = [];
      for (const [me, audio] of [[yt, false], [au, true]] as const) {
        const { videoId, segmentIds } = await seedFixtureLesson(prisma, me.userId);
        if (audio) {
          await prisma.video.update({
            where: { id: videoId },
            data: {
              source: 'audio',
              youtubeId: null,
              audioSha256: 'a'.repeat(64),
              audioKey: `audio/${uuidv7()}.m4a`,
              audioBytes: 12345n,
              sourceName: 'private-recording.mp3',
            },
          });
        }
        await me.practise(videoId, segmentIds, typedWithMistake);
        const { input } = await prisma.report.findFirstOrThrow({ where: { userId: me.userId } });
        inputs.push(input as unknown as ReportInput);
      }
      const [youtube, audio] = inputs as [ReportInput, ReportInput];
      expect(audio.hardestSegmentIds).toHaveLength(youtube.hardestSegmentIds.length);
      expect({ ...audio, hardestSegmentIds: [] }).toEqual({ ...youtube, hardestSegmentIds: [] });
      const json = JSON.stringify(audio);
      expect(json).not.toMatch(/audio|private-recording|a{64}|https?:/);
      for (const s of FIXTURE_SEGMENTS) expect(json).not.toContain(s.text);
    });
  });
});
