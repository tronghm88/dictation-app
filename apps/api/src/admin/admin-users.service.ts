import { Inject, Injectable } from '@nestjs/common';
import { Prisma, type AuditKind, type UserStatus } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { hashPassword } from '../auth/password';
import type { AppConfig } from '../common/config/config';
import { SERVER_DEFAULTS } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { PrismaService } from '../common/db/prisma.service';
import { ProblemException } from '../common/http/problem';

/** The only fields the admin sees about a learner (spec 003 FR-032). */
export interface AdminUserDto {
  id: string;
  email: string;
  status: UserStatus;
  createdAt: string;
  lastSignInAt: string | null;
}

export interface AdminUserPageDto {
  items: AdminUserDto[];
  page: number;
  pageSize: number;
  total: number;
  pendingCount: number;
}

const FIELDS = { id: true, email: true, status: true, createdAt: true, lastSignInAt: true } as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Row = { id: string; email: string; status: UserStatus; createdAt: Date; lastSignInAt: Date | null };

function toDto(r: Row): AdminUserDto {
  return {
    id: r.id,
    email: r.email,
    status: r.status,
    createdAt: r.createdAt.toISOString(),
    lastSignInAt: r.lastSignInAt ? r.lastSignInAt.toISOString() : null,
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

  async list(filter: { q?: string; status?: UserStatus; page: number }): Promise<AdminUserPageDto> {
    const pageSize = SERVER_DEFAULTS.admin.pageSize;
    // learners only: the system library account is never listed (spec 004 research R1)
    const conditions: Prisma.Sql[] = [Prisma.sql`kind = 'learner'`];
    if (filter.q) conditions.push(Prisma.sql`email ILIKE ${likePattern(filter.q)}`);
    if (filter.status) conditions.push(Prisma.sql`status = ${filter.status}::user_status`);
    const where = Prisma.sql`WHERE ${Prisma.join(conditions, ' AND ')}`;
    const offset = (filter.page - 1) * pageSize;

    const [items, counts] = await Promise.all([
      this.prisma.$queryRaw<Row[]>`
        SELECT id, email::text AS email, status, created_at AS "createdAt", last_sign_in_at AS "lastSignInAt"
        FROM users ${where}
        ORDER BY created_at DESC, id DESC
        LIMIT ${pageSize} OFFSET ${offset}`,
      this.prisma.$queryRaw<Array<{ total: bigint; pending: bigint }>>`
        SELECT (SELECT count(*) FROM users ${where}) AS total,
               (SELECT count(*) FROM users WHERE kind = 'learner' AND status = 'pending') AS pending`,
    ]);
    return {
      items: items.map(toDto),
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
  disable(id: string, actor: Actor): Promise<AdminUserDto> {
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
    const passwordHash = await hashPassword(password);
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id }, data: { passwordHash } }),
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
    return toDto(await this.prisma.user.findUniqueOrThrow({ where: { id }, select: FIELDS }));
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
