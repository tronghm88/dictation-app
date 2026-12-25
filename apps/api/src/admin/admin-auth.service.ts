import { Inject, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { normalizeEmail } from '../auth/email';
import { LoginRateLimiter } from '../auth/login-rate-limiter';
import { burnPasswordCheck, verifyPassword } from '../auth/password';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { sha256Hex } from '../common/crypto';
import { PrismaService } from '../common/db/prisma.service';
import { ProblemException } from '../common/http/problem';
import { sessionState, shouldTouch } from './admin-session';
import { AdminSessionsService } from './admin-sessions.service';

export interface AdminIdentity {
  adminId: string;
  email: string;
}

/**
 * Admin sign-in with server-side sessions (spec 003 R4). Admins are accounts with role `admin`
 * (fast 20261225-074000); any other account gets the same 401 as a wrong password here, and its
 * learner token never reaches the admin api.
 */
@Injectable()
export class AdminAuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly limiter: LoginRateLimiter,
    private readonly audit: AuditService,
    private readonly sessions: AdminSessionsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async login(
    email: string,
    password: string,
    ip: string | undefined,
  ): Promise<AdminIdentity & { token: string }> {
    // the same budget as the learner sign-in, which also accepts the admin password
    const key = LoginRateLimiter.key(email, ip);
    const wait = this.limiter.retryAfterS(key);
    if (wait > 0) {
      throw new ProblemException(429, {
        code: 'too_many_login_attempts',
        detail: 'Too many failed sign-in attempts. Try again later.',
        headers: { 'Retry-After': String(wait) },
      });
    }

    const admin = await this.prisma.user.findFirst({
      where: { email: normalizeEmail(email), role: 'admin', status: 'active' },
    });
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

    const token = await this.sessions.start(admin.id, ip);
    return { adminId: admin.id, email: admin.email, token };
  }

  /** The admin of a live session, or null. Touches `last_seen_at` (at most once per minute). */
  async validate(token: string | undefined, now = Date.now()): Promise<AdminIdentity | null> {
    if (!token) return null;
    const session = await this.prisma.adminSession.findUnique({
      where: { tokenHash: sha256Hex(token) },
      include: { admin: { select: { email: true, role: true, status: true } } },
    });
    if (!session || sessionState(session, now, this.config.admin) !== 'live') return null;
    // read on every request, so taking the role away ends the session at once
    if (session.admin.role !== 'admin' || session.admin.status !== 'active') return null;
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
