import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Inject,
  Injectable,
} from '@nestjs/common';
import type { Request } from 'express';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { ProblemException } from '../common/http/problem';
import { verifyAccessToken } from './access-token';

export interface LearnerRequest extends Request {
  user?: { id: string };
}

export function bearerToken(req: Request): string | undefined {
  const header = req.headers.authorization;
  const match = header ? /^Bearer\s+(\S+)$/i.exec(header) : null;
  return match?.[1];
}

/** Requires a valid learner access token (Bearer JWT) and sets `req.user`. */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<LearnerRequest>();
    const token = bearerToken(req);
    const userId = token ? verifyAccessToken(token, this.config.auth.jwtAccessSecret) : null;
    if (!userId) {
      throw new ProblemException(401, {
        code: 'invalid_access_token',
        detail: 'A valid access token is required',
        headers: { 'WWW-Authenticate': 'Bearer' },
      });
    }
    req.user = { id: userId };
    return true;
  }
}

/** The signed-in learner's id. Use only on routes behind JwtAuthGuard. */
export const CurrentUserId = createParamDecorator((_data: unknown, ctx: ExecutionContext): string => {
  const id = ctx.switchToHttp().getRequest<LearnerRequest>().user?.id;
  if (!id) throw new ProblemException(401, { code: 'invalid_access_token' });
  return id;
});
