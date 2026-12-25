import { Inject, Injectable } from '@nestjs/common';
import type { UserRole } from '@prisma/client';
import { uuidv7 } from 'uuidv7';
import { AdminSessionsService } from '../admin/admin-sessions.service';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { randomToken, sha256Hex } from '../common/crypto';
import { PrismaService } from '../common/db/prisma.service';
import { userScoped } from '../common/db/user-scoped';
import { ProblemException } from '../common/http/problem';
import { AuditService } from '../audit/audit.service';
import { signAccessToken } from './access-token';
import { normalizeEmail } from './email';
import { GoogleVerifier, type GoogleIdentity } from './google-verifier';
import { LoginRateLimiter } from './login-rate-limiter';
import { SignupRateLimiter } from './signup-rate-limiter';
import { burnPasswordCheck, hashPassword, verifyPassword } from './password';
import { NAME_SCHEMA } from '../common/name';

export interface IssuedTokens {
  accessToken: string;
  expiresIn: number;
  refreshToken: string;
  refreshExpiresAt: Date;
}

export interface SignIn {
  tokens: IssuedTokens;
  /** Set when the signed-in identity is an admin's: the `admin_session` cookie value. */
  adminToken?: string;
}

/** A password hash that matches no password (Google-only accounts, the library account). */
const NO_PASSWORD = '!';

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

const statusChanged = () =>
  new ProblemException(409, { code: 'status_changed', detail: 'The account changed. Sign in again.' });
const linkNotAllowed = () =>
  new ProblemException(403, {
    code: 'google_link_not_allowed',
    detail: 'Sign in to this account with its email and password',
  });

/** A Google name is kept only when it follows the learner name rule (spec 003 FR-002a). */
function learnerName(name: string | null): string | null {
  const trimmed = name?.trim() ?? '';
  const ok = trimmed.length <= NAME_SCHEMA.maxLength && new RegExp(NAME_SCHEMA.pattern).test(trimmed);
  return ok ? trimmed : null;
}

/** Authentication (research R5), and the admin session of an admin account that signs in. */
@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly limiter: LoginRateLimiter,
    private readonly audit: AuditService,
    private readonly signupLimiter: SignupRateLimiter,
    private readonly googleVerifier: GoogleVerifier,
    private readonly adminSessions: AdminSessionsService,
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

  /**
   * Email and password. An account with role `admin` also gets an admin session, for the web app
   * (`adminAllowed`) only (fast 20261225-074000).
   */
  async login(email: string, password: string, ip: string | undefined, adminAllowed: boolean): Promise<SignIn> {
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
      if (user?.role === 'admin') {
        await this.audit.record({ kind: 'admin_sign_in_failed', outcome: 'invalid_credentials', adminId: user.id, ip });
      }
      throw invalidCredentials();
    }
    // spec 003 R2: the account state is told only to someone who knows the password
    if (user.status !== 'active') {
      this.limiter.recordFailure(key);
      throw notActive(user.status);
    }
    this.limiter.clear(key);
    return this.signIn(user.id, adminAllowed ? await this.adminSession(user, ip) : undefined);
  }

  /**
   * Google sign-in (fast 20261225-074000). Accounts are found by Google's `sub`, then by email.
   * Only an address Google is authoritative for is accepted: it opens or creates an account, and
   * an admin account also gets an admin session. New accounts are `active` learners, but only
   * while sign-up is open.
   */
  async google(credential: string, acceptDataNote: boolean, ip: string | undefined): Promise<SignIn> {
    const { clientId } = this.config.google;
    if (!clientId) {
      throw new ProblemException(404, { code: 'google_signin_disabled', detail: 'Google sign-in is off' });
    }
    const identity = await this.googleVerifier.verify(credential, clientId);
    if (!identity) {
      throw new ProblemException(401, { code: 'invalid_google_token', detail: 'Google sign-in failed' });
    }

    let user = await this.prisma.user.findUnique({ where: { googleSub: identity.sub } });
    const byEmail = user ? null : await this.prisma.user.findUnique({ where: { email: identity.email } });
    // an address Google does not run may have changed hands since Google verified it
    if (!identity.authoritative) await this.refuseGoogle(user ?? byEmail, ip);
    if (!user && byEmail) {
      // the account already belongs to another Google user
      if (byEmail.googleSub) await this.refuseGoogle(byEmail, ip);
      user = byEmail;
    }
    if (user && user.kind !== 'learner') await this.refuseGoogle(user, ip);
    if (!user) return this.signIn(await this.createGoogleLearner(identity, acceptDataNote, ip));

    if (user.status === 'disabled') throw notActive('disabled');
    if (user.status === 'pending') {
      if (!this.config.signup.enabled) throw notActive('pending');
      await this.takeOver(user.id);
      user.googleSub = null;
      await this.audit.record({ kind: 'signup', outcome: 'google_activated', targetUserId: user.id, ip });
    }
    if (!user.googleSub) await this.link(user.id, identity.sub);
    return this.signIn(user.id, await this.adminSession(user, ip));
  }

  /** A new admin session when the account is an admin's; call only after the person proved it. */
  private async adminSession(user: { id: string; role: UserRole }, ip: string | undefined) {
    return user.role === 'admin' ? this.adminSessions.start(user.id, ip) : undefined;
  }

  private async refuseGoogle(user: { id: string; role: UserRole } | null, ip: string | undefined): Promise<never> {
    if (user?.role === 'admin') {
      await this.audit.record({ kind: 'admin_sign_in_failed', outcome: 'google_refused', adminId: user.id, ip });
    }
    throw linkNotAllowed();
  }

  /** Never replaces a Google user that another request linked in the meantime. */
  private async link(userId: string, sub: string): Promise<void> {
    await this.prisma.user.updateMany({ where: { id: userId, googleSub: null }, data: { googleSub: sub } });
  }

  private async createGoogleLearner(
    identity: GoogleIdentity,
    acceptDataNote: boolean,
    ip: string | undefined,
  ): Promise<string> {
    if (!this.config.signup.enabled) {
      await this.audit.record({ kind: 'signup', outcome: 'closed', ip });
      throw new ProblemException(403, { code: 'signup_closed', detail: 'Sign-up is closed' });
    }
    if (!acceptDataNote) {
      throw new ProblemException(409, { code: 'data_note_required', detail: 'Accept the data note to continue' });
    }
    const key = SignupRateLimiter.key(ip);
    const wait = this.signupLimiter.retryAfterS(key);
    if (wait > 0) {
      await this.audit.record({ kind: 'signup', outcome: 'rate_limited', ip });
      throw new ProblemException(429, {
        code: 'too_many_signup_attempts',
        detail: 'Too many sign-up attempts. Try again later.',
        retryAfterS: wait,
        headers: { 'Retry-After': String(wait) },
      });
    }
    this.signupLimiter.hit(key);

    const id = uuidv7();
    const { count } = await this.prisma.user.createMany({
      data: [
        {
          id,
          email: identity.email,
          passwordHash: NO_PASSWORD,
          googleSub: identity.sub,
          displayName: learnerName(identity.name),
          status: 'active',
          dataNoteVersion: this.config.signup.dataNoteVersion,
          dataNoteAcceptedAt: new Date(),
        },
      ],
      skipDuplicates: true,
    });
    if (count === 0) {
      // another request was first: the same Google user twice is fine, anything else is not
      const other = await this.prisma.user.findUnique({ where: { googleSub: identity.sub } });
      if (other) return other.id;
      throw statusChanged();
    }
    await this.audit.record({ kind: 'signup', outcome: 'created_google', targetUserId: id, ip });
    return id;
  }

  /**
   * Activates a pending account whose email owner is now proven: no earlier password, Google user
   * or session stays. Refused when the account changed since it was read.
   */
  private async takeOver(userId: string): Promise<void> {
    const { count } = await this.prisma.user.updateMany({
      where: { id: userId, status: 'pending' },
      data: { status: 'active', passwordHash: NO_PASSWORD, googleSub: null },
    });
    if (count === 0) throw statusChanged();
    await this.prisma.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  private async signIn(userId: string, adminToken?: string): Promise<SignIn> {
    await this.prisma.user.update({ where: { id: userId }, data: { lastSignInAt: new Date() } });
    return { tokens: await this.issue(userId), adminToken };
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
