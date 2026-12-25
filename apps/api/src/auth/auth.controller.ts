import { Body, Controller, HttpCode, Inject, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { CookieOptions, Request, Response } from 'express';
import { ADMIN_COOKIE, adminCookieOptions } from '../admin/admin-session';
import { checkOrigin } from '../admin/admin-session.guard';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { validateBody } from '../common/http/validate';
import { NAME_SCHEMA, trimName } from '../common/name';
import { AuthService, type IssuedTokens, type SignIn } from './auth.service';
import { AuditService } from '../audit/audit.service';
import { ProblemException } from '../common/http/problem';
import { CurrentUserId, JwtAuthGuard } from './jwt-auth.guard';
import { SignupRateLimiter } from './signup-rate-limiter';

export const REFRESH_COOKIE = 'refresh_token';

/** Same rules as `LoginRequest` in packages/contracts/openapi.yaml. */
const LOGIN_SCHEMA = {
  type: 'object',
  required: ['email', 'password'],
  properties: {
    email: { type: 'string', format: 'email', maxLength: 320 },
    password: { type: 'string', minLength: 8, maxLength: 256 },
  },
} as const;

/** Same rules as `GoogleLoginRequest` in packages/contracts/openapi.yaml. */
const GOOGLE_SCHEMA = {
  type: 'object',
  required: ['credential'],
  additionalProperties: false,
  properties: {
    credential: { type: 'string', minLength: 1, maxLength: 4096 },
    acceptDataNote: { const: true },
  },
} as const;

/** Same rules as `SignupRequest` in packages/contracts/openapi.yaml (spec 003). */
const SIGNUP_SCHEMA = {
  type: 'object',
  required: ['name', 'email', 'password', 'acceptDataNote'],
  additionalProperties: false,
  properties: {
    name: NAME_SCHEMA,
    email: { type: 'string', format: 'email', maxLength: 320 },
    password: { type: 'string', minLength: 8, maxLength: 256 },
    acceptDataNote: { const: true },
  },
} as const;

/**
 * Learner auth. Sign-up creates a pending account that an admin approves (spec 003); it is off
 * unless SIGNUP_ENABLED=true. Accounts can also be made with `npm run seed:user`.
 */
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly signupLimiter: SignupRateLimiter,
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /**
   * Always `202 { status: 'pending' }` for a valid request, new or existing email (FR-010).
   * Order: closed → rate limit (every attempt counts) → validation → sign-up.
   */
  @Post('signup')
  @HttpCode(202)
  async signup(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    if (!this.config.signup.enabled) {
      await this.audit.record({ kind: 'signup', outcome: 'closed', ip: req.ip });
      throw new ProblemException(404, { code: 'signup_closed', detail: 'Sign-up is closed' });
    }
    const key = SignupRateLimiter.key(req.ip);
    const wait = this.signupLimiter.retryAfterS(key);
    if (wait > 0) {
      await this.audit.record({ kind: 'signup', outcome: 'rate_limited', ip: req.ip });
      throw new ProblemException(429, {
        code: 'too_many_signup_attempts',
        detail: 'Too many sign-up attempts. Try again later.',
        retryAfterS: wait,
        headers: { 'Retry-After': String(wait) },
      });
    }
    this.signupLimiter.hit(key);

    let input: { name: string; email: string; password: string };
    try {
      // trim before validation, so "New@Example.com " is accepted (FR-003); the name too
      input = validateBody<{ name: string; email: string; password: string }>(
        SIGNUP_SCHEMA,
        trimName(trimEmail(body)),
        422,
      );
    } catch (err) {
      await this.audit.record({ kind: 'signup', outcome: 'invalid', ip: req.ip });
      throw err;
    }
    await this.auth.signup(input.name, input.email, input.password, req.ip);
    res.setHeader('Cache-Control', 'no-store');
    return { status: 'pending' as const };
  }

  /** One sign-in for learners and admins (fast 20261225-074000). */
  @Post('login')
  @HttpCode(200)
  async login(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const { email, password } = validateBody<{ email: string; password: string }>(LOGIN_SCHEMA, body);
    return this.signedIn(res, await this.auth.login(email, password, req.ip, this.fromWebApp(req)));
  }

  /** Sign-in with a Google ID token; only the web app's own origin may call it. */
  @Post('google')
  @HttpCode(200)
  async google(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    checkOrigin(req, this.config);
    const { credential, acceptDataNote } = validateBody<{ credential: string; acceptDataNote?: true }>(
      GOOGLE_SCHEMA,
      body,
      422,
    );
    return this.signedIn(res, await this.auth.google(credential, acceptDataNote === true, req.ip));
  }

  @Post('refresh')
  @HttpCode(200)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.respond(res, await this.auth.refresh(this.cookie(req)));
  }

  @Post('logout')
  @HttpCode(204)
  @UseGuards(JwtAuthGuard)
  async logout(@CurrentUserId() userId: string, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(userId, this.cookie(req));
    res.clearCookie(REFRESH_COOKIE, this.cookieOptions());
  }

  private cookie(req: Request): string | undefined {
    const value: unknown = (req.cookies as Record<string, unknown> | undefined)?.[REFRESH_COOKIE];
    return typeof value === 'string' && value.length > 0 ? value : undefined;
  }

  private cookieOptions(): CookieOptions {
    return { httpOnly: true, secure: this.config.auth.cookieSecure, sameSite: 'strict', path: '/api/auth' };
  }

  /** An admin cookie is given to the web app's own origin only, like `/api/admin/login`. */
  private fromWebApp(req: Request): boolean {
    return req.headers.origin === this.config.webPublicUrl;
  }

  /** Sets the admin cookie, or removes one that a former admin session left on this browser. */
  private signedIn(res: Response, { tokens, adminToken }: SignIn) {
    const options = adminCookieOptions(this.config.auth.cookieSecure);
    if (adminToken) res.cookie(ADMIN_COOKIE, adminToken, options);
    else res.clearCookie(ADMIN_COOKIE, options);
    return this.respond(res, tokens);
  }

  private respond(res: Response, t: IssuedTokens): { accessToken: string; expiresIn: number } {
    res.cookie(REFRESH_COOKIE, t.refreshToken, { ...this.cookieOptions(), expires: t.refreshExpiresAt });
    res.setHeader('Cache-Control', 'no-store');
    return { accessToken: t.accessToken, expiresIn: t.expiresIn };
  }
}

function trimEmail(body: unknown): unknown {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return body;
  const b = body as Record<string, unknown>;
  return typeof b.email === 'string' ? { ...b, email: b.email.trim() } : body;
}
