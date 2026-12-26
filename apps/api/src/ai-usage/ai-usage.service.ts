import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { AiFeature, AiLimitKey } from '@prisma/client';
import { uuidv7 } from 'uuidv7';
import { AiProviderError } from '../ai/adapter-support';
import type { AiJsonRequest, AiStructuredProvider } from '../ai/provider';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { PrismaService } from '../common/db/prisma.service';
import { userScoped } from '../common/db/user-scoped';
import { CLOCK, type Clock } from '../common/time/clock';
import { formatInZone, nextQuotaReset, quotaDayDate } from '../common/time/quota-day';
import { AiLimitError, AiOffError, type AiRefusalKey } from './ai-usage.errors';
import { callsOfApp, callsOfUser, type Db, limitOf, markLimitDay, otherUses } from './limits';
import { costUsd, priceOf } from './price';

export interface AiCallContext {
  /** null = no user caused the call (FR-015): no limit, recorded without an account. */
  userId: string | null;
  feature: AiFeature;
  /** The report or writing review id. */
  useId: string;
}

/** The limit that refuses a call, else the limits the call uses up. */
type Check = { refused: AiRefusalKey } | { reached: AiLimitKey[] };

/** What is known after the provider was asked; all null when it never answered. */
interface Outcome {
  model: string | null;
  tokensIn: number | null;
  tokensOut: number | null;
}

const LIMIT_VARIABLE: Record<AiLimitKey, string> = {
  all_calls: 'AI_CALLS_PER_DAY',
  writing_review: 'WRITING_REVIEWS_PER_DAY',
  report_comments: 'AI_REPORT_COMMENTS_PER_DAY',
};

/**
 * The one way to an online AI (spec 013, contracts/ai-usage-service.md): limit check, record,
 * one request, result. The record holds no prompt, answer or other content (FR-013).
 */
@Injectable()
export class AiUsageService implements OnModuleInit {
  private readonly logger = new Logger(AiUsageService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  onModuleInit(): void {
    const { limits, appCallsPerDay } = this.config.aiUsage;
    for (const key of Object.keys(LIMIT_VARIABLE) as AiLimitKey[]) {
      if (limits[key] === null) this.logger.warn(`Online AI (${key}) is off: ${LIMIT_VARIABLE[key]} is empty`);
    }
    if (appCallsPerDay === null) this.logger.warn('Online AI is off: AI_APP_CALLS_PER_DAY is empty');
  }

  /** The account's own limit, else the default; 0 without AI access; null = the feature is off. */
  limitFor(userId: string, key: AiLimitKey): Promise<number | null> {
    return limitOf(this.prisma, this.config, userId, key);
  }

  /** Calls the account may still make today: the lower of its own limit and the app's. */
  async callsLeft(userId: string): Promise<{ left: number; resetsAt: string }> {
    const now = this.clock.now();
    const day = this.day(now);
    const own = await this.limitFor(userId, 'all_calls');
    const app = this.config.aiUsage.appCallsPerDay;
    let left = 0;
    if (own !== null && app !== null) {
      const [mine, all] = await Promise.all([callsOfUser(this.prisma, userId, day), callsOfApp(this.prisma, day)]);
      left = Math.max(0, Math.min(own - mine, app - all));
    }
    return { left, resetsAt: this.resetsAt(now) };
  }

  /** Set when today's calls of all users reached the limit of the app (FR-036), for the admin overview. */
  async appLimitReached(): Promise<{ limit: number; until: string } | null> {
    const limit = this.config.aiUsage.appCallsPerDay;
    if (limit === null) return null;
    const now = this.clock.now();
    return (await callsOfApp(this.prisma, this.day(now))) >= limit ? { limit, until: this.resetsAt(now) } : null;
  }

  /** For a feature with its own use ledger (writing): the day's last use was taken or refused. */
  noteLimitReached(userId: string, key: AiFeature): Promise<void> {
    return markLimitDay(this.prisma, userId, this.day(this.clock.now()), key);
  }

  /**
   * One request to `provider`. `accept` turns the answer into the caller's value and throws when
   * it cannot be used; the call is then recorded as failed and the error is passed on.
   * Throws `AiOffError` or `AiLimitError` when nothing was sent.
   */
  async call<T>(
    context: AiCallContext,
    provider: AiStructuredProvider,
    request: AiJsonRequest,
    accept: (data: unknown) => T,
  ): Promise<{ value: T; model: string }> {
    const id = await this.reserve(context, provider);
    let outcome: Outcome = { model: null, tokensIn: null, tokensOut: null };
    try {
      const answer = await provider.generateJson(request);
      outcome = { model: answer.model, tokensIn: answer.inputTokens ?? null, tokensOut: answer.outputTokens ?? null };
      const value = accept(answer.data);
      await this.finish(id, context, provider, outcome, 'ok');
      return { value, model: answer.model };
    } catch (err) {
      if (err instanceof AiProviderError && err.usage) {
        const { model, inputTokens, outputTokens } = err.usage;
        outcome = { model, tokensIn: inputTokens ?? null, tokensOut: outputTokens ?? null };
      }
      await this.finish(id, context, provider, outcome, 'failed');
      throw err;
    }
  }

  /** Checks every limit and saves the `pending` record in one transaction; returns its id. */
  private async reserve(context: AiCallContext, provider: AiStructuredProvider): Promise<string> {
    const { userId, feature, useId } = context;
    const { limits, appCallsPerDay } = this.config.aiUsage;
    if (limits[feature] === null || limits.all_calls === null || appCallsPerDay === null) throw new AiOffError();
    const now = this.clock.now();
    const day = this.day(now);
    const data = {
      id: uuidv7(),
      feature,
      useId,
      provider: provider.name,
      requestedModel: provider.model,
      result: 'pending' as const,
      day,
      createdAt: now,
    };
    if (userId === null) {
      await this.prisma.aiCall.create({ data: { ...data, origin: 'operator' } });
      return data.id;
    }

    const checked = await this.prisma.$transaction(async (tx): Promise<Check> => {
      // the app lock first, then the account lock: always this order, so no deadlock
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('ai:app'))`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ai:${userId}`}))`;
      const check = await this.check(tx, userId, feature, useId, day, appCallsPerDay);
      if ('reached' in check) await userScoped(tx.aiCall, userId).create({ data: { ...data, origin: 'user' } });
      return check;
    });

    // noted after the transaction: a refusal would roll the note back with it
    if ('refused' in checked) {
      const key = checked.refused;
      if (key !== 'app_calls' && key !== 'access') await markLimitDay(this.prisma, userId, day, key);
      throw new AiLimitError(key, this.resetsAt(now));
    }
    for (const key of checked.reached) await markLimitDay(this.prisma, userId, day, key);
    return data.id;
  }

  private async check(
    tx: Db,
    userId: string,
    feature: AiFeature,
    useId: string,
    day: Date,
    appCallsPerDay: number,
  ): Promise<Check> {
    const user = await tx.user.findUnique({ where: { id: userId }, select: { aiEnabled: true } });
    if (!user?.aiEnabled) return { refused: 'access' };
    if ((await callsOfApp(tx, day)) >= appCallsPerDay) return { refused: 'app_calls' };

    const callLimit = (await limitOf(tx, this.config, userId, 'all_calls')) ?? 0;
    const calls = await callsOfUser(tx, userId, day);
    if (calls >= callLimit) return { refused: 'all_calls' };

    const reached: AiLimitKey[] = calls + 1 >= callLimit ? ['all_calls'] : [];
    const useLimit = (await limitOf(tx, this.config, userId, feature)) ?? 0;
    if (useLimit === 0) return { refused: feature };
    // writing keeps its own ledger of uses (its day is the learner's day); reports are counted here
    if (feature === 'report_comments') {
      const uses = await otherUses(tx, userId, feature, day, useId);
      if (uses >= useLimit) return { refused: feature };
      if (uses + 1 >= useLimit) reached.push(feature);
    }
    return { reached };
  }

  /** Stores the result. A failure here is logged and does not change what the caller gets. */
  private async finish(
    id: string,
    context: AiCallContext,
    provider: AiStructuredProvider,
    outcome: Outcome,
    result: 'ok' | 'failed',
  ): Promise<void> {
    try {
      const price = priceOf(this.config.aiUsage.prices, provider.model, outcome.model);
      const cost = costUsd(price, outcome.tokensIn, outcome.tokensOut);
      const data = {
        result,
        model: outcome.model,
        tokensIn: outcome.tokensIn,
        tokensOut: outcome.tokensOut,
        priceIn: price?.in ?? null,
        priceOut: price?.out ?? null,
        costUsd: cost,
        finishedAt: this.clock.now(),
      };
      if (context.userId === null) await this.prisma.aiCall.updateMany({ where: { id, origin: 'operator' }, data });
      else await userScoped(this.prisma.aiCall, context.userId).updateMany({ where: { id }, data });
    } catch (err) {
      this.logger.error(`AI call ${id} was not finished in the record: ${err instanceof Error ? err.name : 'error'}`);
    }
  }

  private day(now: Date): Date {
    return quotaDayDate(now, this.config.quota.timeZone);
  }

  private resetsAt(now: Date): string {
    const tz = this.config.quota.timeZone;
    return formatInZone(nextQuotaReset(now, tz), tz);
  }
}
