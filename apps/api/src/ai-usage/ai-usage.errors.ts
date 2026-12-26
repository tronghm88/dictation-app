import type { AiLimitKey } from '@prisma/client';

/** `app_calls`: the limit of the whole app (FR-036). `access`: the account was not turned on (FR-035). */
export type AiRefusalKey = AiLimitKey | 'app_calls' | 'access';

/** A limit is reached: nothing was sent. */
export class AiLimitError extends Error {
  constructor(
    readonly key: AiRefusalKey,
    /** ISO time with offset when calls are counted again. */
    readonly resetsAt: string,
  ) {
    super(`AI limit reached: ${key}`);
    this.name = 'AiLimitError';
  }
}

/** The feature is off because a limit is not configured (FR-002): nothing was sent. */
export class AiOffError extends Error {
  constructor() {
    super('This AI feature is off: a limit is not configured');
    this.name = 'AiOffError';
  }
}
