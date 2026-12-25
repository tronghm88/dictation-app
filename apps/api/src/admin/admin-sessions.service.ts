import { Injectable } from '@nestjs/common';
import { uuidv7 } from 'uuidv7';
import { AuditService } from '../audit/audit.service';
import { randomToken, sha256Hex } from '../common/crypto';
import { PrismaService } from '../common/db/prisma.service';

/**
 * Admin session creation, shared by the one sign-in page (fast 20261225-074000) and
 * `/api/admin/login`. Call `start` only after the person proved who they are.
 */
@Injectable()
export class AdminSessionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Returns the cookie value; only its hash is stored. */
  async start(adminId: string, ip: string | undefined): Promise<string> {
    const token = randomToken();
    await this.prisma.adminSession.create({ data: { id: uuidv7(), adminId, tokenHash: sha256Hex(token) } });
    await this.audit.record({ kind: 'admin_sign_in', outcome: 'ok', adminId, ip });
    return token;
  }
}
