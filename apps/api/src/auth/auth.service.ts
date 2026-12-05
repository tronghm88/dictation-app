import { Inject, Injectable } from '@nestjs/common';
import { uuidv7 } from 'uuidv7';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { randomToken, sha256Hex } from '../common/crypto';
import { PrismaService } from '../common/db/prisma.service';
import { userScoped } from '../common/db/user-scoped';
import { ProblemException } from '../common/http/problem';
import { signAccessToken } from './access-token';
import { LoginRateLimiter } from './login-rate-limiter';
import { burnPasswordCheck, verifyPassword } from './password';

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

/** Learner authentication (research R5). */
@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly limiter: LoginRateLimiter,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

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

    const user = await this.prisma.user.findUnique({ where: { email: email.trim() } });
    const ok = user ? await verifyPassword(user.passwordHash, password) : (await burnPasswordCheck(password), false);
    if (!user || !ok) {
      this.limiter.recordFailure(key);
      throw invalidCredentials();
    }
    this.limiter.clear(key);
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
