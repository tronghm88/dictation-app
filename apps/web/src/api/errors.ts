import type { Problem } from './types';

/** Error thrown for every non-2xx API response, built from RFC 9457 problem details. */
export class ApiError extends Error {
  readonly status: number;
  readonly type: string;
  readonly title: string;
  readonly detail: string | undefined;
  readonly problem: Problem | undefined;

  constructor(status: number, problem: Problem | undefined, fallbackTitle?: string) {
    const title = problem?.title ?? fallbackTitle ?? `HTTP ${status}`;
    super(problem?.detail ?? title);
    this.name = 'ApiError';
    this.status = status;
    this.type = problem?.type ?? 'about:blank';
    this.title = title;
    this.detail = problem?.detail;
    this.problem = problem;
  }
}

export function isApiError(err: unknown): err is ApiError {
  return err instanceof ApiError;
}

/** The api's problem code (`urn:dictation:problem:<code>`), or undefined for other errors. */
export function problemCode(err: unknown): string | undefined {
  if (!isApiError(err)) return undefined;
  const m = /^urn:dictation:problem:(.+)$/.exec(err.type);
  return m?.[1];
}

/** An extension member of the problem body (for example `limit` or `errors`). */
export function problemMember(err: unknown, name: string): unknown {
  if (!isApiError(err) || !err.problem) return undefined;
  return (err.problem as Record<string, unknown>)[name];
}

function isProblem(value: unknown): value is Problem {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  return (
    (v.type === undefined || typeof v.type === 'string') &&
    (v.title === undefined || typeof v.title === 'string') &&
    (v.status === undefined || typeof v.status === 'number') &&
    (v.detail === undefined || typeof v.detail === 'string')
  );
}

/** Reads an error response. Uses the problem+json body when present; never throws. */
export async function toApiError(res: Response): Promise<ApiError> {
  const contentType = res.headers.get('content-type') ?? '';
  let problem: Problem | undefined;
  if (contentType.includes('json')) {
    try {
      const body: unknown = await res.json();
      if (isProblem(body)) problem = body;
    } catch {
      // Invalid JSON body: fall back to the status line.
    }
  }
  return new ApiError(res.status, problem, res.statusText || undefined);
}
