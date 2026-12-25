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
import { AdminAuthService, type AdminIdentity } from './admin-auth.service';
import { ADMIN_COOKIE } from './admin-session';

export { ADMIN_COOKIE };

export interface AdminRequest extends Request {
  admin?: AdminIdentity;
}

export function adminCookie(req: Request): string | undefined {
  const value: unknown = (req.cookies as Record<string, unknown> | undefined)?.[ADMIN_COOKIE];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/** POST/PUT/PATCH/DELETE on /api/admin/* must come from the web app's own origin (research R4). */
export function checkOrigin(req: Request, config: AppConfig): void {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return;
  if (req.headers.origin !== config.webPublicUrl) {
    throw new ProblemException(403, { code: 'bad_origin', detail: 'Request origin not allowed' });
  }
}

/**
 * Requires a live admin session (cookie `admin_session`). Never reads `Authorization`, so a
 * learner token cannot reach admin routes (spec 003 FR-020, FR-024).
 */
@Injectable()
export class AdminSessionGuard implements CanActivate {
  constructor(
    private readonly auth: AdminAuthService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AdminRequest>();
    const admin = await this.auth.validate(adminCookie(req));
    if (!admin) {
      throw new ProblemException(401, {
        code: 'admin_session_required',
        detail: 'Please sign in as an administrator',
      });
    }
    checkOrigin(req, this.config);
    req.admin = admin;
    return true;
  }
}

/** The signed-in admin. Use only on routes behind AdminSessionGuard. */
export const CurrentAdmin = createParamDecorator((_data: unknown, ctx: ExecutionContext): AdminIdentity => {
  const admin = ctx.switchToHttp().getRequest<AdminRequest>().admin;
  if (!admin) throw new ProblemException(401, { code: 'admin_session_required' });
  return admin;
});
