import { Injectable } from '@nestjs/common';
import type { AuditKind } from '@prisma/client';
import { uuidv7 } from 'uuidv7';
import { maskEmail } from '../auth/email';
import { PrismaService } from '../common/db/prisma.service';

export interface AuditRecord {
  kind: AuditKind;
  outcome: string;
  adminId?: string;
  targetUserId?: string;
  /** Plain email of the target learner; only its masked form is stored. */
  targetEmail?: string;
  ip?: string;
}

/**
 * Append-only audit log (spec 003 R7, FR-012, FR-037). Rows are only inserted, never updated or
 * deleted by the app. No password, token or full email is ever stored.
 */
@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async record(r: AuditRecord): Promise<void> {
    await this.prisma.auditEvent.create({
      data: {
        id: uuidv7(),
        kind: r.kind,
        outcome: r.outcome,
        adminId: r.adminId ?? null,
        targetUserId: r.targetUserId ?? null,
        targetEmailMasked: r.targetEmail ? maskEmail(r.targetEmail) : null,
        ip: normalizeIp(r.ip),
      },
    });
  }
}

/** `inet` accepts IPv4/IPv6 only; Express may give `::ffff:1.2.3.4`, which Postgres accepts too. */
function normalizeIp(ip: string | undefined): string | null {
  if (!ip) return null;
  return /^[0-9a-f:.]+$/i.test(ip) ? ip : null;
}
