import { Logger, type INestApplication } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { Test } from '@nestjs/testing';
import { Prisma, type Report } from '@prisma/client';
import { uuidv7 } from 'uuidv7';
import { AI_STRUCTURED_PROVIDER, type AiJsonRequest, type AiJsonResult, type AiStructuredProvider } from '../../src/ai/provider';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.setup';
import { SERVER_DEFAULTS } from '../../src/common/config/config';
import { CLOCK } from '../../src/common/time/clock';
import { dayToDate } from '../../src/common/time/local-day';
import { AI_STEP_INTERVAL, AiStepService } from '../../src/reports/ai-step.service';
import type { ReportInput } from '../../src/reports/report-types';
import { createUser, disconnectTestPrisma, setTestEnv, testPrisma, TestClock, truncateAll } from './setup';

// T114 (US6, FR-066b, FR-069): the AI step with a fake provider; no test reaches a real api.
const KEY = 'sk-test-SECRET-0123456789';
const MIN = 1 / 60;
const { maxAttempts, backoffMin, intervalS } = SERVER_DEFAULTS.reports.ai;

const GOOD = {
  insights: [
    { code: 'CONFUSES_SOUND_ALIKE', pairRefs: [1, 99] },
    { code: 'MADE_UP', pairRefs: [1] },
    { code: 'SUGGEST_VIDEO_TYPE', value: 'news', text: 'free text' },
  ],
};

class FakeProvider implements AiStructuredProvider {
  readonly name = 'anthropic' as const;
  readonly model = 'model-configured';
  readonly requests: AiJsonRequest[] = [];
  answer: () => unknown = () => GOOD;

  async generateJson(req: AiJsonRequest): Promise<AiJsonResult> {
    this.requests.push(req);
    return { data: await this.answer(), model: 'model-reported', inputTokens: 10, outputTokens: 5 };
  }
  reset(): void {
    this.requests.length = 0;
    this.answer = () => GOOD;
  }
}

function reportInput(overrides: Partial<ReportInput> = {}): ReportInput {
  return {
    version: 1,
    scope: 'lesson',
    periodStart: '2026-12-15',
    periodEnd: '2026-12-15',
    current: {
      sentences: 10,
      completed: 10,
      skipped: 0,
      revealed: 0,
      avgScore: 80,
      avgFirstSubmitAccuracy: 0.7,
      errorTotal: 9,
      unclassified: 0,
      errorTypes: [{ errorType: 'wrong_word', count: 9, share: 1 }],
      speech: { normal: { sentences: 8, accuracy: 0.8 }, fast: { sentences: 2, accuracy: 0.5 } },
    },
    previous: null,
    qualifiedDays: null,
    errorPairs: [{ ref: 1, expected: 'their', typed: 'there', errorType: 'wrong_word', count: 4 }],
    hardestSegmentIds: [uuidv7()],
    ...overrides,
  };
}

describe('AI step of the reports (US6)', () => {
  const fake = new FakeProvider();
  const clock = new TestClock();
  const apps: INestApplication[] = [];
  let step: AiStepService;
  /** Everything the api logged during the test. */
  let logged: string[];
  let userId: string;

  async function startApp(env: Record<string, string>, provider?: AiStructuredProvider): Promise<INestApplication> {
    setTestEnv(env);
    let builder = Test.createTestingModule({ imports: [AppModule] }).overrideProvider(CLOCK).useValue(clock);
    if (provider) builder = builder.overrideProvider(AI_STRUCTURED_PROVIDER).useValue(provider);
    const app = (await builder.compile()).createNestApplication({ bodyParser: false, logger: ['error', 'warn'] });
    configureApp(app);
    await app.init();
    apps.push(app);
    return app;
  }
  const AI_ON = {
    AI_REPORTS_ENABLED: 'true',
    AI_PROVIDER: 'anthropic',
    AI_MODEL: 'some-model',
    AI_API_KEY: KEY,
    // spec 013: high default limits; the limit tests set the account's own
    AI_REPORT_COMMENTS_PER_DAY: '50',
    AI_CALLS_PER_DAY: '50',
  };

  beforeAll(async () => {
    step = (await startApp(AI_ON, fake)).get(AiStepService);
  });
  afterAll(async () => {
    for (const app of apps) await app.close();
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    await truncateAll();
    userId = (await createUser()).id;
    fake.reset();
    clock.reset();
    logged = [];
    for (const level of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => void logged.push(args.map(String).join(' ')));
    }
  });
  afterEach(() => {
    jest.restoreAllMocks();
    expect(logged.join('\n')).not.toContain(KEY);
  });

  async function addReport(input: ReportInput = reportInput(), data: Partial<Prisma.ReportUncheckedCreateInput> = {}): Promise<string> {
    const report = await testPrisma().report.create({
      data: {
        id: uuidv7(),
        userId,
        scope: input.scope,
        refId: uuidv7(),
        periodStart: dayToDate(input.periodStart),
        periodEnd: dayToDate(input.periodEnd),
        input: input as unknown as Prisma.InputJsonValue,
        ruleInsights: [{ code: 'PRACTICE_SENTENCES', params: {} }],
        aiStatus: 'pending',
        aiNextAttemptAt: clock.now(),
        ...data,
      },
    });
    return report.id;
  }
  const read = (id: string): Promise<Report> => testPrisma().report.findUniqueOrThrow({ where: { id } });

  it('runs on an interval of reports.ai.intervalS that never throws', async () => {
    const app = apps[0] as INestApplication;
    expect(app.get(SchedulerRegistry).getIntervals()).toContain(AI_STEP_INTERVAL);
    expect(intervalS).toBe(60);
    jest.spyOn(step, 'runDueReports').mockRejectedValueOnce(new Error(`database down, key ${KEY}`));
    await expect(step.tick()).resolves.toBeUndefined();
    expect(logged.join('\n')).toContain('database down');
  });

  it('stores the validated insights with provider, model and prompt version', async () => {
    const id = await addReport();
    expect(await step.runDueReports()).toEqual({ ready: 1, failed: 0, unavailable: 0, disabled: 0, limited: 0 });
    expect(await read(id)).toMatchObject({
      status: 'ready',
      aiStatus: 'ready',
      aiInsights: [
        { code: 'CONFUSES_SOUND_ALIKE', pairRefs: [1] },
        { code: 'SUGGEST_VIDEO_TYPE', value: 'news' },
      ],
      ruleInsights: [{ code: 'PRACTICE_SENTENCES', params: {} }],
      provider: 'anthropic',
      model: 'model-reported',
      promptVersion: 'report-v1',
      aiAttempts: 1,
      aiError: null,
      aiNextAttemptAt: null,
    });
    expect(fake.requests[0]).toMatchObject({ maxOutputTokens: 4000, timeoutMs: 60_000 });
    expect(JSON.stringify(fake.requests)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-|@/);

    await step.runDueReports(); // done: not sent again
    expect(fake.requests).toHaveLength(1);
  });

  it('works through all due reports and leaves later ones and other states alone', async () => {
    const due = [await addReport(), await addReport()];
    const later = await addReport(reportInput(), { aiNextAttemptAt: new Date(clock.now().getTime() + 60_000) });
    const others = [await addReport(reportInput(), { aiStatus: 'disabled' }), await addReport(reportInput(), { aiStatus: 'unavailable' })];
    expect(await step.runDueReports()).toMatchObject({ ready: 2 });
    for (const id of due) expect((await read(id)).aiStatus).toBe('ready');
    expect(await read(later)).toMatchObject({ aiStatus: 'pending', aiAttempts: 0 });
    expect((await read(others[0] as string)).aiStatus).toBe('disabled');
    expect((await read(others[1] as string)).aiStatus).toBe('unavailable');
  });

  it('tries again after backoffMin, then marks the report unavailable; the error has no key', async () => {
    const id = await addReport();
    fake.answer = () => Promise.reject(new Error(`401 for key ${KEY} at the provider`));

    for (let attempt = 1; attempt < maxAttempts; attempt++) {
      const before = clock.now().getTime();
      expect(await step.runDueReports()).toMatchObject({ failed: 1, unavailable: 0 });
      const report = await read(id);
      const waitMin = backoffMin[attempt - 1] as number;
      expect(report).toMatchObject({ aiStatus: 'pending', aiAttempts: attempt, aiInsights: null, provider: null });
      expect(report.aiError).toBe('Error: 401 for key [redacted] at the provider');
      const waitedMin = ((report.aiNextAttemptAt as Date).getTime() - before) / 60_000;
      expect(waitedMin).toBeGreaterThanOrEqual(waitMin);
      expect(waitedMin).toBeLessThan(waitMin + 0.5);

      await step.runDueReports(); // too early
      expect(fake.requests).toHaveLength(attempt);
      clock.advanceHours((waitMin + 0.5) * MIN);
    }

    expect(await step.runDueReports()).toMatchObject({ failed: 0, unavailable: 1 });
    const report = await read(id);
    expect(report).toMatchObject({ status: 'ready', aiStatus: 'unavailable', aiAttempts: maxAttempts, aiNextAttemptAt: null });
    expect(report.aiError).not.toContain(KEY);
    expect(logged.join('\n')).toContain(id);

    clock.advanceHours(24);
    await step.runDueReports();
    expect(fake.requests).toHaveLength(maxAttempts);
  });

  it('clears the error when a later try succeeds; an answer of the wrong shape counts as a failure', async () => {
    const id = await addReport();
    fake.answer = () => ({ text: 'hello' });
    await step.runDueReports();
    expect(await read(id)).toMatchObject({ aiStatus: 'pending', aiError: expect.stringContaining('does not match the schema') as string });
    fake.answer = () => GOOD;
    clock.advanceHours(2 * MIN);
    await step.runDueReports();
    expect(await read(id)).toMatchObject({ aiStatus: 'ready', aiError: null, aiAttempts: 2 });
  });

  it('one report that fails does not stop the others', async () => {
    const bad = await addReport({ version: 1 } as unknown as ReportInput & { scope: 'lesson' }, {
      scope: 'lesson',
      periodStart: dayToDate('2026-12-14'),
      periodEnd: dayToDate('2026-12-14'),
    });
    const good = await addReport();
    expect(await step.runDueReports()).toMatchObject({ ready: 1, failed: 1 });
    expect((await read(bad)).aiStatus).toBe('pending');
    expect((await read(good)).aiStatus).toBe('ready');
  });

  it('two runs at the same time send each report once', async () => {
    const ids = await Promise.all(Array.from({ length: 6 }, () => addReport()));
    fake.answer = () => new Promise((resolve) => setTimeout(() => resolve(GOOD), 30));
    const runs = await Promise.all([step.runDueReports(), step.runDueReports(), step.runDueReports()]);
    expect(fake.requests).toHaveLength(ids.length);
    expect(runs.reduce((sum, run) => sum + run.ready, 0)).toBe(ids.length);
    for (const id of ids) expect(await read(id)).toMatchObject({ aiStatus: 'ready', aiAttempts: 1 });
  });

  it('holds no transaction or row lock during the call', async () => {
    const id = await addReport();
    let during: Report | undefined;
    fake.answer = async () => {
      // a row lock held by the step would make this update fail at once
      await testPrisma().$queryRaw`SELECT id FROM reports WHERE id = ${id}::uuid FOR UPDATE NOWAIT`;
      during = await read(id);
      return GOOD;
    };
    await step.runDueReports();
    expect(during).toMatchObject({ aiStatus: 'pending', aiAttempts: 1 });
    expect((during?.aiNextAttemptAt as Date).getTime()).toBeGreaterThan(clock.now().getTime() + 60_000);
    expect((await read(id)).aiStatus).toBe('ready');
  });

  it('takes a report again when the api stopped during the call, after the lease', async () => {
    const id = await addReport();
    let claimed: () => void = () => undefined;
    const started = new Promise<void>((resolve) => (claimed = resolve));
    let finishOld: (answer: unknown) => void = () => undefined;
    fake.answer = () => {
      claimed();
      return new Promise((resolve) => (finishOld = resolve)); // never answers: a stopped process
    };
    const oldRun = step.runDueReports();
    await started;

    fake.answer = () => ({ insights: [{ code: 'SUGGEST_VIDEO_TYPE', value: 'lecture' }] });
    await step.runDueReports();
    expect(fake.requests).toHaveLength(1); // still leased

    clock.advanceHours(3 * MIN);
    expect(await step.runDueReports()).toMatchObject({ ready: 1 });
    const expected = { aiStatus: 'ready', aiAttempts: 2, aiInsights: [{ code: 'SUGGEST_VIDEO_TYPE', value: 'lecture' }] };
    expect(await read(id)).toMatchObject(expected);

    finishOld(GOOD); // a late answer of the old run changes nothing
    expect(await oldRun).toMatchObject({ ready: 0 });
    expect(await read(id)).toMatchObject(expected);
  });

  it('gives up when the api stopped during the last try', async () => {
    const id = await addReport(reportInput(), { aiAttempts: maxAttempts });
    expect(await step.runDueReports()).toMatchObject({ unavailable: 1 });
    expect(await read(id)).toMatchObject({ aiStatus: 'unavailable', aiNextAttemptAt: null, aiError: expect.any(String) as string });
    expect(fake.requests).toHaveLength(0);
  });

  it('asks only for a video type when no pair may be sent, and for nothing without practice', async () => {
    const pairs: ReportInput['errorPairs'] = [{ ref: 1, expected: 'mail', typed: 'me@example.com', errorType: 'wrong_word', count: 2 }];
    const noPairs = await addReport(reportInput({ errorPairs: pairs }));
    await step.runDueReports();
    expect(fake.requests).toHaveLength(1);
    expect(JSON.stringify(fake.requests[0])).not.toContain('example.com');
    expect((await read(noPairs)).aiInsights).toEqual([{ code: 'SUGGEST_VIDEO_TYPE', value: 'news' }]);

    const idle = await addReport(reportInput({ errorPairs: [], current: { ...reportInput().current, sentences: 0 } }));
    expect(await step.runDueReports()).toMatchObject({ ready: 1 });
    expect(fake.requests).toHaveLength(1);
    expect(await read(idle)).toMatchObject({ aiStatus: 'ready', aiInsights: [], provider: null, model: null });
  });

  it('sends nothing of a disabled account; the report waits', async () => {
    const id = await addReport();
    await testPrisma().user.update({ where: { id: userId }, data: { status: 'disabled' } });
    expect(await step.runDueReports()).toEqual({ ready: 0, failed: 0, unavailable: 0, disabled: 0, limited: 0 });
    expect(await testPrisma().report.findUniqueOrThrow({ where: { id } })).toMatchObject({ aiStatus: 'pending', aiAttempts: 0 });
    await testPrisma().user.update({ where: { id: userId }, data: { status: 'active' } });
    expect((await step.runDueReports()).ready).toBe(1);
  });

  describe('limits of spec 013', () => {
    const ownLimit = (key: 'report_comments' | 'all_calls', value: number) =>
      testPrisma().aiUserLimit.create({ data: { userId, key, value } });
    const calls = () => testPrisma().aiCall.findMany({ orderBy: { createdAt: 'asc' } });

    it('records every try as one AI call of the report, ok or failed', async () => {
      const id = await addReport();
      fake.answer = () => ({ text: 'hello' });
      await step.runDueReports();
      fake.answer = () => GOOD;
      clock.advanceHours(2 * MIN);
      await step.runDueReports();

      expect(await calls()).toEqual([
        expect.objectContaining({ userId, feature: 'report_comments', useId: id, result: 'failed', requestedModel: 'model-configured' }),
        expect.objectContaining({ useId: id, result: 'ok', model: 'model-reported', tokensIn: 10, tokensOut: 5 }),
      ]);
    });

    it('gives AI comments to 3 reports of a day; the 4th is complete without them and without an error', async () => {
      await ownLimit('report_comments', 3);
      const ids = [await addReport(), await addReport(), await addReport(), await addReport()];

      expect(await step.runDueReports()).toMatchObject({ ready: 3, limited: 1, failed: 0 });

      expect(fake.requests).toHaveLength(3);
      const states = await Promise.all(ids.map(read));
      expect(states.filter((r) => r.aiStatus === 'limit')).toEqual([
        expect.objectContaining({
          status: 'ready',
          aiError: null,
          aiNextAttemptAt: null,
          ruleInsights: [{ code: 'PRACTICE_SENTENCES', params: {} }],
        }),
      ]);
    });

    it('does not try a refused report again on a later day', async () => {
      await ownLimit('all_calls', 0);
      const id = await addReport();
      expect(await step.runDueReports()).toMatchObject({ limited: 1 });
      clock.advanceHours(48);
      expect(await step.runDueReports()).toMatchObject({ limited: 0, ready: 0 });
      expect(await read(id)).toMatchObject({ aiStatus: 'limit' });
      expect(fake.requests).toHaveLength(0);
    });

    it('sends nothing for an account without AI access', async () => {
      await testPrisma().user.update({ where: { id: userId }, data: { aiEnabled: false } });
      const id = await addReport();
      expect(await step.runDueReports()).toMatchObject({ limited: 1 });
      expect((await read(id)).aiStatus).toBe('limit');
      expect(fake.requests).toHaveLength(0);
    });

    it.each([
      ['AI_APP_CALLS_PER_DAY', '0', 'limit'],
      ['AI_REPORT_COMMENTS_PER_DAY', '', 'disabled'],
    ])('with %s="%s" a report ends as %s', async (name, value, aiStatus) => {
      const other = (await startApp({ ...AI_ON, [name]: value }, fake)).get(AiStepService);
      const id = await addReport();
      await other.runDueReports();
      expect(await read(id)).toMatchObject({ aiStatus, aiError: null, aiNextAttemptAt: null });
      expect(fake.requests).toHaveLength(0);
    });
  });

  it('with AI turned off, pending reports become disabled', async () => {
    const off = (await startApp({})).get(AiStepService);
    const id = await addReport();
    const later = await addReport(reportInput(), { aiNextAttemptAt: new Date(clock.now().getTime() + 600_000), aiAttempts: 1 });
    const done = await addReport(reportInput(), { aiStatus: 'ready' });
    expect(await off.runDueReports()).toEqual({ ready: 0, failed: 0, unavailable: 0, disabled: 2, limited: 0 });
    for (const r of [id, later]) expect(await read(r)).toMatchObject({ status: 'ready', aiStatus: 'disabled', aiNextAttemptAt: null });
    expect((await read(done)).aiStatus).toBe('ready');
    expect(fake.requests).toHaveLength(0);
  });
});
