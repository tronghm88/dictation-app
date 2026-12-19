import { Inject, Injectable } from '@nestjs/common';
import { uuidv7 } from 'uuidv7';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { randomToken, sha256Hex } from '../common/crypto';
import { PrismaService } from '../common/db/prisma.service';
import { userScoped } from '../common/db/user-scoped';
import { ProblemException } from '../common/http/problem';
import { AuditService } from '../audit/audit.service';
import { signAccessToken } from './access-token';
import { normalizeEmail } from './email';
import { LoginRateLimiter } from './login-rate-limiter';
import { burnPasswordCheck, hashPassword, verifyPassword } from './password';

export interface IssuedTokens {
  accessToken: string;
  expiresIn: number;
  refreshToken: string;
  refreshExpiresAt: Date;
}

const invalidCredentials = () =>
  new ProblemException(401, { code: 'invalid_credentials', detail: 'Wrong email or password' });
const invalidRefresh = () =>
  new ProblemException(401, { code: 'invalid_refresh_token', detail: 'Please sign in again' });
const notActive = (status: 'pending' | 'disabled') =>
  status === 'pending'
    ? new ProblemException(403, { code: 'account_pending', detail: 'Your account is waiting for approval.' })
    : new ProblemException(403, {
        code: 'account_disabled',
        detail: 'This account is disabled. Contact the administrator.',
      });

/** Learner authentication (research R5). */
@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly limiter: LoginRateLimiter,
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /**
   * Learner sign-up (spec 003 R3). The same work runs for a new and for an existing email (one
   * Argon2 hash + one insert attempt), and the caller gives the same answer, so neither the body
   * nor the time tells which emails have accounts (FR-010). An existing row is never changed.
   */
  async signup(name: string, email: string, password: string, ip: string | undefined): Promise<void> {
    const normalized = normalizeEmail(email);
    const passwordHash = await hashPassword(password);
    const inserted = await this.prisma.$executeRaw`
      INSERT INTO users (id, display_name, email, password_hash, status, data_note_version, data_note_accepted_at)
      VALUES (${uuidv7()}::uuid, ${name}, ${normalized}, ${passwordHash}, 'pending'::user_status,
              ${this.config.signup.dataNoteVersion}, now())
      ON CONFLICT (email) DO NOTHING`;
    await this.audit.record({ kind: 'signup', outcome: inserted === 1 ? 'created' : 'duplicate', ip });
  }

  async login(email: string, password: string, ip: string | undefined): Promise<IssuedTokens> {
    const key = LoginRateLimiter.key(email, ip);
    const wait = this.limiter.retryAfterS(key);
    if (wait > 0) {
      throw new ProblemException(429, {
        code: 'too_many_login_attempts',
        detail: 'Too many failed sign-in attempts. Try again later.',
        headers: { 'Retry-After': String(wait) },
      });
    }

    const found = await this.prisma.user.findUnique({ where: { email: email.trim() } });
    // spec 004 research R1: the system library account never signs in; same answer as a wrong password
    const user = found?.kind === 'learner' ? found : null;
    const ok = user ? await verifyPassword(user.passwordHash, password) : (await burnPasswordCheck(password), false);
    if (!user || !ok) {
      this.limiter.recordFailure(key);
      throw invalidCredentials();
    }
    // spec 003 R2: the account state is told only to someone who knows the password
    if (user.status !== 'active') {
      this.limiter.recordFailure(key);
      throw notActive(user.status);
    }
    this.limiter.clear(key);
    await this.prisma.user.update({ where: { id: user.id }, data: { lastSignInAt: new Date() } });
    return this.issue(user.id);
  }

  /** Rotates the refresh token. Reuse of a revoked token revokes every token of the user. */
  async refresh(presented: string | undefined): Promise<IssuedTokens> {
    if (!presented) throw invalidRefresh();
    const row = await this.prisma.refreshToken.findUnique({ where: { tokenHash: sha256Hex(presented) } });
    if (!row) throw invalidRefresh();
    const now = new Date();

    if (row.revokedAt) {
      await userScoped(this.prisma.refreshToken, row.userId).updateMany({
        where: { revokedAt: null },
        data: { revokedAt: now },
      });
      throw invalidRefresh();
    }
    if (row.expiresAt <= now) throw invalidRefresh();
    // spec 003 R2: disable and admin set-password revoke tokens; this also covers a race
    const owner = await this.prisma.user.findUnique({ where: { id: row.userId }, select: { status: true, kind: true } });
    if (owner?.status !== 'active' || owner.kind !== 'learner') throw invalidRefresh();

    const rotated = await this.prisma.refreshToken.updateMany({
      where: { id: row.id, userId: row.userId, revokedAt: null },
      data: { revokedAt: now },
    });
    // count 0: a parallel request rotated this token first
    if (rotated.count !== 1) throw invalidRefresh();
    return this.issue(row.userId);
  }

  async logout(userId: string, presented: string | undefined): Promise<void> {
    if (!presented) return;
    await userScoped(this.prisma.refreshToken, userId).updateMany({
      where: { tokenHash: sha256Hex(presented), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  private async issue(userId: string): Promise<IssuedTokens> {
    const { jwtAccessSecret, accessTokenTtlS, refreshTokenTtlDays } = this.config.auth;
    const refreshToken = randomToken();
    const refreshExpiresAt = new Date(Date.now() + refreshTokenTtlDays * 86_400_000);
    await userScoped(this.prisma.refreshToken, userId).create({
      data: { id: uuidv7(), tokenHash: sha256Hex(refreshToken), expiresAt: refreshExpiresAt },
    });
    return {
      accessToken: signAccessToken(userId, jwtAccessSecret, accessTokenTtlS),
      expiresIn: accessTokenTtlS,
      refreshToken,
      refreshExpiresAt,
    };
  }
}
