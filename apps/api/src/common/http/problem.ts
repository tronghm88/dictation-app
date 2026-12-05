import { STATUS_CODES } from 'node:http';
import { HttpException } from '@nestjs/common';
import type { Response } from 'express';

/** RFC 9457 problem details body. Extension members are allowed (for example `code`, `errors`). */
export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail?: string;
  instance?: string;
  [extension: string]: unknown;
}

export const PROBLEM_CONTENT_TYPE = 'application/problem+json';

/** Problem type URI for a machine-readable code, e.g. `authorization_pending`. */
export const problemType = (code: string): string => `urn:dictation:problem:${code}`;

export function statusTitle(status: number): string {
  return STATUS_CODES[status] ?? 'Error';
}

/**
 * Throw this to answer with a specific problem. `code` becomes both the `type` URN and a
 * `code` extension member so clients can switch on it.
 */
export class ProblemException extends HttpException {
  constructor(
    status: number,
    readonly problem: { code?: string; title?: string; detail?: string; headers?: Record<string, string> } & Record<
      string,
      unknown
    > = {},
  ) {
    super(problem.detail ?? statusTitle(status), status);
  }

  toProblem(instance?: string): ProblemDetails {
    const { code, title, detail, headers: _headers, ...extensions } = this.problem;
    const status = this.getStatus();
    return {
      type: code ? problemType(code) : 'about:blank',
      title: title ?? statusTitle(status),
      status,
      ...(detail !== undefined ? { detail } : {}),
      ...(instance ? { instance } : {}),
      ...(code ? { code } : {}),
      ...extensions,
    };
  }
}

export function sendProblem(res: Response, problem: ProblemDetails, headers: Record<string, string> = {}): void {
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  res.status(problem.status).type(PROBLEM_CONTENT_TYPE).send(JSON.stringify(problem));
}
