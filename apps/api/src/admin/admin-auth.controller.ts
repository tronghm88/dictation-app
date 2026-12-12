import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { CookieOptions, Request, Response } from 'express';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { validateBody } from '../common/http/validate';
import { AdminAuthService, type AdminIdentity } from './admin-auth.service';
import {
  ADMIN_COOKIE,
  AdminSessionGuard,
  CurrentAdmin,
  adminCookie,
  checkOrigin,
} from './admin-session.guard';

/** Same rules as `LoginRequest` in packages/contracts/openapi.yaml. */
const LOGIN_SCHEMA = {
  type: 'object',
  required: ['email', 'password'],
  properties: {
    email: { type: 'string', format: 'email', maxLength: 320 },
    password: { type: 'string', minLength: 8, maxLength: 256 },
  },
} as const;

interface AdminSessionDto {
  email: string;
  idleTimeoutMin: number;
  maxSessionH: number;
}

/** Admin sign-in, sign-out and session (contracts/admin-api.md). */
@Controller('admin')
export class AdminAuthController {
  constructor(
    private readonly auth: AdminAuthService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Post('login')
  @HttpCode(200)
  async login(
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AdminSessionDto> {
    checkOrigin(req, this.config);
    const { email, password } = validateBody<{ email: string; password: string }>(
      LOGIN_SCHEMA,
      trimEmail(body),
    );
    const result = await this.auth.login(email, password, req.ip);
    res.cookie(ADMIN_COOKIE, result.token, this.cookieOptions());
    res.setHeader('Cache-Control', 'no-store');
    return this.dto(result);
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    checkOrigin(req, this.config);
    await this.auth.logout(adminCookie(req));
    res.clearCookie(ADMIN_COOKIE, this.cookieOptions());
  }

  @Get('session')
  @UseGuards(AdminSessionGuard)
  session(@CurrentAdmin() admin: AdminIdentity, @Res({ passthrough: true }) res: Response): AdminSessionDto {
    res.setHeader('Cache-Control', 'no-store');
    return this.dto(admin);
  }

  private dto(admin: { email: string }): AdminSessionDto {
    return {
      email: admin.email,
      idleTimeoutMin: this.config.admin.idleTimeoutMin,
      maxSessionH: this.config.admin.maxSessionH,
    };
  }

  /** Browser-session cookie (no Expires); the server enforces idle and maximum age. */
  private cookieOptions(): CookieOptions {
    return { httpOnly: true, secure: this.config.auth.cookieSecure, sameSite: 'strict', path: '/api/admin' };
  }
}

function trimEmail(body: unknown): unknown {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return body;
  const b = body as Record<string, unknown>;
  return typeof b.email === 'string' ? { ...b, email: b.email.trim() } : body;
}
