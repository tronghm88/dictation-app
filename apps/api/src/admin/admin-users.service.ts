import { Inject, Injectable } from '@nestjs/common';
import { Prisma, type AuditKind, type UserRole, type UserStatus } from '@prisma/client';
import { AuditService, auditDetail, type QuotaSetting } from '../audit/audit.service';
import { hashPassword } from '../auth/password';
import type { AppConfig } from '../common/config/config';
import { SERVER_DEFAULTS } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { PrismaService } from '../common/db/prisma.service';
import { ProblemException } from '../common/http/problem';

/** The only fields the admin sees about a learner (spec 003 FR-032). */
export interface AdminUserDto {
  id: string;
  /** fast 20261219-113633: the learner's chosen name; null when none is set */
  name: string | null;
  email: string;
  status: UserStatus;
  createdAt: string;
  lastSignInAt: string | null;
  /** spec 004 FR-011 */
  libraryAccess: boolean;
  /** spec 013 FR-035: the account may use online AI */
  aiEnabled: boolean;
  /** spec 005 FR-001: role `moderator`; kept while the account is disabled */
  isModerator: boolean;
  /** fast 20261225-074000: an admin account; this page cannot disable it or change its password */
  isAdmin: boolean;
  /** spec 004 FR-021: for `default` the value is the current LESSON_DAILY_QUOTA_DEFAULT */
  dailyLessonQuota: { mode: 'default' | 'custom' | 'unlimited'; value: number | null };
}

export interface AdminUserPageDto {
  items: AdminUserDto[];
  page: number;
  pageSize: number;
  total: number;
  pendingCount: number;
}

const FIELDS = {
  id: true,
  displayName: true,
  email: true,
  status: true,
  createdAt: true,
  lastSignInAt: true,
  libraryAccess: true,
  aiEnabled: true,
  role: true,
  dailyLessonQuota: true,
  dailyLessonQuotaUnlimited: true,
} as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Row = {
  id: string;
  displayName: string | null;
  email: string;
  status: UserStatus;
  createdAt: Date;
  lastSignInAt: Date | null;
  libraryAccess: boolean;
  aiEnabled: boolean;
  role: UserRole;
  dailyLessonQuota: number | null;
  dailyLessonQuotaUnlimited: boolean;
};

/** The stored quota as the admin sets it (spec 004 contracts/admin-api-delta.md). */
function quotaSetting(r: Pick<Row, 'dailyLessonQuota' | 'dailyLessonQuotaUnlimited'>): QuotaSetting {
  if (r.dailyLessonQuotaUnlimited) return { mode: 'unlimited' };
  if (r.dailyLessonQuota === null) return { mode: 'default' };
  return { mode: 'custom', value: r.dailyLessonQuota };
}

function toDto(r: Row, quotaDefault: number): AdminUserDto {
  const q = quotaSetting(r);
  return {
    id: r.id,
    name: r.displayName,
    email: r.email,
    status: r.status,
    createdAt: r.createdAt.toISOString(),
    lastSignInAt: r.lastSignInAt ? r.lastSignInAt.toISOString() : null,
    libraryAccess: r.libraryAccess,
    aiEnabled: r.aiEnabled,
    isModerator: r.role === 'moderator',
    isAdmin: r.role === 'admin',
    dailyLessonQuota: {
      mode: q.mode,
      value: q.mode === 'unlimited' ? null : q.mode === 'default' ? quotaDefault : q.value,
    },
  };
}

/** Escapes LIKE wildcards so `%` and `_` in a search are matched literally. */
function likePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

interface Actor {
  adminId: string;
  ip?: string;
}

/**
 * The one account of an admin (fast 20261225-074000): disabling it or changing its password or
 * role here would lock the admin out, or hand the account to another admin. `seed:admin` changes
 * an admin's password.
 */
function refuseAdminAccount(user: { role: UserRole }): void {
  if (user.role === 'admin') {
    throw new ProblemException(409, { code: 'admin_account', detail: 'This is an admin account. It cannot be changed here.' });
  }
}

/**
 * Learner management for admins (spec 003 US4, US6, US7, research R6). Every status change is a
 * conditional update on the expected current status, so two admins (or a double click) can
 * never apply two changes: the loser gets `409 status_changed`.
 */
@Injectable()
export class AdminUsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async list(filter: {
    q?: string;
    status?: UserStatus;
    /** spec 005 FR-004: true = only moderators, false = only non-moderators */
    moderator?: boolean;
    page: number;
  }): Promise<AdminUserPageDto> {
    const pageSize = SERVER_DEFAULTS.admin.pageSize;
    // learners only: the system library account is never listed (spec 004 research R1)
    const conditions: Prisma.Sql[] = [Prisma.sql`kind = 'learner'`];
    // part of the email or of the name (fast 20261219-113633)
    if (filter.q) {
      const like = likePattern(filter.q);
      conditions.push(Prisma.sql`(email ILIKE ${like} OR display_name ILIKE ${like})`);
    }
    if (filter.status) conditions.push(Prisma.sql`status = ${filter.status}::user_status`);
    if (filter.moderator !== undefined) {
      conditions.push(Prisma.sql`(role = 'moderator') = ${filter.moderator}`);
    }
    const where = Prisma.sql`WHERE ${Prisma.join(conditions, ' AND ')}`;
    const offset = (filter.page - 1) * pageSize;

    const [items, counts] = await Promise.all([
      this.prisma.$queryRaw<Row[]>`
        SELECT id, display_name AS "displayName", email::text AS email, status, created_at AS "createdAt", last_sign_in_at AS "lastSignInAt",
               library_access AS "libraryAccess", ai_enabled AS "aiEnabled", role, daily_lesson_quota AS "dailyLessonQuota",
               daily_lesson_quota_unlimited AS "dailyLessonQuotaUnlimited"
        FROM users ${where}
        ORDER BY created_at DESC, id DESC
        LIMIT ${pageSize} OFFSET ${offset}`,
      this.prisma.$queryRaw<Array<{ total: bigint; pending: bigint }>>`
        SELECT (SELECT count(*) FROM users ${where}) AS total,
               (SELECT count(*) FROM users WHERE kind = 'learner' AND status = 'pending') AS pending`,
    ]);
    return {
      items: items.map((r) => this.toDto(r)),
      page: filter.page,
      pageSize,
      total: Number(counts[0]?.total ?? 0),
      pendingCount: Number(counts[0]?.pending ?? 0),
    };
  }

  approve(id: string, actor: Actor): Promise<AdminUserDto> {
    return this.transition(id, 'approve', 'pending', 'active', actor);
  }

  enable(id: string, actor: Actor): Promise<AdminUserDto> {
    return this.transition(id, 'enable', 'disabled', 'active', actor);
  }

  /** active → disabled and revoke every refresh token in one transaction (FR-035). */
  async disable(id: string, actor: Actor): Promise<AdminUserDto> {
    refuseAdminAccount(await this.find(id));
    return this.transition(id, 'disable', 'active', 'disabled', actor, true);
  }

  /** Deletes a pending request (FR-033a); the email is free for a new sign-up. */
  async reject(id: string, actor: Actor): Promise<void> {
    const before = await this.find(id);
    const deleted = await this.prisma.user.deleteMany({ where: { id, status: 'pending' } });
    if (deleted.count === 0) await this.conflict(id, 'reject', before.email, actor);
    await this.audit.record({
      kind: 'reject',
      outcome: 'ok',
      adminId: actor.adminId,
      targetUserId: id,
      targetEmail: before.email,
      ip: actor.ip,
    });
  }

  /** New password for any status; the status is kept; refresh tokens revoked (FR-036). */
  async setPassword(id: string, password: string, actor: Actor): Promise<void> {
    const user = await this.find(id);
    refuseAdminAccount(user);
    const passwordHash = await hashPassword(password);
    await this.prisma.$transaction([
      // a reset recovers the account: a linked Google user must link again by email
      this.prisma.user.update({ where: { id }, data: { passwordHash, googleSub: null } }),
      this.prisma.refreshToken.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);
    await this.audit.record({
      kind: 'set_password',
      outcome: 'ok',
      adminId: actor.adminId,
      targetUserId: id,
      targetEmail: user.email,
      ip: actor.ip,
    });
  }

  private async transition(
    id: string,
    kind: AuditKind,
    from: UserStatus,
    to: UserStatus,
    actor: Actor,
    revokeTokens = false,
  ): Promise<AdminUserDto> {
    const before = await this.find(id);
    const changed = await this.prisma.$transaction(async (tx) => {
      const res = await tx.user.updateMany({ where: { id, status: from }, data: { status: to } });
      if (res.count === 1 && revokeTokens) {
        await tx.refreshToken.updateMany({
          where: { userId: id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
      return res.count === 1;
    });
    if (!changed) await this.conflict(id, kind, before.email, actor);
    await this.audit.record({
      kind,
      outcome: 'ok',
      adminId: actor.adminId,
      targetUserId: id,
      targetEmail: before.email,
      ip: actor.ip,
    });
    return this.toDto(await this.prisma.user.findUniqueOrThrow({ where: { id }, select: FIELDS }));
  }

  /**
   * Sets a learner's daily lesson quota (spec 004 FR-021): `default` (NULL), a number 0–1000, or
   * `unlimited`. Takes effect on the learner's next add. Audit `quota_set` with old and new value.
   */
  async setDailyQuota(id: string, setting: QuotaSetting, actor: Actor): Promise<AdminUserDto> {
    const before = await this.find(id);
    const data =
      setting.mode === 'unlimited'
        ? { dailyLessonQuota: null, dailyLessonQuotaUnlimited: true }
        : { dailyLessonQuota: setting.mode === 'custom' ? setting.value : null, dailyLessonQuotaUnlimited: false };
    const after = await this.prisma.user.update({ where: { id }, data, select: FIELDS });
    await this.audit.record({
      kind: 'quota_set',
      outcome: 'ok',
      adminId: actor.adminId,
      targetUserId: id,
      targetEmail: before.email,
      ip: actor.ip,
      detail: auditDetail.quotaSet(quotaSetting(before), quotaSetting(after)),
    });
    return this.toDto(after);
  }

  /**
   * Turns library access on or off (spec 004 FR-011). Only `active` or `pending` learners: the
   * update is conditional on the status, so a learner disabled meanwhile gives `409
   * status_changed`. The learner's progress and attempts are kept either way; reads check the
   * flag on every request (`loadViewer`). Audit `library_access_on` / `library_access_off`.
   */
  async setLibraryAccess(id: string, enabled: boolean, actor: Actor): Promise<AdminUserDto> {
    const before = await this.find(id);
    const kind: AuditKind = enabled ? 'library_access_on' : 'library_access_off';
    const res = await this.prisma.user.updateMany({
      where: { id, kind: 'learner', status: { in: ['active', 'pending'] } },
      data: { libraryAccess: enabled },
    });
    if (res.count === 0) await this.conflict(id, kind, before.email, actor);
    await this.audit.record({
      kind,
      outcome: 'ok',
      adminId: actor.adminId,
      targetUserId: id,
      targetEmail: before.email,
      ip: actor.ip,
      detail: auditDetail.libraryAccess(enabled),
    });
    return this.toDto(await this.prisma.user.findUniqueOrThrow({ where: { id }, select: FIELDS }));
  }

  /**
   * Turns online AI on or off for an account (spec 013 FR-035), in any status. The flag is read
   * on every AI call, so it applies at once. Audit `ai_access_set`.
   */
  async setAiAccess(id: string, enabled: boolean, actor: Actor): Promise<AdminUserDto> {
    const before = await this.find(id);
    await this.prisma.user.updateMany({ where: { id, kind: 'learner' }, data: { aiEnabled: enabled } });
    await this.audit.record({
      kind: 'ai_access_set',
      outcome: 'ok',
      adminId: actor.adminId,
      targetUserId: id,
      targetEmail: before.email,
      ip: actor.ip,
      detail: auditDetail.aiAccessSet(enabled),
    });
    return this.toDto(await this.prisma.user.findUniqueOrThrow({ where: { id }, select: FIELDS }));
  }

  /**
   * Gives or removes the moderator role (spec 005 FR-001 to FR-004, research R1). On only for an
   * active learner: a conditional update, so a pending or disabled account (or one disabled
   * meanwhile) gives `409 not_active` and nothing changes. Off always works, also for a disabled
   * account (the flag is otherwise kept when the account is disabled). The role is read on every
   * request, so the change applies at the learner's next request. Audit `moderator_on` /
   * `moderator_off`.
   */
  async setModerator(id: string, enabled: boolean, actor: Actor): Promise<AdminUserDto> {
    const before = await this.find(id);
    const kind: AuditKind = enabled ? 'moderator_on' : 'moderator_off';
    refuseAdminAccount(before);
    const notAdmin = { id, kind: 'learner' as const, role: { not: 'admin' as const } };
    const res = await this.prisma.user.updateMany({
      where: enabled ? { ...notAdmin, status: 'active' } : notAdmin,
      data: { role: enabled ? 'moderator' : 'learner' },
    });
    if (res.count === 0) {
      const now = await this.prisma.user.findUnique({ where: { id }, select: { status: true } });
      await this.audit.record({
        kind,
        outcome: 'not_active',
        adminId: actor.adminId,
        targetUserId: id,
        targetEmail: before.email,
        ip: actor.ip,
        detail: enabled ? auditDetail.moderatorOn() : auditDetail.moderatorOff(),
      });
      throw new ProblemException(409, {
        code: 'not_active',
        detail: 'Only an active account can be made a moderator.',
        currentStatus: now?.status ?? null,
      });
    }
    await this.audit.record({
      kind,
      outcome: 'ok',
      adminId: actor.adminId,
      targetUserId: id,
      targetEmail: before.email,
      ip: actor.ip,
      detail: enabled ? auditDetail.moderatorOn() : auditDetail.moderatorOff(),
    });
    return this.toDto(await this.prisma.user.findUniqueOrThrow({ where: { id }, select: FIELDS }));
  }

  private toDto(r: Row): AdminUserDto {
    return toDto(r, this.config.quota.dailyDefault);
  }

  /** A learner account; the system library account is never managed here (spec 004 research R1). */
  private async find(id: string): Promise<Row> {
    const user = UUID.test(id)
      ? await this.prisma.user.findFirst({ where: { id, kind: 'learner' }, select: FIELDS })
      : null;
    if (!user) throw new ProblemException(404, { code: 'not_found', detail: 'User not found' });
    return user;
  }

  private async conflict(id: string, kind: AuditKind, email: string, actor: Actor): Promise<never> {
    const now = await this.prisma.user.findUnique({ where: { id }, select: { status: true } });
    await this.audit.record({
      kind,
      outcome: 'status_changed',
      adminId: actor.adminId,
      targetUserId: id,
      targetEmail: email,
      ip: actor.ip,
    });
    throw new ProblemException(409, {
      code: 'status_changed',
      detail: 'The account was changed by someone else. Reload the list.',
      currentStatus: now?.status ?? null,
    });
  }
}
