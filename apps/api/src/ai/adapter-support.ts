import type { AiProvider } from '../common/config/config';

/** What every adapter is built from; tests pass a fake `fetch`. */
export interface AdapterOptions {
  apiKey: string;
  model: string;
  fetch?: typeof fetch;
}

/** What the provider counted for an answer the adapter could not use (spec 013 research R5). */
export interface AiUsage {
  model: string;
  inputTokens?: number;
  outputTokens?: number;
}

/**
 * The only error an adapter throws. The message is built here from a status and a code word. The
 * SDK error is not kept as `cause`, and the provider's own text is dropped: both can hold the
 * key, request headers or the request body (FR-068).
 */
export class AiProviderError extends Error {
  constructor(
    provider: AiProvider,
    what: string,
    /** Set when the provider answered, so the call is not recorded as free. */
    readonly usage?: AiUsage,
  ) {
    super(`${provider}: ${what}`);
    this.name = 'AiProviderError';
  }
}

/** A code such as `rate_limit_error`. Letters and `_` only, so it can never be a key. */
const CODE_WORD = /^[A-Za-z_]{1,60}$/;

/**
 * Runs one SDK call with a hard limit of `timeoutMs` for the whole answer. The SDK timeouts
 * differ (some stop counting at the response headers), so the limit is kept here for all three.
 * `errorCode` reads the provider's code from its SDK error.
 */
export async function callProvider<T>(
  provider: AiProvider,
  timeoutMs: number,
  call: (signal: AbortSignal) => Promise<T>,
  errorCode: (err: object) => unknown,
): Promise<T> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new AiProviderError(provider, `no answer within ${timeoutMs} ms`));
      controller.abort();
    }, timeoutMs);
  });
  try {
    return await Promise.race([call(controller.signal), timeout]);
  } catch (err) {
    if (err instanceof AiProviderError) throw err;
    const status: unknown = err instanceof Error && 'status' in err ? err.status : undefined;
    if (err instanceof Error && typeof status === 'number') {
      const code = errorCode(err);
      const suffix = typeof code === 'string' && CODE_WORD.test(code) ? ` (${code})` : '';
      throw new AiProviderError(provider, `HTTP ${status}${suffix}`);
    }
    throw new AiProviderError(provider, 'connection failed');
  } finally {
    clearTimeout(timer);
  }
}

/** A little later than our own limit, so that `callProvider` is always the one that stops. */
export const sdkTimeoutMs = (timeoutMs: number): number => timeoutMs + 1000;

/** Parses the answer. The text is never put in the error. */
export function parseAnswer(provider: AiProvider, text: string, usage?: AiUsage): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new AiProviderError(provider, 'the answer is not valid JSON', usage);
  }
}
