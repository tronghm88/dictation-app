import { Logger, type INestApplication } from '@nestjs/common';
import { uuidv7 } from 'uuidv7';
import { AiProviderError } from '../../src/ai/adapter-support';
import type { AiJsonRequest, AiJsonResult, AiStructuredProvider } from '../../src/ai/provider';
import { AiLimitError, AiOffError } from '../../src/ai-usage/ai-usage.errors';
import { AiUsageService } from '../../src/ai-usage/ai-usage.service';
import { createTestApp, createUser, disconnectTestPrisma, testPrisma, TestClock, truncateAll } from './setup';

/** Spec 013 T012: the one gate of every online AI call (contracts/ai-usage-service.md). */
const REQUEST: AiJsonRequest = {
  system: 'ZQX-SYSTEM',
  prompt: 'ZQX-PROMPT',
  jsonSchema: {},
  maxOutputTokens: 100,
  timeoutMs: 1000,
};

class FakeProvider implements AiStructuredProvider {
  readonly name = 'openai' as const;
  readonly model = 'model-a';
  calls = 0;
  answer: () => Promise<unknown> = async () => ({ text: 'ZQX-ANSWER' });

  async generateJson(): Promise<AiJsonResult> {
    this.calls += 1;
    return { data: await this.answer(), model: 'model-a-2026', inputTokens: 1000, outputTokens: 500 };
  }
}

describe('AiUsageService (spec 013)', () => {
  const prisma = testPrisma();
  const clock = new TestClock();
  let app: INestApplication | undefined;
  let service: AiUsageService;
  let fake: FakeProvider;
  let logged: string[];

  async function start(env: Record<string, string> = {}): Promise<void> {
    await app?.close();
    app = await createTestApp(env, { clock });
    service = app.get(AiUsageService);
  }

  beforeEach(async () => {
    await truncateAll();
    clock.reset();
    fake = new FakeProvider();
    logged = [];
    for (const level of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation((...parts: unknown[]) => void logged.push(parts.join(' ')));
    }
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    await app?.close();
    await disconnectTestPrisma();
  }, 30_000);

  const call = (userId: string | null, useId = uuidv7(), feature: 'report_comments' | 'writing_review' = 'writing_review') =>
    service.call({ userId, feature, useId }, fake, REQUEST, (data) => data);
  const refusal = async (promise: Promise<unknown>): Promise<AiLimitError> => {
    const error: unknown = await promise.then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(AiLimitError);
    return error as AiLimitError;
  };
  const rows = () => prisma.aiCall.findMany({ orderBy: { createdAt: 'asc' } });

  describe('the record', () => {
    it('is saved before the provider is called, and finished with tokens, price and cost', async () => {
      await start({ AI_MODEL_PRICES: 'model-a=1/2' });
      const { id: userId } = await createUser();
      const useId = uuidv7();
      fake.answer = async () => {
        expect(await rows()).toEqual([expect.objectContaining({ result: 'pending', costUsd: null })]);
        return { ok: true };
      };

      const result = await call(userId, useId);

      expect(result).toEqual({ value: { ok: true }, model: 'model-a-2026' });
      const [row] = await rows();
      expect(row).toMatchObject({
        userId,
        origin: 'user',
        feature: 'writing_review',
        useId,
        provider: 'openai',
        requestedModel: 'model-a',
        model: 'model-a-2026',
        tokensIn: 1000,
        tokensOut: 500,
        result: 'ok',
      });
      expect(Number(row!.priceIn)).toBe(1);
      expect(Number(row!.priceOut)).toBe(2);
      expect(Number(row!.costUsd)).toBe(0.002);
      expect(row!.finishedAt).not.toBeNull();
    });

    it('keeps the tokens of an answer the adapter refused, and gives the error to the caller', async () => {
      await start({ AI_MODEL_PRICES: 'model-a=1/2' });
      const { id: userId } = await createUser();
      const error = new AiProviderError('openai', 'the model refused to answer', {
        model: 'model-a-2026',
        inputTokens: 100,
        outputTokens: 0,
      });
      fake.answer = () => Promise.reject(error);

      await expect(call(userId)).rejects.toBe(error);

      const [row] = await rows();
      expect(row).toMatchObject({ result: 'failed', tokensIn: 100, tokensOut: 0, model: 'model-a-2026' });
      expect(Number(row!.costUsd)).toBe(0.0001);
    });

    it('is failed when the caller cannot use the answer', async () => {
      await start();
      const { id: userId } = await createUser();
      const bad = new Error('not usable');

      await expect(
        service.call({ userId, feature: 'writing_review', useId: uuidv7() }, fake, REQUEST, () => {
          throw bad;
        }),
      ).rejects.toBe(bad);

      const [row] = await rows();
      expect(row).toMatchObject({ result: 'failed', tokensIn: 1000, costUsd: null });
    });

    it('stops the call when it cannot be saved', async () => {
      await start();
      const { id: userId } = await createUser();

      await expect(call(userId, 'not-a-uuid')).rejects.toThrow();
      expect(fake.calls).toBe(0);
    });

    it('holds no text of the request or the answer, and none is logged', async () => {
      await start();
      const { id: userId } = await createUser();
      await call(userId);
      fake.answer = () => Promise.reject(new AiProviderError('openai', 'connection failed'));
      await expect(call(userId)).rejects.toThrow();

      expect(JSON.stringify(await rows()) + logged.join('\n')).not.toContain('ZQX');
    });
  });

  describe('limits of one account', () => {
    it('refuses the call after the last one of the day, failed calls counted', async () => {
      await start({ AI_CALLS_PER_DAY: '3' });
      const { id: userId } = await createUser();
      fake.answer = () => Promise.reject(new Error('down'));
      for (let i = 0; i < 3; i++) await expect(call(userId)).rejects.toThrow('down');

      const error = await refusal(call(userId));

      expect(error.key).toBe('all_calls');
      expect(error.resetsAt).toMatch(/T00:00:00/);
      expect(fake.calls).toBe(3);
      expect(await prisma.aiLimitDay.findMany({ select: { userId: true, key: true } })).toEqual([{ userId, key: 'all_calls' }]);

      clock.advanceHours(24);
      fake.answer = async () => ({});
      await expect(call(userId)).resolves.toBeDefined();
    });

    it('gives report comments to a set number of reports a day; a retry is the same report', async () => {
      await start({ AI_REPORT_COMMENTS_PER_DAY: '2' });
      const { id: userId } = await createUser();
      const first = uuidv7();
      await call(userId, first, 'report_comments');
      await call(userId, uuidv7(), 'report_comments');

      expect((await refusal(call(userId, uuidv7(), 'report_comments'))).key).toBe('report_comments');
      await expect(call(userId, first, 'report_comments')).resolves.toBeDefined();
      expect(fake.calls).toBe(3);
    });

    it('lets only one of two calls at the same moment through when one is left', async () => {
      await start({ AI_CALLS_PER_DAY: '1' });
      const { id: userId } = await createUser();

      const results = await Promise.allSettled([call(userId), call(userId)]);

      expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect(fake.calls).toBe(1);
    });

    it("uses the account's own limit before the default", async () => {
      await start({ AI_CALLS_PER_DAY: '1' });
      const { id: userId } = await createUser();
      await prisma.aiUserLimit.create({ data: { userId, key: 'all_calls', value: 2 } });
      await call(userId);
      await expect(call(userId)).resolves.toBeDefined();
      await refusal(call(userId));
      expect(await service.limitFor(userId, 'all_calls')).toBe(2);
    });

    it('refuses a feature whose limit is 0', async () => {
      await start();
      const { id: userId } = await createUser();
      await prisma.aiUserLimit.create({ data: { userId, key: 'writing_review', value: 0 } });
      expect((await refusal(call(userId))).key).toBe('writing_review');
      expect(fake.calls).toBe(0);
    });

    it('gives an account without AI access nothing, and notes no limit day (FR-035)', async () => {
      await start();
      const { id: userId } = await createUser();
      await prisma.user.update({ where: { id: userId }, data: { aiEnabled: false } });

      expect((await refusal(call(userId))).key).toBe('access');
      expect(await service.limitFor(userId, 'writing_review')).toBe(0);
      expect((await service.callsLeft(userId)).left).toBe(0);
      expect(fake.calls).toBe(0);
      expect(await prisma.aiLimitDay.count()).toBe(0);
    });
  });

  describe('switched off', () => {
    it('sends nothing for a feature without a configured limit, and says why at start-up', async () => {
      await start({ WRITING_REVIEWS_PER_DAY: '' });
      const { id: userId } = await createUser();

      await expect(call(userId)).rejects.toBeInstanceOf(AiOffError);
      expect(await service.limitFor(userId, 'writing_review')).toBeNull();
      expect(fake.calls).toBe(0);
      expect(logged.join('\n')).toContain('WRITING_REVIEWS_PER_DAY');
      await expect(call(userId, uuidv7(), 'report_comments')).resolves.toBeDefined();
    });

    it.each(['AI_CALLS_PER_DAY', 'AI_APP_CALLS_PER_DAY'])('sends nothing at all when %s is empty', async (name) => {
      await start({ [name]: '' });
      const { id: userId } = await createUser();
      await expect(call(userId)).rejects.toBeInstanceOf(AiOffError);
      await expect(call(null)).rejects.toBeInstanceOf(AiOffError);
      expect((await service.callsLeft(userId)).left).toBe(0);
    });
  });

  describe('the limit of the whole app (FR-036)', () => {
    it('counts the calls of all users; operator calls are neither counted nor refused', async () => {
      await start({ AI_APP_CALLS_PER_DAY: '2' });
      const a = await createUser('a@example.com');
      const b = await createUser('b@example.com');
      await call(null);
      await call(a.id);
      await call(b.id);

      expect((await refusal(call(a.id))).key).toBe('app_calls');
      await expect(call(null)).resolves.toBeDefined();
      expect((await rows()).filter((r) => r.origin === 'operator')).toHaveLength(2);
      expect(await prisma.aiLimitDay.count()).toBe(0);
    });

    it('lets only one of two accounts take the last call', async () => {
      await start({ AI_APP_CALLS_PER_DAY: '1' });
      const a = await createUser('a@example.com');
      const b = await createUser('b@example.com');

      const results = await Promise.allSettled([call(a.id), call(b.id)]);

      expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect(fake.calls).toBe(1);
    });

    it('answers the calls left as the lower of the account and the app', async () => {
      await start({ AI_CALLS_PER_DAY: '5', AI_APP_CALLS_PER_DAY: '3' });
      const a = await createUser('a@example.com');
      const b = await createUser('b@example.com');
      await call(b.id);
      await call(a.id);

      expect((await service.callsLeft(a.id)).left).toBe(1);
      expect((await service.callsLeft(a.id)).resetsAt).toMatch(/T00:00:00/);
    });
  });
});
