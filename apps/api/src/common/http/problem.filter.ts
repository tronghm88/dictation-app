import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { type ProblemDetails, ProblemException, sendProblem, statusTitle } from './problem';

/**
 * Global exception filter: every error leaves the api as RFC 9457 problem details with
 * `Content-Type: application/problem+json`. Unknown errors become a generic 500; their
 * message is logged (not the request body or headers) and never sent to the client.
 */
@Catch()
export class ProblemFilter implements ExceptionFilter {
  private readonly logger = new Logger('ProblemFilter');

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request>();
    const instance = req.originalUrl?.split('?')[0];

    if (exception instanceof ProblemException) {
      sendProblem(res, exception.toProblem(instance), exception.problem.headers);
      return;
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const response = exception.getResponse();
      let detail: string | undefined;
      if (typeof response === 'string') detail = response;
      else if (response && typeof response === 'object' && 'message' in response) {
        const m = (response as { message: unknown }).message;
        detail = Array.isArray(m) ? m.join('; ') : typeof m === 'string' ? m : undefined;
      }
      const problem: ProblemDetails = { type: 'about:blank', title: statusTitle(status), status, instance };
      if (detail && detail !== problem.title) problem.detail = detail;
      sendProblem(res, problem);
      return;
    }

    const err = exception instanceof Error ? exception : new Error(String(exception));
    this.logger.error(`Unhandled error on ${req.method} ${instance}: ${err.name}: ${err.message}`, err.stack);
    const status = HttpStatus.INTERNAL_SERVER_ERROR;
    sendProblem(res, { type: 'about:blank', title: statusTitle(status), status, instance });
  }
}
