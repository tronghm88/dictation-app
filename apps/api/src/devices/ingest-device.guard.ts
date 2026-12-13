import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { bearerToken } from '../auth/jwt-auth.guard';
import { sha256Hex } from '../common/crypto';
import { PrismaService } from '../common/db/prisma.service';
import { userScoped } from '../common/db/user-scoped';
import { ProblemException } from '../common/http/problem';
import { INGEST_CONTRACT_HEADER, parseContractMajor, supportedIngestMajors } from './ingest-contract';

export interface IngestRequest extends Request {
  device?: { id: string; userId: string; isShared: boolean; servesLibrary: boolean };
}

/**
 * Guards every ingest route: Bearer device token (SHA-256 lookup), revoked device or owner not
 * `active` (spec 003 FR-035) → 401,
 * `X-Ingest-Contract` must be the current or previous major, then `last_seen_at` is updated.
 */
@Injectable()
export class IngestDeviceGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<IngestRequest>();
    const token = bearerToken(req);
    const device = token
      ? await this.prisma.device.findUnique({
          where: { tokenHash: sha256Hex(token) },
          select: {
            id: true,
            userId: true,
            revokedAt: true,
            isShared: true,
            servesLibrary: true,
            user: { select: { status: true } },
          },
        })
      : null;
    if (!device || device.revokedAt || device.user.status !== 'active') {
      throw new ProblemException(401, {
        code: 'invalid_device_token',
        detail: 'The device token is missing, unknown or revoked',
        headers: { 'WWW-Authenticate': 'Bearer' },
      });
    }

    const supported = supportedIngestMajors();
    const major = parseContractMajor(req.headers[INGEST_CONTRACT_HEADER]);
    if (major === null) {
      throw new ProblemException(400, {
        code: 'missing_contract_version',
        detail: 'Header X-Ingest-Contract with the contract major version is required',
        supported,
      });
    }
    if (!supported.includes(major)) {
      throw new ProblemException(412, {
        code: 'unsupported_contract_version',
        detail: `Ingest contract ${major} is not supported`,
        supported,
      });
    }

    await userScoped(this.prisma.device, device.userId).updateMany({
      where: { id: device.id },
      data: { lastSeenAt: new Date() },
    });
    req.device = {
      id: device.id,
      userId: device.userId,
      isShared: device.isShared,
      servesLibrary: device.servesLibrary,
    };
    return true;
  }
}
