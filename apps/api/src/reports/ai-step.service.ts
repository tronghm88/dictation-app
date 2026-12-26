import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { AiLimitError, AiOffError } from '../ai-usage/ai-usage.errors';
import { AiUsageService } from '../ai-usage/ai-usage.service';
import { AI_STRUCTURED_PROVIDER, type AiStructuredProvider } from '../ai/provider';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { PrismaService } from '../common/db/prisma.service';
import { CLOCK, type Clock } from '../common/time/clock';
import { validateAiAnswer } from './ai-output';
import { buildAiRequest } from './ai-request';
import { PROMPT_VERSION, type AiInsight, type ReportInput } from './report-types';

export const AI_STEP_INTERVAL = 'reports-ai-step';

/** Added to the AI timeout: time to store the answer before another run may take the report. */
const LEASE_MARGIN_MS = 60_000;
const MAX_ERROR_LENGTH = 300;

export interface AiStepResult {
  ready: number;
  /** Failed tries that will be repeated. */
  failed: number;
  unavailable: number;
  disabled: number;
  /** No AI comments because of a limit of spec 013; not tried again. */
  limited: number;
}

/** Outcome of one claimed report, or undefined when the lease was lost and nothing was stored. */
type Outcome = 'ready' | 'failed' | 'unavailable' | 'disabled' | 'limited';

interface ClaimedReport {
  id: string;
  userId: string;
  input: ReportInput;
  /** This try, from 1. Also proves that the claim is still ours when the answer is stored. */
  attempt: number;
}

/**
 * AI step of the reports (FR-066b, FR-069, research R12). `reports` is the queue: a report with
 * `ai_status = pending` is due at `ai_next_attempt_at`. Claiming a report moves that time past the
 * AI timeout (a lease) and counts the try, in one short statement. So no transaction is open
 * during the HTTP call, two runs or two api processes never hold the same report, and after a
 * crash the report is simply due again.
 *
 * This is a system task over all users (no learner request), so claiming is not user-scoped;
 * each result is stored with the report's own `user_id`.
 */
@Injectable()
export class AiStepService implements OnModuleInit {
  private readonly logger = new Logger(AiStepService.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly scheduler: SchedulerRegistry,
    @Inject(AI_STRUCTURED_PROVIDER) private readonly provider: AiStructuredProvider | null,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly usage: AiUsageService,
  ) {}

  onModuleInit(): void {
    const timer = setInterval(() => void this.tick(), this.config.defaults.reports.ai.intervalS * 1000);
    timer.unref();
    this.scheduler.addInterval(AI_STEP_INTERVAL, timer);
  }

  /** One timer run. Never throws; skipped while the run before is still waiting for the AI. */
  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.runDueReports();
    } catch (err) {
      this.logger.error(`AI step failed: ${this.describe(err)}`);
    } finally {
      this.running = false;
    }
  }

  /** Handles every due report, one after the other. */
  async runDueReports(): Promise<AiStepResult> {
    const result: AiStepResult = { ready: 0, failed: 0, unavailable: 0, disabled: 0, limited: 0 };
    if (!this.provider) {
      result.disabled = await this.disablePending();
      return result;
    }
    result.unavailable = await this.giveUpAfterCrash();
    for (let report = await this.claimNext(); report; report = await this.claimNext()) {
      const outcome = await this.process(this.provider, report);
      if (outcome) result[outcome] += 1;
    }
    return result;
  }

  /** AI reports are turned off: the reports keep their rule insights (FR-069). */
  private async disablePending(): Promise<number> {
    const { count } = await this.prisma.report.updateMany({
      where: { aiStatus: 'pending' },
      data: { aiStatus: 'disabled', aiNextAttemptAt: null },
    });
    return count;
  }

  /** A report whose lease ended on its last try: the api stopped during that call. */
  private async giveUpAfterCrash(): Promise<number> {
    return this.prisma.$executeRaw`
      UPDATE reports
      SET ai_status = 'unavailable', ai_next_attempt_at = NULL, updated_at = now(),
          ai_error = coalesce(ai_error, 'The api stopped during the last try')
      WHERE ai_status = 'pending' AND ai_attempts >= ${this.config.defaults.reports.ai.maxAttempts}
        AND (ai_next_attempt_at IS NULL OR ai_next_attempt_at <= ${this.clock.now()})`;
  }

  private async claimNext(): Promise<ClaimedReport | undefined> {
    const now = this.clock.now();
    const leaseEnd = new Date(now.getTime() + this.config.ai.timeoutMs + LEASE_MARGIN_MS);
    const rows = await this.prisma.$queryRaw<ClaimedReport[]>`
      UPDATE reports
      SET ai_attempts = ai_attempts + 1, ai_next_attempt_at = ${leaseEnd}, updated_at = now()
      WHERE id = (
        SELECT id FROM reports
        WHERE ai_status = 'pending' AND ai_attempts < ${this.config.defaults.reports.ai.maxAttempts}
          AND (ai_next_attempt_at IS NULL OR ai_next_attempt_at <= ${now})
          -- nothing of a disabled account is sent; the report waits until it is active again
          AND EXISTS (SELECT 1 FROM users u WHERE u.id = reports.user_id AND u.status = 'active')
        ORDER BY ai_next_attempt_at NULLS FIRST, id
        LIMIT 1
        FOR UPDATE SKIP LOCKED)
      RETURNING id::text, user_id::text AS "userId", input, ai_attempts::int AS attempt`;
    return rows[0];
  }

  /** One try. Returns undefined when the lease was lost meanwhile and nothing was stored. */
  private async process(provider: AiStructuredProvider, report: ClaimedReport): Promise<Outcome | undefined> {
    let data: Prisma.ReportUpdateManyMutationInput;
    try {
      data = await this.ask(provider, report);
    } catch (err) {
      // spec 013: nothing was sent. The report keeps its rule insights and is not tried again.
      if (err instanceof AiLimitError) return this.close(report, 'limit', 'limited');
      if (err instanceof AiOffError) return this.close(report, 'disabled', 'disabled');
      return this.storeFailure(report, this.describe(err));
    }
    const stored = await this.store(report, {
      ...data,
      promptVersion: PROMPT_VERSION,
      aiStatus: 'ready',
      aiError: null,
      aiNextAttemptAt: null,
    });
    return stored ? 'ready' : undefined;
  }

  /** Ends a report without AI comments and without an error. */
  private async close(report: ClaimedReport, aiStatus: 'limit' | 'disabled', outcome: Outcome): Promise<Outcome | undefined> {
    const stored = await this.store(report, { aiStatus, aiError: null, aiNextAttemptAt: null });
    return stored ? outcome : undefined;
  }

  private async ask(provider: AiStructuredProvider, report: ClaimedReport): Promise<Prisma.ReportUpdateManyMutationInput> {
    const asked = buildAiRequest(report.input, this.config.ai);
    if (!asked) return { aiInsights: [] }; // nothing to judge, so nothing is sent
    // the gate of spec 013 checks the limits and records the call; tokens are in that record
    const { value: insights, model } = await this.usage.call(
      { userId: report.userId, feature: 'report_comments', useId: report.id },
      provider,
      asked.request,
      (data): AiInsight[] => validateAiAnswer(data, asked.refs),
    );
    this.logger.log(`Report ${report.id}: ${insights.length} AI insight(s)`);
    return { aiInsights: insights, provider: provider.name, model };
  }

  private async storeFailure(report: ClaimedReport, error: string): Promise<'failed' | 'unavailable' | undefined> {
    const { maxAttempts, backoffMin } = this.config.defaults.reports.ai;
    const last = report.attempt >= maxAttempts;
    const waitMin = backoffMin[report.attempt - 1] ?? backoffMin.at(-1) ?? 1;
    const stored = await this.store(report, {
      aiError: error,
      aiStatus: last ? 'unavailable' : 'pending',
      aiNextAttemptAt: last ? null : new Date(this.clock.now().getTime() + waitMin * 60_000),
    });
    if (!stored) return undefined;
    this.logger.warn(`Report ${report.id}: AI try ${report.attempt} of ${maxAttempts} failed: ${error}`);
    return last ? 'unavailable' : 'failed';
  }

  /** Writes only while the claim is still ours; a late answer never replaces a newer result. */
  private async store(report: ClaimedReport, data: Prisma.ReportUpdateManyMutationInput): Promise<boolean> {
    const { count } = await this.prisma.report.updateMany({
      where: { id: report.id, userId: report.userId, aiStatus: 'pending', aiAttempts: report.attempt },
      data,
    });
    return count === 1;
  }

  /** Error text for `ai_error` and the log. Adapters already leave the key out; this is the second lock. */
  private describe(err: unknown): string {
    const text = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    const { apiKey } = this.config.ai;
    return (apiKey ? text.replaceAll(apiKey, '[redacted]') : text).slice(0, MAX_ERROR_LENGTH);
  }
}
