import { Body, Controller, HttpCode, Inject, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { CookieOptions, Request, Response } from 'express';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { validateBody } from '../common/http/validate';
import { AuthService, type IssuedTokens } from './auth.service';
import { CurrentUserId, JwtAuthGuard } from './jwt-auth.guard';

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

/** No sign-up route on purpose: the owner account is created by `npm run seed:owner`. */
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Post('login')
  @HttpCode(200)
  async login(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const { email, password } = validateBody<{ email: string; password: string }>(LOGIN_SCHEMA, body);
    return this.respond(res, await this.auth.login(email, password, req.ip));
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

  private respond(res: Response, t: IssuedTokens): { accessToken: string; expiresIn: number } {
    res.cookie(REFRESH_COOKIE, t.refreshToken, { ...this.cookieOptions(), expires: t.refreshExpiresAt });
    res.setHeader('Cache-Control', 'no-store');
    return { accessToken: t.accessToken, expiresIn: t.expiresIn };
  }
}
