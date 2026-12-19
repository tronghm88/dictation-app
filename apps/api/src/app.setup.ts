import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { json, type NextFunction, type Request, type Response } from 'express';
import type { AppConfig } from './common/config/config';
import { APP_CONFIG } from './common/config/config.module';
import { ProblemFilter } from './common/http/problem.filter';
import { problemType, sendProblem, statusTitle } from './common/http/problem';

/**
 * Timeline saves and restores of the lesson editor (spec 005 contracts/editor-api.md): bodies up
 * to 2 MB, else `413 payload_too_large`. Every other route keeps the global limit. Case-insensitive,
 * like Express routing, so `/api/Moderation/...` cannot skip the limit.
 */
const EDITOR_TIMELINE_PATH =
  /^\/api\/(?:moderation\/lessons\/[^/]+\/timeline|admin\/library\/[^/]+\/editor\/(?:timeline|restore))\/?$/i;

/** JSON body parser whose errors (malformed JSON, too large) are answered as problem details. */
function jsonBody(limit: string, tooLargeCode = 'body_too_large') {
  const parser = json({ limit });
  return (req: Request, res: Response, next: NextFunction): void => {
    parser(req, res, (err?: unknown) => {
      if (!err) return next();
      const e = err as { status?: number; type?: string };
      const status = typeof e.status === 'number' && e.status >= 400 && e.status < 500 ? e.status : 400;
      const code = e.type === 'entity.too.large' ? tooLargeCode : 'malformed_body';
      sendProblem(res, { type: problemType(code), title: statusTitle(status), status, code, instance: req.originalUrl });
    });
  };
}

/** Shared app setup used by main.ts and by integration tests. */
export function configureApp(app: INestApplication): void {
  const config = app.get<AppConfig>(APP_CONFIG);
  // Behind nginx/Cloudflare, req.ip must be the client IP (login rate limit), not nginx's.
  (app as NestExpressApplication).set('trust proxy', config.trustProxy);
  app.setGlobalPrefix('api');
  const editorBody = jsonBody('2mb', 'payload_too_large');
  // runs first: a parsed body is not parsed again by the global parser
  app.use((req: Request, res: Response, next: NextFunction) =>
    EDITOR_TIMELINE_PATH.test(req.path) ? editorBody(req, res, next) : next(),
  );
  app.use(jsonBody('5mb'));
  app.use(cookieParser());
  app.useGlobalFilters(new ProblemFilter());
}
