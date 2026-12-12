import { Inject, Injectable } from '@nestjs/common';
import { uuidv7 } from 'uuidv7';
import { AuditService } from '../audit/audit.service';
import { normalizeEmail } from '../auth/email';
import { LoginRateLimiter } from '../auth/login-rate-limiter';
import { burnPasswordCheck, verifyPassword } from '../auth/password';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { randomToken, sha256Hex } from '../common/crypto';
import { PrismaService } from '../common/db/prisma.service';
import { ProblemException } from '../common/http/problem';
import { sessionState, shouldTouch } from './admin-session';

export interface AdminIdentity {
  adminId: string;
  email: string;
}

/**
 * Admin sign-in with server-side sessions (spec 003 R4). Separate from learner auth: admins live
 * in `admins`, and a learner email/password never signs in here (same 401 as a wrong password).
 */
@Injectable()
export class AdminAuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly limiter: LoginRateLimiter,
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async login(
    email: string,
    password: string,
    ip: string | undefined,
  ): Promise<AdminIdentity & { token: string }> {
    const key = `admin|${LoginRateLimiter.key(email, ip)}`;
    const wait = this.limiter.retryAfterS(key);
    if (wait > 0) {
      throw new ProblemException(429, {
        code: 'too_many_login_attempts',
        detail: 'Too many failed sign-in attempts. Try again later.',
        headers: { 'Retry-After': String(wait) },
      });
    }

    const admin = await this.prisma.admin.findUnique({ where: { email: normalizeEmail(email) } });
    const ok = admin
      ? await verifyPassword(admin.passwordHash, password)
      : (await burnPasswordCheck(password), false);
    if (!admin || !ok) {
      this.limiter.recordFailure(key);
      await this.audit.record({
        kind: 'admin_sign_in_failed',
        outcome: 'invalid_credentials',
        adminId: admin?.id,
        ip,
      });
      throw new ProblemException(401, { code: 'invalid_credentials', detail: 'Wrong email or password' });
    }
    this.limiter.clear(key);

    const token = randomToken();
    await this.prisma.adminSession.create({
      data: { id: uuidv7(), adminId: admin.id, tokenHash: sha256Hex(token) },
    });
    await this.audit.record({ kind: 'admin_sign_in', outcome: 'ok', adminId: admin.id, ip });
    return { adminId: admin.id, email: admin.email, token };
  }

  /** The admin of a live session, or null. Touches `last_seen_at` (at most once per minute). */
  async validate(token: string | undefined, now = Date.now()): Promise<AdminIdentity | null> {
    if (!token) return null;
    const session = await this.prisma.adminSession.findUnique({
      where: { tokenHash: sha256Hex(token) },
      include: { admin: { select: { email: true } } },
    });
    if (!session || sessionState(session, now, this.config.admin) !== 'live') return null;
    if (shouldTouch(session.lastSeenAt, now)) {
      await this.prisma.adminSession.update({
        where: { id: session.id },
        data: { lastSeenAt: new Date(now) },
      });
    }
    return { adminId: session.adminId, email: session.admin.email };
  }

  async logout(token: string | undefined): Promise<void> {
    if (!token) return;
    await this.prisma.adminSession.updateMany({
      where: { tokenHash: sha256Hex(token), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
}
